# Close Antigravity and **wait until the processes really exit** (including the child process tree)
#
# Incident background: this used to be just `Stop-Process -Force` + a 3-second sleep. Electron's child process tree
# (language_server.exe etc.) often releases the exe file handles several seconds after the main process,
# so the binary-layer write right after hit "locked", leaving an "unarmored language_server.exe".
# Now: taskkill /F /T kills the whole tree, then poll until the process table is really empty (25 seconds max).

function Stop-AntigravityAndWait {
  param(
    [int]$TimeoutSeconds = 25,
    [string[]]$Names = @('Antigravity', 'language_server')
  )
  $killed = 0
  foreach ($n in $Names) {
    $procs = @(Get-Process -Name $n -ErrorAction SilentlyContinue)
    if ($procs.Count -eq 0) { continue }
    $killed += $procs.Count
    foreach ($p in $procs) {
      # /T = include the child process tree; /F = force
      & taskkill.exe /F /T /PID $p.Id 2>$null | Out-Null
    }
  }
  if ($killed -eq 0) { return 0 }

  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    $left = 0
    foreach ($n in $Names) {
      $left += @(Get-Process -Name $n -ErrorAction SilentlyContinue).Count
    }
    if ($left -eq 0) { return $killed }
    Start-Sleep -Milliseconds 400
  }
  # Return on timeout too and let the caller decide (the binary layer has its own locked fallback)
  return $killed
}
