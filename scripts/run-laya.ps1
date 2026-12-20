# Runs Laya, the router's local decision model (hub/groove_hub/laya_server.py), in its own venv. Started hidden by
# the "Ghost Laya" scheduled task (install-laya.ps1). Port 7432 on Windows (7431 is the web relay); the hub knows.
$venv = Join-Path $env:LOCALAPPDATA 'GrooveBot\laya-venv'
$logDir = Join-Path $env:LOCALAPPDATA 'GrooveBot\laya'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$env:USE_TF = '0'
$env:HF_HUB_OFFLINE = '1'   # the model was downloaded by install-laya.ps1; never fetch at start
$server = Join-Path $PSScriptRoot '..\hub\groove_hub\laya_server.py'
& (Join-Path $venv 'Scripts\python.exe') $server *>> (Join-Path $logDir 'laya.log')
exit $LASTEXITCODE
