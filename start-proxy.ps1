# Infinite N-Antigravity · Silently ensure the proxy is running (used by autostart, no window)
$ErrorActionPreference = 'SilentlyContinue'
$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node -or -not (Test-Path $Cli)) { exit 0 }

$st = & node $Cli divert status --json 2>$null | Out-String
if ($st -match '"listening":\s*true') { exit 0 }

$log = Join-Path $Kit 'logs\autostart.log'
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
"$(Get-Date -Format s) proxy not running, starting it again" | Add-Content $log
& node $Cli divert start *>> $log
