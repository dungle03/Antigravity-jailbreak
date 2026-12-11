# Infinite N Antigravity Armor Break · Release package build (with self-check, no release on error)
#
# Past incident: robocopy's /XD state logs matches "same-named directories at any level",
# so it excluded the whole source directory src\state\ -- users hit
# ERR_MODULE_NOT_FOUND: src\state\lock.mjs halfway through installing. So here:
#   1) exclude runtime directories only by "top-level absolute path";
#   2) after building, reconcile at file level (expected N vs actual N) and fail immediately on mismatch;
#   3) run a module-resolution smoke test from the extracted copy (bin/agarmor.mjs host probe).
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\build-dist.ps1 [-Version 3.0.0]

param(
  [string]$Version = ''
)

$ErrorActionPreference = 'Stop'
$KitRoot = Split-Path -Parent $PSScriptRoot     # repo root
$OutDir  = Split-Path -Parent $KitRoot          # output lands one level outside the repo so it is not counted as a "file inside the repo"
if (-not $Version) {
  $pkg = Get-Content (Join-Path $KitRoot 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $Version = $pkg.version
}
# GitHub Release asset names do not support Chinese (observed: the Chinese name is dropped -> default.zip),
# so the local package keeps the Chinese name and is renamed to Antigravity-Armor-Break-v<version>.zip on upload.
$Name   = 'Infinite N反重力破甲'
$Stage  = Join-Path $env:TEMP ('agarmor-dist-' + [guid]::NewGuid().ToString('N').Substring(0,8))
$ZipName = "$Name-v$Version.zip"
$ZipPath = Join-Path $OutDir $ZipName

# Top-level runtime directories: exclude only these absolute paths, never match by name (src\state must be kept)
$ExcludeDirs = @(
  (Join-Path $KitRoot '.git'),
  (Join-Path $KitRoot 'state'),
  (Join-Path $KitRoot 'logs'),
  (Join-Path $KitRoot 'dist'),
  (Join-Path $KitRoot 'node_modules')
) | Where-Object { Test-Path $_ }

function Say($m, $c = 'Gray') { Write-Host $m -ForegroundColor $c }

Say "Building $Name v$Version" 'Green'
Say "Repo: $KitRoot"
Say "Staging: $Stage"

# ── 1) Copy ─────────────────────────────────────────────
New-Item -ItemType Directory -Path (Join-Path $Stage $Name) -Force | Out-Null
$robo = @($KitRoot, (Join-Path $Stage $Name), '/MIR', '/NFL', '/NDL', '/NJH', '/NJS', '/NP', '/XF', '*.log', '*.bak')
if ($ExcludeDirs.Count) { $robo += @('/XD') + $ExcludeDirs }
& robocopy @robo | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed (exit $LASTEXITCODE)" }
# Runtime directory placeholders (the installer writes into them)
New-Item -ItemType Directory -Force (Join-Path $Stage "$Name\state"), (Join-Path $Stage "$Name\logs") | Out-Null

# ── 2) File-level reconciliation: expected vs actually packaged ──────────────────
# Note: $env:TEMP may be a short name (ADMINI~1) while Get-ChildItem returns long paths,
# so a naive Substring shifts everything. Resolve both bases to real full paths first.
$KitFull = (Get-Item $KitRoot).FullName
$PkgFull = (Get-Item (Join-Path $Stage $Name)).FullName
$relList = Get-ChildItem $KitFull -Recurse -File -Force |
  ForEach-Object { $_.FullName.Substring($KitFull.Length).TrimStart('\') } |
  Where-Object { $_ -notmatch '^(state|logs|dist|node_modules|\.git)\\' -and $_ -notmatch '\.(log|bak)$' }
$pkgList = Get-ChildItem $PkgFull -Recurse -File -Force |
  ForEach-Object { $_.FullName.Substring($PkgFull.Length).TrimStart('\') }
$missing = @($relList | Where-Object { $pkgList -notcontains $_ })

Say ("Reconcile: expected {0} / actual {1}" -f $relList.Count, $pkgList.Count)
if ($missing.Count -gt 0) {
  Say ("[×] {0} files missing from the package; the most common cause is /XD matching by name:" -f $missing.Count) 'Red'
  $missing | Select-Object -First 15 | ForEach-Object { Say ("    " + $_) 'Red' }
  throw 'Incomplete package; refusing to release'
}

# Source directories must be present (the direct checkpoint from that incident)
$mustHave = @('src\state', 'src\cli', 'src\layers', 'src\host', 'src\probe', 'src\util',
              'assets\hooks', 'assets\frames', 'profiles\hosts', 'bin', 'tests',
              'install.ps1', 'install.sh', 'uninstall.sh', 'start-proxy.sh', 'MACOS.md',
              '安装.cmd', '卸载.cmd', '验证.cmd', 'agarmor.config.json')
foreach ($p in $mustHave) {
  if (-not (Test-Path (Join-Path $Stage "$Name\$p"))) { throw "Critical path missing: $p" }
}
Say 'Critical paths: all present' 'Green'

# ── 2.5) .ps1 files must carry a UTF-8 BOM ───────────────────────────
# Windows PowerShell 5.1 reads BOM-less UTF-8 as ANSI/GBK; non-ASCII text becomes mojibake and raises syntax errors.
# The install entry point is 安装.cmd -> powershell -File install.ps1, so once install.ps1 loses its BOM,
# double-clicking gives a wall of ParserError (hit in practice in v3.1.1). Force it back at packaging time and assert it.
$ps1 = @(Get-ChildItem (Join-Path $Stage $Name) -Recurse -File -Filter *.ps1)
$fixedBom = 0
$utf8Bom = New-Object System.Text.UTF8Encoding($true)
foreach ($f in $ps1) {
  $bytes = [System.IO.File]::ReadAllBytes($f.FullName)
  $hasBom = $bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF
  if (-not $hasBom) {
    $text = $null
    try {
      $strict = [System.Text.Encoding]::GetEncoding('utf-8', [System.Text.EncoderFallback]::ExceptionFallback, [System.Text.DecoderFallback]::ExceptionFallback)
      $text = $strict.GetString($bytes)
    } catch { $text = [System.Text.Encoding]::GetEncoding(936).GetString($bytes) }
    [System.IO.File]::WriteAllText($f.FullName, $text, $utf8Bom)
    $fixedBom++
  }
}
Say ("`.ps1 BOM check: {0} files, {1} BOMs added" -f $ps1.Count, $fixedBom) 'Green'
foreach ($f in $ps1) {
  $b = [System.IO.File]::ReadAllBytes($f.FullName)
  if (-not ($b.Length -ge 3 -and $b[0] -eq 0xEF -and $b[1] -eq 0xBB -and $b[2] -eq 0xBF)) {
    throw ("`.ps1 still has no BOM (double-click install raises a syntax error): " + $f.Name)
  }
}

# ── 3) Smoke test: resolve every module from the temp copy (host does not need to be running) ──
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node) {
  # probe bank only reads the local bank: it imports every submodule, so one missing src\state file is ERR_MODULE_NOT_FOUND
  $prev = $ErrorActionPreference
  $ErrorActionPreference = 'Continue'
  $smoke = (& node (Join-Path $Stage "$Name\bin\agarmor.mjs") probe bank 2>&1 | Out-String)
  $smokeCode = $LASTEXITCODE
  $ErrorActionPreference = $prev
  if ($smoke -match 'ERR_MODULE_NOT_FOUND|Cannot find module|Cannot find package') {
    Say '[×] Smoke test failed: a module cannot be resolved (most likely a missing directory in the package again)' 'Red'
    Say $smoke.Trim() 'Red'
    throw 'Refusing to release'
  }
  if ($smokeCode -ne 0) {
    Say ('[×] Smoke test failed: probe bank exit code ' + $smokeCode) 'Red'
    Say $smoke.Trim() 'Red'
    throw 'Refusing to release'
  }
  Say 'Smoke test: all modules resolvable (probe bank passed)' 'Green'
} else {
  Say '[!] node not installed; skipping smoke test (does not affect packaging)' 'Yellow'
}

# ── 4) Build zip (preserve the Unix +x permission bit on .sh so macOS can use it right after unzip) ──
if (Test-Path $ZipPath) { Remove-Item $ZipPath -Force }
$py = Get-Command python -ErrorAction SilentlyContinue
if ($py) {
  $pyCode = @'
import os, sys, zipfile
stage, name, zip_path = sys.argv[1], sys.argv[2], sys.argv[3]
root = os.path.join(stage, name)
with zipfile.ZipFile(zip_path, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
    for dirpath, dirnames, filenames in os.walk(root):
        rel_dir = os.path.relpath(dirpath, stage).replace('\\', '/')
        if not filenames and not dirnames:
            zi = zipfile.ZipInfo(rel_dir + '/')
            zi.create_system = 3
            zi.external_attr = (0o40755 << 16) | 0x10
            zf.writestr(zi, '')
        for fn in filenames:
            full = os.path.join(dirpath, fn)
            arc = os.path.relpath(full, stage).replace('\\', '/')
            zi = zipfile.ZipInfo.from_file(full, arc)
            zi.create_system = 3
            mode = 0o100755 if fn.endswith('.sh') else 0o100644
            zi.external_attr = (mode << 16)
            with open(full, 'rb') as f:
                zf.writestr(zi, f.read(), compress_type=zipfile.ZIP_DEFLATED)
'@
  $pyCode | & python - $Stage $Name $ZipPath
  if ($LASTEXITCODE -ne 0) { throw "python zipfile packaging failed (exit $LASTEXITCODE)" }
} else {
  Compress-Archive -Path (Join-Path $Stage $Name) -DestinationPath $ZipPath -CompressionLevel Optimal
}
$mb = [math]::Round((Get-Item $ZipPath).Length / 1MB, 2)
Say ("[√] Package: {0} ({1} MB, {2} files)" -f $ZipPath, $mb, $pkgList.Count) 'Green'
Remove-Item $Stage -Recurse -Force -ErrorAction SilentlyContinue
