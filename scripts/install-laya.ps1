# Installs (or with -Remove, removes) Laya, the router's local decision model, on Windows: the same Laya 0.6.0 and
# model (convaiinnovations/laya) as the Mac's docs/FRIEND-SETUP.md Step 7, in its own venv so torch never lands in
# the hub's or Hermes' Python. Torch is the CPU build (the GPU stays for Ollama; a pick is a small encoder pass).
# Runs at logon as the hidden "Ghost Laya" task and restarts if it stops. No admin rights needed.
# Usage: powershell -ExecutionPolicy Bypass -File scripts\install-laya.ps1 [-Python <path to python.exe>] [-Remove]
param([switch]$Remove, [string]$Python = '')
$ErrorActionPreference = 'Stop'
$name = 'Ghost Laya'
$venv = Join-Path $env:LOCALAPPDATA 'GrooveBot\laya-venv'
if ($Remove) {
  Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
  Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
  "Removed '$name'. The venv stays at $venv (delete it by hand to free the space)."
  return
}

if (-not $Python) {
  foreach ($v in '3.13', '3.12', '3.11') {
    try { $p = (& py "-$v" -c 'import sys; print(sys.executable)' 2>$null); if ($LASTEXITCODE -eq 0 -and $p) { $Python = $p.Trim(); break } } catch {}
  }
}
if (-not $Python) { throw 'No Python 3.11 to 3.13 found (py launcher). Pass -Python <path to python.exe>.' }
"Python: $Python"

if (-not (Test-Path (Join-Path $venv 'Scripts\python.exe'))) { & $Python -m venv $venv }
$py = Join-Path $venv 'Scripts\python.exe'
& $py -m pip install --upgrade pip --quiet
& $py -m pip install torch --index-url https://download.pytorch.org/whl/cpu --quiet
if ($LASTEXITCODE -ne 0) { throw 'torch install failed' }
& $py -m pip install laya==0.6.0 --quiet
if ($LASTEXITCODE -ne 0) { throw 'laya install failed' }

# Download the model once while online; the task runs offline (HF_HUB_OFFLINE=1 in run-laya.ps1).
$env:USE_TF = '0'
& $py -c "import laya; laya.Agent('convaiinnovations/laya'); print('model ready')"
if ($LASTEXITCODE -ne 0) { throw 'model download failed' }

$run = Join-Path $PSScriptRoot 'run-laya.ps1'
$action = New-ScheduledTaskAction -Execute 'conhost.exe' `
  -Argument "--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$run`""
$atLogon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
  -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Seconds 0) `
  -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
Register-ScheduledTask -TaskName $name -Action $action -Trigger $atLogon -Settings $settings -Principal $principal -Force | Out-Null
Start-ScheduledTask -TaskName $name
"Installed '$name' on http://127.0.0.1:7432 (log: $env:LOCALAPPDATA\GrooveBot\laya\laya.log). It takes ~10-20 s to load."
