# Purview Review web interface

A local web page that runs the read-only toolkit, so consultants can work without the command line.

## Start it
Double-click `Start-ReviewUI.cmd`, or run:

```powershell
pwsh ui\Start-ReviewUI.ps1                     # opens http://127.0.0.1:8765/?token=...
pwsh ui\Start-ReviewUI.ps1 -DataFolder D:\Reviews -Port 9000 -NoBrowser
```

Needs PowerShell 7.2+, Node.js 18+ (`winget install OpenJS.NodeJS.LTS`) and, for Analyze and Baseline, Python 3.9+. No npm packages. The **Setup** page checks the PowerShell modules and can download any that are missing into the toolkit module folder (`%LOCALAPPDATA%\PurviewReview\Modules`, outside OneDrive).

## What it does
| Page | Runs |
|---|---|
| Setup | Checks PowerShell, modules and Python; installs modules with `Save-Module` into the toolkit module folder after you confirm (OneDrive can rename `Documents\PowerShell`, hiding `-Scope CurrentUser` installs) |
| Access preflight | `Test-ReviewAccess.ps1`; shows each check as Ready, Partial or Not available, grouped by the role that grants it |
| Review requests | `New-ReadOnlyReviewRequest.ps1`; lists packages, shows the explanation, cover note and script, and downloads a zip to send |
| Collect | `Start-PurviewReview-AccessScoped.ps1` or `Start-PurviewReview.ps1` |
| Results | `Build-ReviewSummary.ps1`, `tools/analyze_export.py`, `tools/check_baseline.py`, `tools/build_exec_report.py` (opens the executive report in a new tab and downloads the Word version), with viewers for the outputs |
| Activity | Live log for every task, cancel, and the sign-in code when device-code sign-in is used |

## Sign-in
Chosen at the top of the page:
- **Browser window** (default): the Exchange, Purview and Graph sign-in opens in your browser (`-DisableWAM`). SharePoint opens its own sign-in window.
- **Device code**: the page shows the code and a link to `microsoft.com/devicelogin`. Use it if pop-ups are blocked or you sign in on another device. Security & Compliance PowerShell has no device-code option, so it still opens the browser.
- **Windows account picker**: the default PowerShell behaviour.

Tokens stay inside the PowerShell process started for the task and are discarded when it ends. The page never sees passwords or tokens. Only one task that signs in can run at a time.

## Security model
- Listens on `127.0.0.1` only; requests with any other `Host` header are refused (protects against DNS rebinding).
- Every API call needs a random token created at each start and included in the address that opens; other users and websites cannot drive it. Cross-origin POSTs are refused.
- Only the fixed actions in `server.js` (`ACTIONS`) can run. Parameters are validated (tenant label, UPN, SharePoint admin URL, roles and checks from `access-catalog.json`) and passed to PowerShell as JSON in an environment variable, never through a shell.
- File viewing and zip download are limited to the data folder. Strict Content Security Policy; no external scripts.
- Executive reports are served only by exact file name (`ExecutiveReport.html` / `.docx`) from a review folder. The HTML runs under a CSP sandbox (opaque origin, no network access), so it cannot read the UI's session storage or call the API.
- The scripts keep their own read-only allow lists; the server does not call Microsoft 365 itself.

## Where data goes
`%USERPROFILE%\PurviewReviewWorkspace` (override with `-DataFolder` or `PURVIEW_REVIEW_DATA`): `AccessPreflight\`, `ReviewRequests\`, `PurviewReviewOutput\` and `ui-jobs\` (task logs). It is outside the repository so tenant data is never committed. Delete a customer's folders when the engagement ends.

To analyse an export collected elsewhere, copy its `PurviewReview-...` folder into `PurviewReviewOutput\`.

## Sending a request to an administrator
Download the zip from **Review requests** and send it with the cover note. Windows may mark a downloaded script as blocked; the administrator can check the SHA256 in the cover note and then run `Unblock-File .\Invoke-ReadOnlyReviewRequest.ps1`.

## Tests
```powershell
node --test ui\test
```
Starts the server on a random port with a temporary data folder and checks the token, Host and Origin checks, parameter validation, path containment, and a full request-generation job with zip download.

## Why not serverless
A static page could call Microsoft Graph with MSAL.js, but Exchange Online and Security & Compliance (Purview) settings are only available through their PowerShell modules, so a local process is needed to run them. The server is small and dependency-free so it can later be folded into the health check tool's Express app (see `docs/BACKLOG.md`).
