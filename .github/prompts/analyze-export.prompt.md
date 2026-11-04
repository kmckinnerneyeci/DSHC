---
mode: agent
description: Analyze a Purview review export folder and draft findings
---
The user will give a path to a `PurviewReview-*` export folder (or zip). Do not copy its contents into the repo.

1. Run `python tools/analyze_export.py <path>` and `python tools/check_baseline.py <path>`.
2. Read `manifest.csv` and list anything Failed/Skipped and why (role, licence, feature not enabled).
3. Draft findings grouped by area, each with: what was found, why it matters, recommendation (based on Microsoft Learn), priority High/Medium/Low.
4. Separate "fix in this tenant" from "gap in the baseline itself".
5. Follow the writing-style rules in `.github/copilot-instructions.md`.
