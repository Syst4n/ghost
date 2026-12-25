# Laya on Windows (the router's local decision model, port 7432)

**For Claude, or whoever sets up the PC.** Laya is a small local model that helps the router (Sauron) pick which bot
fits a message. It has its **own** Python, so its big libraries (torch) never land in the hub's or the bots' Python,
and it runs on the processor, not the graphics card. **If Laya is missing or down, everything still works**: the
router decides without it.

The port is **7432** on Windows, because the web relay already uses 7431 there. The hub knows this by itself.

## Install

You need Ghost Bot cloned with the hub running, and Python 3.11, 3.12 or 3.13
(`winget install -e --id Python.Python.3.13`, then reopen PowerShell). In PowerShell, in the Ghost Bot folder:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-laya.ps1
```

It makes the Python in `%LOCALAPPDATA%\GrooveBot\laya-venv`, installs Laya 0.6.0, downloads the model once, and adds
the task **Ghost Laya**, which starts at sign-in and restarts if it stops. No admin rights are needed. If Python isn't
found, add `-Python <path to python.exe>`.

**Check** (wait up to a minute after the install):

```powershell
curl.exe -s http://127.0.0.1:7432/
```

prints `{"ready": true, "model": "convaiinnovations/laya"}`.

## Stop or remove

- Stop for now: `Stop-ScheduledTask -TaskName "Ghost Laya"`
- Remove the task: `powershell -ExecutionPolicy Bypass -File scripts\install-laya.ps1 -Remove`. The Python folder
  stays; delete it by hand to free the space.

## If something goes wrong

| What you see | What to do |
|---|---|
| "No Python 3.11 to 3.13 found" | Install Python as above, reopen PowerShell, run the script again |
| No answer after 2 minutes | Read `%LOCALAPPDATA%\GrooveBot\laya\laya.log`. If the model is missing, run the script again while online |
| Port 7432 already in use | `Get-NetTCPConnection -LocalPort 7432` shows what uses it. To move Laya, set `GHOST_LAYA_PORT` for your Windows user, so the hub and Laya both see it, then sign out and in |
| `BrokenPipeError` in the log | Harmless: the hub stopped waiting for a slow answer |
