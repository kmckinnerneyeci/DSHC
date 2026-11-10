'use strict';
// Licensing review: what the tenant owns, how much is assigned, which Purview-related capabilities are
// licensed (per user when assignments were collected), and where configuration and licensing disagree.
// Reads the standard Licensing datasets only; never raw cmdlet output.
//   SubscribedSkus      Graph /subscribedSkus value[]
//   UserLicenses        [{ UserPrincipalName, AccountEnabled, SkuIds: [guid, ...] }]   (optional, enables per-user coverage)
const MAP = require('../config/license-map.json');

const norm = (s) => String(s || '').toUpperCase();
const arr = (v) => (Array.isArray(v) ? v : v && Array.isArray(v.value) ? v.value : v ? [v] : []);

function review(get) {
  const skusRaw = get('Licensing', 'SubscribedSkus');
  if (skusRaw === undefined) {
    return { assessed: false, reason: 'Licensing has not been collected for this customer. Import a Licensing package to assess it.' };
  }
  const skus = arr(skusRaw).map((s) => {
    const purchased = Number(s.prepaidUnits && s.prepaidUnits.enabled) || 0;
    const assigned = Number(s.consumedUnits) || 0;
    const suspended = Number(s.prepaidUnits && s.prepaidUnits.suspended) || 0;
    const warning = Number(s.prepaidUnits && s.prepaidUnits.warning) || 0;
    const flags = [];
    if (assigned > purchased) flags.push('Assigned more than purchased');
    if (purchased > 0 && assigned === 0) flags.push('Purchased but none assigned');
    else if (purchased - assigned >= 5 && (purchased - assigned) / purchased >= 0.2) flags.push('Unassigned licences available');
    if (suspended > 0) flags.push(`${suspended} suspended`);
    if (warning > 0) flags.push(`${warning} in warning (expiring)`);
    if (s.capabilityStatus && s.capabilityStatus !== 'Enabled') flags.push(`Status ${s.capabilityStatus}`);
    return { skuId: s.skuId, part: s.skuPartNumber, status: s.capabilityStatus || '', purchased, assigned, available: Math.max(purchased - assigned, 0), suspended, warning, flags, plans: arr(s.servicePlans) };
  }).sort((a, b) => b.assigned - a.assigned);

  const usersRaw = get('Licensing', 'UserLicenses');
  const users = usersRaw === undefined ? null : arr(usersRaw);
  // Accepts the collector shape (SkuIds, DisabledPlans) or raw Graph (assignedLicenses[{skuId, disabledPlans}]).
  const licOf = (u) => {
    const raw = Array.isArray(u.assignedLicenses) ? u.assignedLicenses : null;
    if (raw) return raw.map((a) => ({ sku: a.skuId, off: a.disabledPlans || [] }));
    return (u.SkuIds || []).map((id) => ({ sku: id, off: u.DisabledPlans || [] }));
  };
  const isEnabled = (u) => (u.AccountEnabled !== undefined ? u.AccountEnabled : u.accountEnabled) !== false;
  const isGuest = (u) => String(u.UserType || u.userType || '').toLowerCase() === 'guest';
  const enabledUsers = users ? users.filter((u) => isEnabled(u) && !isGuest(u)).map((u) => ({ lic: licOf(u) })) : null;
  const unlicensed = enabledUsers ? enabledUsers.filter((u) => u.lic.length === 0).length : null;
  const guests = users ? users.filter(isGuest).length : null;

  const features = MAP.features.map((f) => {
    const grantingSkus = skus.filter((s) =>
      s.purchased > 0 && s.status !== 'Suspended' && s.status !== 'Deleted' && (
        f.skuContains.some((x) => norm(s.part).includes(norm(x))) ||
        s.plans.some((p) => f.servicePlans.includes(p.servicePlanName) && (!p.provisioningStatus || p.provisioningStatus === 'Success'))));
    const unverified = !f.servicePlans.length && !f.skuContains.length;
    const out = { id: f.id, label: f.label, licensed: unverified ? null : grantingSkus.length > 0, skus: grantingSkus.map((s) => s.part), users: null, coverage: null };
    if (unverified) out.note = 'The service plans for this capability are not yet confirmed in the licence map, so licensing is not assessed.';
    if (enabledUsers && !unverified) {
      const bySku = new Map(grantingSkus.map((s) => [s.skuId, s]));
      const covers = (l) => {
        const s = bySku.get(l.sku);
        if (!s) return false;
        const matched = s.plans.filter((p) => f.servicePlans.includes(p.servicePlanName));
        // A plan switched off for the user does not grant the feature; SKU-name matches have no plan detail.
        if (matched.length && matched.every((p) => p.servicePlanId && l.off.includes(p.servicePlanId))) return false;
        return true;
      };
      out.users = enabledUsers.filter((u) => u.lic.some(covers)).length;
      out.coverage = enabledUsers.length ? Math.round((out.users / enabledUsers.length) * 100) : 0;
    }
    return { ...out, _cfg: f.configuredBy };
  });

  const alignment = [];
  for (const f of features) {
    if (!f._cfg) continue;
    const raw = get(f._cfg.area, f._cfg.dataset);
    if (raw === undefined) { alignment.push({ feature: f.label, state: 'unknown', text: `The ${f._cfg.what} were not collected, so use against licensing cannot be checked.` }); continue; }
    const n = arr(raw).filter((x) => !f._cfg.match || new RegExp(f._cfg.match, 'i').test(JSON.stringify(x))).length;
    if (f.licensed === null) alignment.push({ feature: f.label, state: 'unknown', text: `${n} ${f._cfg.what} found. The licence for this capability is not yet mapped, so entitlement is not checked; Microsoft charges apply per user.` });
    else if (n > 0 && !f.licensed) alignment.push({ feature: f.label, state: 'gap', text: `${n} ${f._cfg.what} found, but no licence for this capability was found. Confirm entitlement; Microsoft charges apply to the capability.` });
    else if (n > 0) alignment.push({ feature: f.label, state: 'ok', text: `${n} ${f._cfg.what} configured and the capability is licensed.` });
    else if (f.licensed) alignment.push({ feature: f.label, state: 'unused', text: `Licensed, but no ${f._cfg.what} are configured.` });
    else alignment.push({ feature: f.label, state: 'none', text: `Not licensed and not configured.` });
  }

  return {
    assessed: true,
    perUser: Boolean(enabledUsers),
    population: enabledUsers ? { members: enabledUsers.length, unlicensed, guests } : null,
    perUserNote: enabledUsers ? `${enabledUsers.length} enabled member users with assignments collected (${unlicensed} with no licence; ${guests} guests excluded).` : 'Per-user assignments were not collected, so coverage by user is not assessed. Purview licensing is per user; a tenant owning a licence does not mean every user has it.',
    skus,
    features: features.map(({ _cfg, ...f }) => f),
    alignment,
  };
}

module.exports = { review };
