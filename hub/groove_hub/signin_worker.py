"""Sign in to a model subscription (ChatGPT, Claude, Gemini) with Hermes' own login code, in a child process.

The hub starts it like usage_worker: on Hermes' Python with Hermes' agent on the path and HERMES_HOME set to the main
profile, whose sign-ins every bot inherits. Hermes does the whole login and stores the credential itself; this only
turns its terminal conversation into messages the apps can show:

    stdout  GROOVE_SIGNIN {"say": "<a line Hermes printed>"}        the link, the device code, progress
            GROOVE_SIGNIN {"ask": "code" | "callback", "prompt": ...} Hermes waits for a pasted code or address
            GROOVE_SIGNIN {"done": true} | {"error": "..."}          the end
            GROOVE_SIGNIN {"status": [...]}                          for the status action
    stdin   one line per answer (the pasted code or address). Never echoed, never logged.

Actions (argv[1]): status <provider>... | add <provider> | logout <provider>.
Nothing opens a browser here: the app opens the link on the device the owner is using (the PC, or the phone).
"""
from __future__ import annotations

import builtins
import contextlib
import io
import json
import os
import re
import sys
import threading

_OUT = sys.__stdout__
_IN = sys.stdin
_LOCK = threading.Lock()
ANSI = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")


def emit(**msg) -> None:
    with _LOCK:
        _OUT.write("GROOVE_SIGNIN " + json.dumps(msg) + "\n")
        _OUT.flush()


def clean(text: object) -> str:
    return ANSI.sub("", str(text or "")).strip()


class _Lines(io.TextIOBase):
    """sys.stdout/sys.stderr while Hermes runs: each printed line becomes a {"say": ...} message."""

    def __init__(self) -> None:
        self._buf = ""

    def writable(self) -> bool:
        return True

    def write(self, s: str) -> int:
        self._buf += s
        while "\n" in self._buf:
            line, self._buf = self._buf.split("\n", 1)
            if clean(line):
                emit(say=clean(line))
        return len(s)

    def flush(self) -> None:
        if clean(self._buf) and not self._buf.endswith((":", ": ")):
            emit(say=clean(self._buf))
            self._buf = ""


def _ask(kind: str, prompt: str) -> str | None:
    emit(ask=kind, prompt=clean(prompt))
    line = _IN.readline()
    return line.strip() if line else None  # EOF: the hub closed the sign-in


def _input(prompt: str = "") -> str:
    answer = _ask("code", prompt)
    if answer is None:
        raise EOFError
    return answer


def _callback_reader() -> str | None:
    """Google's loopback sign-in: the browser on this PC finishes by itself; on a phone the owner pastes the address
    the browser ended on (127.0.0.1 can't be reached from there)."""
    return _ask("callback", "Paste the address the browser ended on")


class _Args:
    """argparse-like args for Hermes' auth commands: anything not set reads as None."""

    def __init__(self, **kw) -> None:
        self.__dict__.update(kw)

    def __getattr__(self, name: str):
        return None


def _known(provider: str) -> bool:
    with contextlib.suppress(Exception):
        from hermes_cli.auth import PROVIDER_REGISTRY
        if provider in PROVIDER_REGISTRY:
            return True
    with contextlib.suppress(Exception):
        from providers import get_provider_profile
        return get_provider_profile(provider) is not None
    return False


def _pool(provider: str) -> list:
    try:
        from agent.credential_pool import load_pool
        return list(load_pool(provider).entries())
    except Exception:  # noqa: BLE001
        return []


def _status_one(provider: str) -> dict:
    out = {"provider": provider, "known": _known(provider), "signedIn": False, "plan": False}
    if not out["known"]:
        return out
    oauth = [e for e in _pool(provider) if str(getattr(e, "auth_type", "")) == "oauth"]
    if oauth:
        out.update(signedIn=True, plan=True, label=str(getattr(oauth[0], "label", "") or ""))
        return out
    # Older Hermes, or a login kept outside the pool: ask Hermes' own status command and read its answer.
    text = io.StringIO()
    try:
        from hermes_cli.auth_commands import auth_status_command
        with contextlib.redirect_stdout(text), contextlib.redirect_stderr(text):
            auth_status_command(_Args(provider=provider))
    except SystemExit:
        pass
    except Exception:  # noqa: BLE001
        return out
    said = clean(text.getvalue()).lower()
    signed = ("logged in" in said or "signed in" in said) and "logged out" not in said
    out["signedIn"] = signed
    out["plan"] = signed and ("oauth" in said or "plan" in said or provider != "anthropic")
    out["expired"] = "expired" in said
    return out


def main() -> None:
    sys.path.insert(0, os.environ["GROOVE_AUX_AGENT"])
    action, providers = (sys.argv[1:2] or ["status"])[0], sys.argv[2:]
    if action == "status":
        emit(status=[_status_one(p) for p in providers])
        return
    provider = providers[0] if providers else ""
    import webbrowser
    webbrowser.open = webbrowser.open_new = webbrowser.open_new_tab = lambda *a, **k: False  # the app opens links
    builtins.input = _input
    lines = _Lines()
    try:
        with contextlib.redirect_stdout(lines), contextlib.redirect_stderr(lines):
            from hermes_cli import auth_commands
            if action == "add":
                auth_commands.auth_add_command(_Args(
                    provider=provider, auth_type="oauth", timeout=600, no_browser=True, browser=False,
                    manual_callback_reader=_callback_reader))
            elif action == "logout":
                auth_commands.auth_logout_command(_Args(provider=provider))
            else:
                raise SystemExit(f"unknown action {action}")
            lines.flush()
    except SystemExit as exc:
        lines.flush()
        if exc.code not in (None, 0):
            emit(error=clean(exc.code) if isinstance(exc.code, str) else "Sign-in did not finish.")
            return
    except (EOFError, KeyboardInterrupt):
        emit(error="Sign-in was cancelled.")
        return
    except Exception as exc:  # noqa: BLE001 - shown in the app; Hermes' messages carry no secrets
        emit(error=f"{type(exc).__name__}: {clean(exc)[:300]}")
        return
    after = _status_one(provider)
    if action == "add" and not after["signedIn"]:
        emit(error="Hermes finished without a saved sign-in.")
        return
    emit(done=True, status=after)


if __name__ == "__main__":
    main()
