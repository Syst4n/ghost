"""Plan sign-in (ChatGPT, Gemini, Claude) through signin_worker, with stand-in Hermes modules instead of Hermes.

The stand-ins print and ask the way Hermes' own logins do (device code; a pasted code read with input(); Google's
pasted callback address through manual_callback_reader), so the worker's messages and the hub's SignIn parsing are
checked end to end in a real child process. Runs anywhere (no Hermes needed).
"""
import os
import sys
import tempfile
import textwrap
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from groove_hub import caps, subscriptions as subs  # noqa: E402

FAKE = {
    "hermes_cli/__init__.py": "",
    "hermes_cli/auth.py": "PROVIDER_REGISTRY = {'openai-codex': 1, 'anthropic': 1}\n",
    "providers/__init__.py": "def get_provider_profile(name):\n    return object() if name == 'google-ai-ultra' else None\n",
    "agent/__init__.py": "",
    "agent/credential_pool.py": textwrap.dedent("""
        import json, os
        class E:
            def __init__(self, d): self.__dict__.update(d)
        class P:
            def __init__(self, p): self.p = p
            def entries(self):
                f = os.path.join(os.environ['HERMES_HOME'], 'pool.json')
                rows = json.load(open(f)) if os.path.exists(f) else {}
                return [E(r) for r in rows.get(self.p, [])]
        def load_pool(p): return P(p)
        def save(p, label):
            f = os.path.join(os.environ['HERMES_HOME'], 'pool.json')
            rows = json.load(open(f)) if os.path.exists(f) else {}
            rows.setdefault(p, []).append({'auth_type': 'oauth', 'label': label})
            json.dump(rows, open(f, 'w'))
        """),
    "hermes_cli/auth_commands.py": textwrap.dedent("""
        import time, webbrowser
        from agent.credential_pool import save
        def auth_add_command(args):
            webbrowser.open('https://should-not-open.example')
            if args.provider == 'openai-codex':
                print('To continue, follow these steps:\\n')
                print('  1. Open this URL in your browser:')
                print('     \\033[94mhttps://auth.openai.com/codex/device\\033[0m\\n')
                print('  2. Enter this code:')
                print('     \\033[94mABCD-12345\\033[0m\\n')
                time.sleep(0.5)
                save(args.provider, 'me@example.com')
            elif args.provider == 'anthropic':
                print('Open this link in your browser:')
                print('  https://claude.ai/oauth/authorize?code=true&state=xyz')
                code = input('Authorization code: ')
                if code != 'good#xyz':
                    raise SystemExit('Login failed: wrong code')
                save(args.provider, 'claude-oauth-1')
            elif args.provider == 'google-ai-ultra':
                print('Open this URL to authorize Hermes with Google:\\n  https://accounts.google.com/o/oauth2/auth?x=1\\n')
                print('Waiting for callback on http://127.0.0.1:51234/callback (timeout 600s)...')
                raw = args.manual_callback_reader()
                if not raw or 'code=' not in raw:
                    raise SystemExit('Login failed: no code')
                print('Signed in to Google AI Ultra plan; credential ab12 added to the pool.')
                save(args.provider, 'g@example.com')
        def auth_logout_command(args):
            print(f'{args.provider}: logged out')
        def auth_status_command(args):
            print(f'{args.provider}: logged out')
        """),
}


def _fake_hermes() -> str:
    root = tempfile.mkdtemp(prefix="fake-hermes-")
    for rel, text in FAKE.items():
        path = Path(root, rel)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return root


def _wait(run, cond, secs=15.0):
    end = time.time() + secs
    while time.time() < end and not cond(run):
        time.sleep(0.05)
    return cond(run)


def _setup():
    agent, home = _fake_hermes(), tempfile.mkdtemp(prefix="fake-home-")
    subs.HERMES_AGENT = agent
    subs.profile_home = lambda _p: home
    return home


def test_codex_device_code():
    _setup()
    run = subs.SignIn(subs.CODEX)
    assert _wait(run, lambda r: r.code and r.url)
    assert run.url == "https://auth.openai.com/codex/device" and run.code == "ABCD-12345"
    assert _wait(run, lambda r: not r.open)
    assert run.state == "done", (run.state, run.error, run.lines)
    st = subs.read_status([subs.CODEX, subs.CLAUDE, subs.GEMINI])
    assert st[subs.CODEX]["signedIn"] and st[subs.CODEX]["plan"] and st[subs.CODEX]["label"] == "me@example.com"
    assert not st[subs.CLAUDE]["signedIn"]
    assert st[subs.GEMINI]["known"] and not st[subs.GEMINI]["signedIn"]


def test_claude_pasted_code_and_wrong_code():
    _setup()
    run = subs.SignIn(subs.CLAUDE)
    assert _wait(run, lambda r: r.ask == "code")
    assert run.url.startswith("https://claude.ai/oauth/authorize")
    assert run.answer("bad")
    assert _wait(run, lambda r: not r.open)
    assert run.state == "failed" and "wrong code" in run.error
    run = subs.SignIn(subs.CLAUDE)
    assert _wait(run, lambda r: r.ask == "code")
    assert run.answer("  good#xyz\n")
    assert _wait(run, lambda r: not r.open) and run.state == "done", (run.state, run.error)
    assert "good#xyz" not in " ".join(run.lines)  # the pasted code is never echoed back


def test_gemini_pasted_callback_and_cancel():
    _setup()
    run = subs.SignIn(subs.GEMINI)
    assert _wait(run, lambda r: r.ask == "callback")
    assert run.url.startswith("https://accounts.google.com/")  # the 127.0.0.1 callback is never offered as the link
    assert run.answer("http://127.0.0.1:51234/callback?code=4/abc&state=s")
    assert _wait(run, lambda r: not r.open) and run.state == "done", (run.state, run.error)
    run = subs.SignIn(subs.GEMINI)
    assert _wait(run, lambda r: r.ask == "callback")
    run.cancel()
    assert run.state == "cancelled" and not run.answer("late")


def test_rows_and_plan_providers():
    plans = subs.Plans()
    assert subs.CLAUDE_PLAN  # Owner, 20 Dec 2026: API key plus plan sign-in
    subs.CLAUDE_PLAN = False
    status = {subs.CODEX: {"known": True, "signedIn": True, "plan": True},
              subs.CLAUDE: {"known": True, "signedIn": True, "plan": True}}
    rows = plans.rows(status)
    assert [r["id"] for r in rows] == [subs.CODEX, subs.GEMINI]  # the switch hides Claude's plan row
    assert rows[0]["signedIn"] and not rows[1]["signedIn"]
    assert subs.CLAUDE in plans.plan_providers(status, claude_key=False)
    assert subs.CLAUDE not in plans.plan_providers(status, claude_key=True)
    caps.PLAN_PROVIDERS.update({subs.CLAUDE})
    assert not caps.pay_per_use("anthropic") and not caps.pay_per_use("google-ai-ultra") and caps.pay_per_use("gemini")
    caps.PLAN_PROVIDERS.clear()
    assert caps.pay_per_use("anthropic")
    subs.CLAUDE_PLAN = True
    assert [r["id"] for r in plans.rows({})] == [subs.CODEX, subs.GEMINI, subs.CLAUDE]


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
