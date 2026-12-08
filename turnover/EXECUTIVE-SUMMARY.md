# Executive summary: Microsoft Purview review and baseline

Kevin McKinnerney, Microsoft Purview Principal Consultant. Status at 8 Dec 2026.

## Outcome
ECI can review a customer's Microsoft Purview configuration, measure it against a repeatable ECI baseline, and produce leadership and engineering reports from the same data, without changing anything in the customer's tenant.

## What exists
- **Review platform (web app).** Consultants keep a project per customer, collect the configuration read-only, track alignment to the baseline over time, and download an Executive report, an Environment Review and an employee labelling help page. The account team has a read-only view and can request a new customer.
- **Repeatable baseline.** A tiered standard for sensitivity labels, data loss prevention, retention, insider risk, eDiscovery, SharePoint and Copilot, drafted from the review of ECI's own tenant. It is the basis for an inforcer template and for alignment with the ELLA IQ Data Protect service.
- **Read-only toolkit.** Collection scripts that can only read, an access check that says which role is missing, and request packages a customer administrator can run for just the checks they are allowed to.
- **Demo environment.** Synthetic data, no connection to any tenant, for showing the product to customers and account teams.
- **Documentation.** Executive overview, technical design, IT briefing, migration plan and demo guide (`docs/deliverables`).

## Where it stands
- Working against a real tenant: collection, import, assessment, reports, hosted runs on Azure.
- Running in a proof-of-concept Azure subscription under a non-ECI tenant. **Moving to ECI's own tenant is the main outstanding step.** It needs ECI IT (subscription, two Entra apps, two groups) and Microsoft publisher verification, the longest lead item.
- Newer additions (SharePoint permission inheritance, customer-owned app registration) are built but not yet proven in a live customer tenant.

## Decisions needed
1. Name a platform owner and approve the move to ECI's tenant (IT list in `docs/MIGRATION-ECI-TENANT.md`).
2. Confirm the baseline v1.0 label structure and naming so the inforcer template can be built.
3. Decide who cleans up ECI's own tenant (needs a change-capable administrator; the toolkit is read-only by design).
4. Fold the proposed changes into the ELLA IQ playbook and operating model with their document owner.

## Cost and licensing
Azure hosting is a small monthly platform charge billed by Microsoft (internal estimate in the migration plan, not for customers). Purview capabilities are licensed per user by Microsoft; the platform checks coverage per user rather than assuming a tenant-wide licence.

## Risk
Single-person knowledge was the main risk; this package, the repository and the running log in `docs/CONTEXT.md` are the mitigation. Customer data stays in Azure storage, never in the repository.
