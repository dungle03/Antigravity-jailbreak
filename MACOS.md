# macOS port notes (local changes, not upstream-supported)

Upstream only supports Windows 10/11 (`install.ps1` + `language_server.exe`). This machine is macOS + Antigravity **2.39.0**:
the macOS `app.asar` is byte-for-byte identical (sha256) to the 2.39.0 profile, and all 250/250 patch anchors exist as-is in `language_server` (Mach-O),
so only the platform layer had to be swapped; the six-layer armor logic itself is unchanged.

## Install / uninstall / check

```bash
./install.sh      # preflight → back up current state → quit Antigravity → layered install → re-sign → launchd starts proxy → startup self-check
./uninstall.sh    # quit app → remove autostart → unfreeze updater → restore layer by layer → re-sign
node bin/agarmor.mjs status    # health check (shape showing near is expected on macOS: the profile sha is for the Windows exe, anchor coverage is still 100%)
node bin/agarmor.mjs verify
```

## What changed (all darwin branches; Windows behavior unchanged)

| File | Change |
|---|---|
| `src/util/platform.mjs` (new) | Platform detection, `.app` path derivation, ad-hoc signing; before re-signing the bundle, sign `language_server` separately (`--deep` does not sign standalone Mach-O files under `Resources/bin`, and leaving Google's old signature on them gets them SIGKILL'd by AMFI at launch), then `codesign --deep` |
| `src/util/paths.mjs` | Host path `/Applications/Antigravity.app/Contents`, `Resources/bin/language_server`; home directory via `os.homedir()` (it used `USERPROFILE`, which on mac turns into a relative path written into the repo) |
| `src/util/hostfind.mjs` | Common macOS paths + `pgrep`/`ps` to find the host; registry/PowerShell paths are Windows-only |
| `src/util/launch.mjs` | Launch with `open -a <bundle> --args ...`, stop with `pkill -x`, liveness via `pgrep -x` |
| `src/probe/alive.mjs` | Liveness/port listening via `pgrep`/`lsof` |
| `src/layers/binary.mjs` | Sets the execute bit before the `--stamp` self-check, and ad-hoc signs a one-shot copy before running it (signing the copy changes file length; signing the tmp file directly would break the equal-length invariant and be rolled back by verify; on arm64 the kernel kills a binary with an invalid signature); the swap still uses the unsigned equal-length file, with the final signing done at bundle level; restores the execute bit after rollback |
| `src/layers/ide.mjs` | **Critical**: keeps `ElectronAsarIntegrity` in `Info.plist` in sync (= `SHA256(asar header JSON bytes)`; if it doesn't match, Electron refuses to load the asar and the app silently fails to start) |
| `src/layers/update.mjs` | `Resources/app-update.yml` path, chmod instead of `attrib`, ShipIt pending directory |
| `src/layers/egress.mjs` | System proxy via `scutil --proxy` (the unit test that injects `run` keeps registry parsing) |
| `src/layers/hooks.mjs` | Hook commands use an absolute node path (a GUI app's PATH has no Homebrew, so a bare `node` silently won't be found) |
| `src/cli/{app,divert,doctor,install,ensure,uninstall,rollback}.mjs`, `src/report/status.mjs`, `src/host/asar/verify.mjs` | Bundle paths, `ps`/`lsof` to find the port holder, auto re-sign after bundle changes, BYOK directory, `Resources/` case in asar.unpacked |

## macOS-specific risks (know before installing)

1. **Code signing**: after modifying the asar / binary / plist the official signature is invalid overall, so ad-hoc re-signing with `codesign --force --deep --sign -` is required
   (install/uninstall/ensure/rollback already do it automatically). The app runs locally, but is no longer the officially signed build; system updates are blocked by the freeze layer,
   so to upgrade first run `./uninstall.sh` or `node bin/agarmor.mjs update unfreeze --apply`.
2. **Shape gate shape=near**: the sha256/size in the profile come from the Windows exe, and the macOS Mach-O doesn't match, so it can only be judged near;
   anchor coverage is 100% (slotprobe measured 250/250, `host probe` misses 0), so `install --force` is fine. In `status`,
   binary showing near is normal — don't misread it as drift.
3. **Proxy persistence**: Windows uses a Startup-folder shortcut; macOS uses a LaunchAgent at
   `~/Library/LaunchAgents/com.agarmor.divert.plist` (`divert run` stays in the foreground, KeepAlive brings it back up automatically).
4. Hook execution in real sessions has not yet been proven inside the macOS GUI (`verify --layer=hooks` only proves the scripts run under the current node);
   2.39 is fail-open, so a dead hook is invisible in the UI and only shows up as the `hookDead` red light in `status`.
5. Original backups: the tool's own backups live in `state/host-backups/`, `state/backup/`; `install.sh` additionally saves a pre-change copy of
   `~/.gemini/config/*` to `state/pre-install-<timestamp>/`.

## Verified

- `node --test ...`: 150 passed / 1 skipped (matches unmodified; when the `state/` directory doesn't exist the heal test hits a pre-existing upstream ENOENT fragility,
  just create `state/` first — unrelated to this port).
- `doctor` all OK (exit code 0), `host probe`: 2.39.0 profile loaded, anchor coverage 100%, misses 0, block fit 2274B, asar unpacked=378.
- After install: `verify` clean on all three layers (binary/ide/hooks), badge self-check, proxy liveness probe `http://127.0.0.1:50100/__agarmor_alive` 200.
