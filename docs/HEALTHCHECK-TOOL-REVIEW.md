# Review: "Microsoft 365 Data Security Health Check" tool output (3 Nov 2026)

Scanned tenant appears to be a colleague's lab/test tenant. Report branding is unconfigured ("Your MSP Name").

## Internal problems
- Says "All sections were collected" while 5 checks are "Data not collected" and SPO site owner/sharing columns are blank.
- Auto-label check "not evaluated" while inventory says "None found".
- Change history blames missing audit (AUD-01) but audit is On and AUD-01 passed.
- "2 Copilot seats" vs 1 assigned license; "and 7 more" vs 9 listed; "down 1 point" vs same-day scan; first scan shows 109 "added" items.
- Scores **per tenant**, not per user (1 E5; rest Business Standard / E1) - most roadmap items unlicensed for most users.
- Assumes PIM (needs Entra ID P2).
- Claims read-only, but its own service principal holds **Compliance Administrator** (write-capable) - and then flags itself.
- Uncollected checks excluded from score -> areas show 100. Sharing issue double-counted (SHR-01 + AI-03).
- Recommends tuning/enforcing obvious test policies instead of retiring them; flags Microsoft's one-click DSPM audit rule as a fault.

## What it missed (our toolkit catches most)
Label order inverted (Public above Confidential); duplicate/test labels; **Preservation Lock on test-named retention policy "sdfgsdfg"** (irreversible); "keep forever" retention across all workloads; test-mode DLP alert policies that can never fire; Communication Compliance alerts to an **external** address; enabled "Encrypt" mail flow rule; test Exchange role group containing the GA; stale OneDrives; Copilot retention.

## What it does better (merge into ours)
Entra roles/PIM, admin account hygiene, licensing, SPO sharing + guests, mail flow, audit-on status; score + severity roadmap + check IDs; scan-to-scan change history (= our proposed drift check).
