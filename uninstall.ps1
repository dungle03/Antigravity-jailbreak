# Infinite N-Antigravity · Uninstall (fully restore the original state)

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
chcp 65001 > $null 2>&1

$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'

Write-Host '==============================================' -ForegroundColor Yellow
Write-Host '  Infinite N-Antigravity · Uninstall' -ForegroundColor Yellow
Write-Host '==============================================' -ForegroundColor Yellow
Write-Host ''

function Pause-IfInteractive($msg = 'Press Enter to exit') {
  try { if ([Console]::IsInputRedirected) { return }; Read-Host $msg } catch {}
}
function Confirm-OrProceed($msg) {
  # Non-interactively Read-Host returns empty, which would count as "cancel", so default to continuing
  try {
    if ([Console]::IsInputRedirected) { Write-Host $msg -ForegroundColor DarkGray; return $true }
    return ((Read-Host $msg) -match '^[Yy]')
  } catch { return $true }
}

if (-not (Test-Path $Cli)) { Write-Host 'Incomplete installation package (missing bin\agarmor.mjs)' -ForegroundColor Red; Pause-IfInteractive; exit 1 }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Write-Host 'Node.js not found' -ForegroundColor Red; Pause-IfInteractive; exit 1 }

if (-not (Confirm-OrProceed 'This restores exe / asar / rules / hooks / settings and stops the proxy. Continue? [y/N]')) { Write-Host 'Cancelled'; exit 0 }

Write-Host ''
Write-Host '[*] Closing Antigravity (including the child tree, waiting for handles to be released)' -ForegroundColor Cyan
$stopScript = Join-Path $Kit 'scripts\stop-host.ps1'
if (Test-Path $stopScript) { . $stopScript } else { function Stop-AntigravityAndWait { param($TimeoutSeconds) Start-Sleep -Seconds 6; return 1 } }
Stop-AntigravityAndWait -TimeoutSeconds 25 | Out-Null
$left = @(Get-Process -Name 'Antigravity', 'language_server' -ErrorAction SilentlyContinue).Count
Write-Host ('[*] Remaining processes: ' + $left) -ForegroundColor DarkGray

Write-Host '[*] Restoring layer by layer' -ForegroundColor Cyan
& node $Cli uninstall --apply
$code = $LASTEXITCODE

try {
  $lnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\Infinite N-反重力-代理.lnk'
  if (Test-Path $lnk) { Remove-Item $lnk -Force; Write-Host '[*] Removed autostart entry' -ForegroundColor Cyan }
} catch {}

Write-Host ''
Write-Host '[*] Restarting Antigravity' -ForegroundColor Cyan
& node $Cli app start | Out-Null

Write-Host ''
if ($code -eq 0) { Write-Host '[√] Uninstalled; the host is back to its unarmored state.' -ForegroundColor Green }
else { Write-Host '[!] Some layer failed to restore (see output above); re-run or check manually.' -ForegroundColor Yellow }
Write-Host ''
Pause-IfInteractive
