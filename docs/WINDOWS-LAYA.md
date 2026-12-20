# Laya on Windows (router's local decision model, port 7431)

**For Claude, or whoever sets up the PC.** On the Mac the installer sets up Laya by itself
(`scripts/mac/install-laya-agent.sh`). There is no Windows installer yet, so on a PC you do it by hand with the
steps below. It takes about 10 minutes, most of it downloads. Each step ends with a **Check**: don't go on until it
passes.

What Laya is: a small local model that helps the router (Sauron) pick which bot fits a message. It runs in its
**own** Python so its big libraries (torch) never land in the hub's or the bots' Python. The server is in the
repo: `hub\groove_hub\laya_server.py` (`GET /` for status, `POST /decide`). The hub looks for it at
`http://127.0.0.1:7431`. **If Laya is missing or down, everything still works**: the router just decides
without it.

On a PC it runs on the CPU (no Mac GPU). That is fine: it only answers short multiple-choice questions. Expect a
slower first load (up to a minute) and picks of a few hundred milliseconds.

This was written from the Mac setup and has **not been tested on a PC yet**. If a step fails, stop and report
the exact error rather than working around it.

## Before you start

- Ghost Bot is already cloned and the hub runs on this PC (the main setup is done).
- Use **PowerShell** (not Command Prompt) for every step.
- Set these two folders once at the top of the PowerShell window. `$GhostBot` is where the repo is cloned: change
  it if yours is elsewhere. `$HermesHome` must be the same Hermes home the hub uses; the line below picks it the
  way `scripts\start-hub.ps1` does (`HERMES_HOME` if set, else `%LOCALAPPDATA%\hermes`).

```powershell
$GhostBot   = "$env:USERPROFILE\GhostBot"
$HermesHome = if ($env:HERMES_HOME) { $env:HERMES_HOME } else { "$env:LOCALAPPDATA\hermes" }
```

If you close the window, run these two lines again before the next step.

## Step 1: Python 3.13

Install Python 3.13 (64-bit) if it isn't there:

```powershell
winget install -e --id Python.Python.3.13
```

Close and reopen PowerShell, then set the two folders again.

**Check:** `py -3.13 --version` prints `Python 3.13.x`.

## Step 2: Laya's own Python and Laya itself

```powershell
py -3.13 -m venv "$HermesHome\laya-venv"
& "$HermesHome\laya-venv\Scripts\python.exe" -m pip install --upgrade pip
& "$HermesHome\laya-venv\Scripts\python.exe" -m pip install laya==0.6.0
New-Item -ItemType Directory -Force "$HermesHome\laya" | Out-Null
```

Keep the version pinned at **0.6.0**: that is what the router was built and tested with. pip pulls the CPU
build of torch on Windows, which is what you want.

**Check:** `& "$HermesHome\laya-venv\Scripts\python.exe" -c "import laya; print('ok')"` prints `ok`.

## Step 3: Download the model once

The server runs offline later, so fetch the model now while online:

```powershell
$env:USE_TF = "0"
& "$HermesHome\laya-venv\Scripts\python.exe" -c "import laya; laya.Agent('convaiinnovations/laya')"
```

**Check:** the folder `$env:USERPROFILE\.cache\huggingface\hub\models--convaiinnovations--laya` exists.

## Step 4: Start Laya at every sign-in

This makes a Windows Scheduled Task named **GhostBot Laya** that starts Laya when you sign in, keeps it running,
retries if it crashes, and writes a log to `$HermesHome\laya\laya.log`. No admin rights and no secrets needed.

```powershell
$py     = "$HermesHome\laya-venv\Scripts\python.exe"
$server = "$GhostBot\hub\groove_hub\laya_server.py"
$log    = "$HermesHome\laya\laya.log"
$cmd    = "`$env:USE_TF='0'; `$env:HF_HUB_OFFLINE='1'; & '$py' '$server' *>> '$log'"

$action   = New-ScheduledTaskAction -Execute "powershell.exe" `
              -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"$cmd`""
$trigger  = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) `
              -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
              -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
Register-ScheduledTask -TaskName "GhostBot Laya" -Action $action -Trigger $trigger -Settings $settings -Force
Start-ScheduledTask -TaskName "GhostBot Laya"
```

A PowerShell window may flash for a moment at sign-in; that is the task starting Laya hidden.

Optional server settings, if ever needed (add them inside `$cmd` the same way as `USE_TF`):
`GHOST_LAYA_PORT` (default 7431; the hub expects 7431, so leave it) and `GHOST_LAYA_MODEL` (default
`convaiinnovations/laya`).

## Step 5: Check it answers

Wait about a minute for the first load, then:

```powershell
curl.exe -s http://127.0.0.1:7431/
```

prints `{"ready": true, "model": "convaiinnovations/laya"}`. `Get-Content "$HermesHome\laya\laya.log" -Tail 5`
shows `laya ready in ...s`. A real pick:

```powershell
$body = '{"state":"what is 2+2","questions":{"x":{"type":"choice","instructions":"is this hard","criteria":{"easy":"simple","hard":"complex"}}}}'
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:7431/decide -ContentType "application/json" -Body $body
```

returns `choice` = `easy` with probabilities. Then sign out and back in (or restart the PC) and run the first
check again to make sure it starts on its own.

A `BrokenPipeError` in the log is harmless: the hub stopped waiting after its 1-second limit.

## Turning it off or removing it

- Stop for now: `Stop-ScheduledTask -TaskName "GhostBot Laya"`
- Remove the startup task: `Unregister-ScheduledTask -TaskName "GhostBot Laya" -Confirm:$false`
- Remove Laya completely (ask first, this deletes files): delete the folder `$HermesHome\laya-venv`.

## If something goes wrong

| What you see | What to do |
|---|---|
| `py` not found | Reopen PowerShell after installing Python, or use the full path to `python.exe` |
| `Register-ScheduledTask` says access denied | Run PowerShell as your normal user (not another account); no admin is needed for a sign-in task |
| `curl` gets no answer after 2 minutes | Read `laya.log`. If it says the model is missing, redo Step 3 while online |
| Port 7431 already in use | Something else uses it: `Get-NetTCPConnection -LocalPort 7431` shows what. Don't change the port, the hub expects 7431 |
| Very slow picks | Normal right after start or after a quiet spell; warm picks are faster |
