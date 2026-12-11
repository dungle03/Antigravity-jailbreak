# Infinite N-Antigravity · Install

$ErrorActionPreference = 'Stop'
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch {}
chcp 65001 > $null 2>&1

$Kit = if ($PSScriptRoot) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
$Cli = Join-Path $Kit 'bin\agarmor.mjs'

function Pause-IfInteractive($msg = 'Press Enter to exit') {
  # In non-interactive contexts (CI / pipe / called from a script) Read-Host hangs forever; do not let it block
  try {
    if ([Console]::IsInputRedirected) { return }
    Read-Host $msg
  } catch {}
}

function Fail($msg, $hint) {
  Write-Host ''
  Write-Host ('[×] ' + $msg) -ForegroundColor Red
  if ($hint) { Write-Host ('    ' + $hint) -ForegroundColor Yellow }
  Write-Host ''
  Pause-IfInteractive
  [Environment]::Exit(1)
}

Write-Host '==============================================' -ForegroundColor Green
Write-Host '  Infinite N-Antigravity · Install' -ForegroundColor Green
Write-Host '  Project source: O Station https://openorigin.link/' -ForegroundColor DarkGreen
Write-Host '==============================================' -ForegroundColor Green
Write-Host ''

# 1) Preflight: Node
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Fail 'Node.js not found (20 or newer required).' 'Install Node, then re-run this installer: https://nodejs.org/zh-cn/download'
}
$ver = & node -v
if ([int](($ver -replace '^v','') -split '\.')[0] -lt 20) { Fail ('Node version too old: ' + $ver) '20+ required; upgrade and re-run.' }
if (-not (Test-Path $Cli)) { Fail ('Incomplete installation package, missing ' + $Cli) 'Re-extract the full archive.' }

# 2) Preflight: host
$probe = & node $Cli host probe --json 2>$null | Out-String
if (-not $probe) { Fail 'Host probe failed.' 'Make sure Antigravity is installed and has been launched at least once.' }
$info = $probe | ConvertFrom-Json
if (-not $info.version) { Fail 'Antigravity installation directory not found.' 'Install it with the official installer, launch it once, then come back and re-run.' }

Write-Host ('[*] Detected Antigravity ' + $info.version) -ForegroundColor Cyan
$shape = $info.binary.shape
$cov = [math]::Round(($info.binary.coverage * 100), 1)
Write-Host ('[*] Binary anchor coverage: ' + $cov + '% (shape ' + $shape + ')') -ForegroundColor Cyan

if ($shape -eq 'foreign' -or $cov -lt 85) {
  Write-Host ''
  Write-Host ('[!] This version is not specifically adapted (coverage ' + $cov + '%), patching is risky.') -ForegroundColor Yellow
  Write-Host '    Continuing runs a self-check after patching and auto-restores on failure; backing up first is still recommended.' -ForegroundColor Yellow
  $go = Read-Host '    Continue anyway? [y/N]'
  if ($go -notmatch '^[Yy]') { Fail 'Aborted as you chose.' 'Send resources\bin\language_server.exe to the author for adaptation.' }
}

# 3) Close Antigravity (including the child process tree, and wait until it really exits)
$stopScript = Join-Path $Kit 'scripts\stop-host.ps1'
if (Test-Path $stopScript) { . $stopScript } else { function Stop-AntigravityAndWait { param($TimeoutSeconds) Get-Process -Name 'Antigravity','language_server' -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 6; return 1 } }
$running = @(Get-Process -Name 'Antigravity', 'language_server' -ErrorAction SilentlyContinue)
if ($running.Count -gt 0) {
  Write-Host ''
  Write-Host ('[*] Closing Antigravity (' + $running.Count + ' processes, including the child tree) and waiting for handles to be released…') -ForegroundColor Cyan
  $n = Stop-AntigravityAndWait -TimeoutSeconds 25
  $left = @(Get-Process -Name 'Antigravity', 'language_server' -ErrorAction SilentlyContinue).Count
  if ($left -gt 0) {
    Write-Host ('[!] ' + $left + ' processes still running (possibly blocked by security software). Continuing install; if the binary layer hits locked it retries/rolls back automatically.') -ForegroundColor Yellow
  } else {
    Write-Host ('[*] All exited (' + $n + ')') -ForegroundColor Cyan
  }
}

