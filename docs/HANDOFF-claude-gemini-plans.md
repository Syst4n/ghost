# Handoff: Claude and Gemini next to ChatGPT (feat/claude-gemini-plans, 20 Dec 2026)

## What Owner asked
"Implement the ability to use Claude and Gemini next to the current ChatGPT subscription on all versions and for all
users, as I will set it up later on and will add it to settings and interface."

## What is built
- **Hub** `hub/groove_hub/subscriptions.py` (plan table, running sign-ins, status cache) and
  `hub/groove_hub/signin_worker.py` (child process on Hermes' Python, HERMES_HOME = main profile). The worker calls
  Hermes' own `auth_add_command` / `auth_logout_command` / status, turns its prints into `GROOVE_SIGNIN {"say"}` lines,
  its `input()` and Google's `manual_callback_reader` into `{"ask"}` + one stdin line. `webbrowser.open` is a no-op:
  the app opens the link (the PC app opens it in the PC's browser at once; web and iPhone have a button).
- **Routes:** `GET /api/subscriptions[?fresh=1]`, `POST /api/subscriptions/{signin,signout,answer,cancel}` with
  `{provider}` (+ `text` for answer). Answers go to the worker's stdin only; never logged.
- **Keys:** `KEY_PROVIDERS` in app.py now has `anthropic` (ANTHROPIC_API_KEY, checked on /v1/models) and `gemini`
  (GEMINI_API_KEY, checked on generativelanguage /v1beta/models). Same save path as OpenRouter.
- **Spend:** `caps.PLAN_PROVIDERS` and `usage.SUBSCRIPTION` get `google-ai-ultra` always and `anthropic` while it is on
  a Pro/Max sign-in without a key (Hermes names both "anthropic" and estimates list prices for both).
- **Apps:** shared `app/src/lib/plans.ts`; PC `components/Subscriptions.tsx` (in Pages.tsx `ModelSources`);
  iPhone `mobile/src/components/Subscriptions.tsx` (settings.tsx Models page). Usage pages render
  `usage.subscriptions` like the ChatGPT plan. Demo answers in `lib/demo.ts`.

## Claude plan sign-in
On (`CLAUDE_PLAN = True`). Anthropic's consumer terms (Feb 2026) forbid Pro/Max OAuth in third-party apps and may
restrict the account. Owner was asked on a decision card and chose "API key plus plan sign-in" (20 Dec 2026): both are
offered, and the row's help text says the risk. `CLAUDE_PLAN = False` hides the row again.

## What to check on the PC
1. Hermes version: Gemini needs the official `google` plugin (Hermes 0.23.6+). If the Gemini row says "Needs Hermes'
   Google plugin", run `hermes plugins install google` (or update Hermes).
2. ChatGPT row should already read "Signed in" (the existing Codex login).
3. Sign in to Gemini from the PC app: the browser opens, Google redirects to 127.0.0.1 and the row turns "Signed in".
4. Pick a Gemini model on a bot's Model page; send one `[test]` message.

## Not done
- Real sign-ins against Hermes (only the stand-in test). The top usage meter still shows only ChatGPT's plan.
