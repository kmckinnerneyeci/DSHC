# ECI tenant findings (export 27 Oct 2026)

Source: `PurviewReview-ECI-Scoped-20261027-162016` (44/45 data sets; Information Barriers status failed because IB is not enabled). Reproduce with `python tools/analyze_export.py <export>`.

## Headline
Good capability coverage, poor consistency: two overlapping label taxonomies, client-data protections stuck in simulation, leftover test policies, no SharePoint/OneDrive retention, alerting gaps.

## High priority
1. **Client Data and Regulated DLP in simulation** (Exchange + SPO/OD, 4 policies) while 12 auto-label policies label ~950 client sites. Labels don't encrypt, so client content is classified but unprotected. Simulation alerts never reach the alert console/Defender.
2. **No retention for SharePoint, OneDrive, M365 Groups**. Only 3 policies (2019): Exchange 7y, Teams 7y, and a label *publishing* policy (3 keep-only labels).
3. **"AS-01 ... Block Internal/Confidential labels with External"** is enabled but has no block/notify/alert action; its alert policy is off.

## Medium
- Label order: **Internal (priority 19) ranks above Highly Confidential (15)**. 7 enabled labels unpublished (Public sublabels, HR, Internal + 3 sublabels). No default/mandatory labeling. 8 labels actually encrypt.
- Auto-labeling: 1,018 site entries / 954 distinct sites; 61 duplicated; ~13 test/demo/archived sites; ECI's own + 6 white-label sites labeled Client Data. 100-site-per-policy limit drives policy sprawl.
- 2021 test label policies (HR, PII-test, AIP-Test), AIP-Test auto-label policy (simulation since 2021), Exchange PII auto-label (simulation since 2024).
- 2022 test DLP policies still enforced; 7 DLP alerts route to one individual; "[ECI Base] Default Policy" disabled.
- 12/75 alert policies off, incl. all 7 Communication Compliance alerts and built-in "Creation of forwarding/redirect rule".
- Copilot: Regulated excluded from Copilot (enforced), default Copilot prompt policy in simulation since Mar 2026, no DSPM for AI collection policies.

## Low
- Older Exchange MRM policies overlapping Purview retention; co-authoring and PDF labeling off; no custom audit retention; 66 content searches outside cases (13 never run); IRM "Data leaks" scoped to 1 user; CC "Everything" at 100% sampling; endpoint OCR off.

## Not assessed (no access)
Licensing, Entra roles/PIM, SPO tenant settings, Exchange IRM/OME/mail flow/journal, whether unified audit log is on, compliance security filters, eDiscovery cases.

## Corrections made during analysis
- Summary v1.4 over-counted encrypting labels (13 vs real 8) - fixed in v1.5 by trusting `EncryptionEnabled`.
- Retention coverage counted label-publishing policies - fixed in v1.5.