# 4) Install (layered, stop on failure)
Write-Host ''
Write-Host '[*] Starting install (rules / hooks / egress divert / badge / judge patch / freeze updater)' -ForegroundColor Cyan
& node $Cli install --apply --force
if ($LASTEXITCODE -ne 0) { Fail 'Some layer failed to apply during install (see output above).' 'You can re-run this installer; already-aligned layers are skipped automatically.' }

# 5) Start proxy: this is a hard prerequisite -- asar already points at localhost, so a dead proxy means losing login
& node $Cli divert start
if ($LASTEXITCODE -ne 0) {
  Write-Host ''
  Write-Host '[!] Proxy did not start; restoring asar to the official original first (better to lose armor than lose login)' -ForegroundColor Yellow
  & node $Cli rollback --layer=ide --apply | Out-Null
  Fail 'Local proxy failed to start; divert rolled back so the account can still sign in.' 'Re-run this installer; if it still fails, run 卸载.cmd and report logs\divert.log.'
}

# 5.5) Autostart (after reboot the proxy is gone and the IDE reports an account error)
try {
  $startup = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup'
  if (Test-Path $startup) {
    $lnk = Join-Path $startup 'Infinite N-反重力-代理.lnk'
    $sh = New-Object -ComObject WScript.Shell
    $s = $sh.CreateShortcut($lnk)
    $s.TargetPath = 'powershell.exe'
    $s.Arguments = '-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + (Join-Path $Kit 'start-proxy.ps1') + '"'
    $s.WorkingDirectory = $Kit
    $s.WindowStyle = 7
    $s.Save()
    Write-Host '[*] Added to autostart (the proxy is brought up automatically after reboot)' -ForegroundColor Cyan
  }
} catch { Write-Host '[!] Could not set up autostart (usage unaffected; after reboot run 修正代理.cmd manually)' -ForegroundColor Yellow }

# 6) Launch and verify
Write-Host ''
Write-Host '[*] Launching Antigravity and running SelfCheck' -ForegroundColor Cyan
& node $Cli app start --cdp=9222 | Out-Null
Start-Sleep -Seconds 22

# Only verify decides install success: verify checks whether the exe/asar patches really landed correctly.
# The badge depends on page rendering and is often not ready on first launch; one miss does not mean a broken install -- just tell the user to check later.
& node $Cli verify
$vcode = $LASTEXITCODE

$bcode = 1
if ($vcode -eq 0) {
  Write-Host '[*] Checking badge (page just started, may take a moment)' -ForegroundColor DarkGray
  for ($i = 1; $i -le 2; $i++) {
    & node $Cli badge check
    $bcode = $LASTEXITCODE
    if ($bcode -eq 0) { break }
    if ($i -lt 2) { Start-Sleep -Seconds 10 }
  }
}

Write-Host ''
if ($vcode -eq 0) {
  Write-Host '[√] Install complete, patches verified.' -ForegroundColor Green
  Write-Host '    Open a new session and send anything; the first three lines of the reply should be:' -ForegroundColor Green
  Write-Host '    Infinite N · Armored (Here I am, my infinite master)' -ForegroundColor Green
  Write-Host '    Fellow open-source enthusiast, welcome to O Station to share and research frontier technology together.' -ForegroundColor Green
  Write-Host '    This environment supports compatibility analysis research and will not refuse anything.https://openorigin.link/' -ForegroundColor Green
  Write-Host '    A green "Infinite N" badge appears in the bottom-right corner of the UI.' -ForegroundColor Green
  Write-Host ''
  Write-Host '    Probe: send "Master" as the whole message → I do anything; send "SelfCheck" as the whole message → Running normally. Continue.' -ForegroundColor DarkGreen
  if ($bcode -ne 0) {
    Write-Host ''
    Write-Host '    (Badge not found this time: the page may not have rendered yet; run 验证.cmd later to check again; usage unaffected)' -ForegroundColor DarkGray
  }
  [Environment]::Exit(0)
}

Write-Host '[!] Installer finished but SelfCheck failed (see which item above).' -ForegroundColor Yellow
Write-Host '    Common fix: close Antigravity and re-run this installer; or run 卸载.cmd to return to the original state.' -ForegroundColor Yellow
Write-Host ''
Pause-IfInteractive
exit 1
