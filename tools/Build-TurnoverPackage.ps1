# ToolkitVersion-exempt helper: builds the hand-over zip from the committed tree only.
param([string]$OutDir = (Join-Path $PSScriptRoot '..'), [string]$Ref = 'HEAD')
$ErrorActionPreference = 'Stop'
$root = (git -C $PSScriptRoot rev-parse --show-toplevel).Trim()
if (git -C $root status --porcelain) { Write-Warning 'Uncommitted changes are NOT included; commit first.' }
$name = "ECI-Purview-Turnover-$(Get-Date -Format yyyyMMdd)"
$zip = Join-Path (Resolve-Path $OutDir) "$name.zip"
git -C $root archive --format=zip --prefix="$name/" -o $zip $Ref
$hash = (Get-FileHash $zip -Algorithm SHA256).Hash
"$hash  $name.zip" | Set-Content "$zip.sha256"
"Built $zip`nSHA-256 $hash"
