# Starts the Groove Hub (hidden) if it is not already running. The desktop app does this itself;
# use this when you only want the web app (http://127.0.0.1:7430) or after changing hub code.
# Usage: start-hub.ps1 [-Restart]
param([switch]$Restart)

$port = if ($env:GROOVE_HUB_PORT) { [int]$env:GROOVE_HUB_PORT } else { 7430 }
$hermes = if ($env:HERMES_HOME) { $env:HERMES_HOME } else { Join-Path $env:LOCALAPPDATA 'hermes' }
$python = Join-Path $hermes 'hermes-agent\venv\Scripts\python.exe'
$hubDir = Join-Path (Split-Path $PSScriptRoot -Parent) 'hub'
$log = Join-Path $env:LOCALAPPDATA 'GrooveBot\hub.log'

if (-not (Test-Path $python)) { throw "Hermes Python environment not found at $python" }

$owner = (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue).OwningProcess | Select-Object -First 1
if ($owner -and $Restart) { Stop-Process -Id $owner -Force; Start-Sleep -Milliseconds 600; $owner = $null }
if ($owner) { "Groove Hub already running (pid $owner) on http://127.0.0.1:$port"; return }
# A hub that is still starting (connecting to Hermes can take over 30 s) isn't listening yet: don't start a second one.
$starting = Get-CimInstance Win32_Process -Filter "Name = 'python.exe'" -ErrorAction SilentlyContinue |
  Where-Object { $_.CommandLine -match '-m\s+groove_hub' }
if ($starting -and -not $Restart) { "Groove Hub is still starting (pid $($starting[0].ProcessId))"; return }

New-Item -ItemType Directory -Force (Split-Path $log -Parent) | Out-Null
# Start-Process truncates the log, so keep the previous run's log as hub.log.1 (the cause of a crash lives there).
if (Test-Path $log) { Move-Item -Force $log "$log.1" -ErrorAction SilentlyContinue }
$env:PYTHONIOENCODING = 'utf-8'
Start-Process -FilePath $python -ArgumentList '-m', 'groove_hub' -WorkingDirectory $hubDir -WindowStyle Hidden `
  -RedirectStandardError $log -RedirectStandardOutput "$log.out"

$deadline = (Get-Date).AddSeconds(90)
do { Start-Sleep -Milliseconds 500; $up = Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue } until ($up -or (Get-Date) -gt $deadline)
if ($up) { "Groove Hub started on http://127.0.0.1:$port (log: $log)" } else { throw "Groove Hub did not start. See $log" }
