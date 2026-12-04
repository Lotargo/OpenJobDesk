# Compatible with Windows PowerShell 5.1 and pwsh.
$ErrorActionPreference = 'Stop'
if (-not (Get-Command node -CommandType Application -ErrorAction SilentlyContinue)) {
    if (-not (Get-Command codex,agy -ErrorAction SilentlyContinue)) {
        Write-Host 'Install Codex CLI or Antigravity CLI (agy) first.'
    } else { Write-Host 'Install Node.js 20+ first.' }
    exit 1
}
& node (Join-Path $PSScriptRoot 'installer/install.mjs') @args
exit $LASTEXITCODE
