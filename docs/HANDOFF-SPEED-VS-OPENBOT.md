# Why OpenBot feels faster than Ghost Bot, and what to fix

11 Dec 2026. Analysis only: no Ghost Bot code was changed. OpenBot 0.87.0 was read as a reference
(its logs, settings and how it starts Hermes). None of its code is copied or to be copied: its license
forbids commercial use.

## The short answer

Almost all of a Ghost Bot reply's wait is the model, not Ghost Bot's own plumbing.

* The hub's own work before a message goes out is a few milliseconds. Measured on this Mac:
  attach to Hermes 0.04 s, `profiles.list` 0.005 s, `session.list` 0.006 s, `mcp.servers.list` 0.002 s.
* Model time per turn, from `~/GhostHermes/logs/agent.log` (69 turns): median **16 s**, slowest tenth
  **90 s** or more. A turn makes 3 model calls in the middle case, up to 18.
* By model: **gpt-6.2-sol** turns take a median **35 s**; **gpt-6.1-terra** turns **13 s**. A one-call
  turn (a plain answer, no tools) takes about **5 s**.

So the three things that make Ghost Bot slow are: which model answers, how much text each call carries,
and how many tool rounds a turn takes. The hub hop and the app socket are not the problem.

## What OpenBot does differently

| | OpenBot | Ghost Bot |
|---|---|---|
| How it reaches Hermes | Starts `hermes acp` as its own child process and talks to it over stdin/stdout. No hub, no gateway in between. | App → hub WebSocket → Hermes gateway WebSocket → agent. Two hops, both measured as fast. |
| Default Hermes model | **gpt-6-luna** (the small, fast one) | Main bot **gpt-6.2-sol** (big, slow); Charles gpt-6-luna; others terra |
| Context setting | Sets `agent.coding_context: focus` in its Hermes config: a slimmer context per turn. | Full context, plus Ghost Bot's turn notes (memory recall, tool routing, payment notes and more). |
| Conversation length | A chat per task, so history stays short. | Bot Chat is one long running chat. The first call of a turn already carries a median **47,000 tokens** (as low as 22,000, as high as 82,000). |
| Prompt cache at turn start | n/a (not logged) | Only **17%** of the first call is cached (median). Later calls in the same turn are 98% cached. The first ~4,000 tokens are cached and the rest is processed fresh, every turn. |
| Idle | Stops the Hermes child after ~10 minutes idle; a cold start costs ~4 s to initialize. | Gateway stays up; no cold start. |
| Errors | Fails a turn fast (1.7 to 3 s) with a named cause (auth, provider error). | `prompt.submit` is never retried (on purpose, so a message isn't sent twice); a send waits up to 25 s for a bot's link to be ready. |

## Is OpenBot actually more reliable?

Not on this Mac. OpenBot's own trace log has 5 chat turns: **3 failed** (two sign-in errors on an
OpenRouter model, one provider error on Nous) and the 2 that finished took **71 s and 150 s**. Its
Hermes chats on this Mac (`~/.hermes`, source `acp`) have no saved messages. So the faster feeling most
likely comes from the small model and short chats, not from a better connection. Ghost Bot's gateway log
shows no disconnects in the last two days and the hub log has no link errors.

One lead for the Charles problem: a test attach to Charles's profile (`charles-oliveira`) from a separate
script got no answer within 25 s, while the same attach to the main bot answered in 0.04 s. The hub's
own link did not log an error, so this may be a quirk of attaching from outside the hub, but it is the
first thing to check when Charles stops answering again.

## Quality difference

* **gpt-6.2-sol** (Ghost Bot's main bot) is the stronger model for planning, code and multi-step web
  tasks. It is also the reason for most of the slow turns: a 35 s median, and 40 s or more per call once
  a turn carries 45,000+ tokens.
* **gpt-6-luna** (OpenBot's default) answers short questions, home commands and chit-chat as well as
  sol does for most people, in a fraction of the time. It is weaker on long tool chains and hard reasoning.
* Ghost Bot's extra turn notes (memory recall, Composio routing, payment steps, lyrics) are why its bots
  get those jobs right first time; they cost little time (the recall scan is ~4 ms) but add tokens.
* No side-by-side answers could be compared: OpenBot has no finished Hermes chats on this Mac. A fair
  test is the same 10 prompts to both apps on the same model.

## Ranked fixes for Ghost Bot

1. **Answer simple messages on a fast model.** Auto mode already exists (fast/deep per message). Make it
   the default for the main bot, with fast = gpt-6-luna (or terra) and deep = sol. Expected effect:
   everyday replies drop from ~35 s to ~5 to 13 s. Biggest win, smallest change.
2. **Keep Bot Chat short.** Start a fresh Hermes session after a quiet gap (for example 2 hours) or past
   a token size (for example 30,000), carrying a short summary and the memory pages. Today every message
   drags the whole chat along: median 47,000 tokens on the first call.
3. **Find what breaks the prompt cache.** Only the first ~4,000 tokens are reused at the start of a turn.
   Something early in the prompt changes between turns (a time stamp, the operating notes the hub
   rewrites, a reordered tool list, or memory written into the system prompt). Moving anything that
   changes to the end of the prompt should take turn-start cache from 17% toward 90%, which cuts both
   time and usage. Check by comparing two turns' system prompts in Hermes.
4. **Trim tools per bot.** The first call already carries ~22,000 tokens before any history. Give each
   specialist only its own toolsets, and try Hermes' `coding_context: focus` for bots that don't code.
5. **Fewer tool rounds.** Turns with many calls are the 90 s ones. Keep the hub's turn notes that name
   the exact tool (they already save rounds for lyrics and Composio), and add them for the next most
   common slow jobs.
6. **Don't let one bot's link hold up another's send.** Every send first asks the main bot's link for the
   roster (`roster_rows` in `chat_send`). If the main bot's link is down, a message to Charles waits up to
   25 s and fails. Use the cached roster for sends.
7. **Say why a send failed, fast.** When a bot's link isn't ready, tell the app within a couple of seconds
   (with the reason) instead of waiting 25 s, the way OpenBot names the cause of a failed turn.

## How the numbers were measured

* Hermes model calls: the `API call #N ... in= ... latency= ... cache=` lines in
  `~/GhostHermes/logs/agent.log`, grouped into turns where the call number restarts at 1.
* Hub pre-send calls: a read-only script attaching to the gateway the way the hub does
  (`hermes_cli.gateway_client.connect_gateway`) and timing each call three times.
* OpenBot: `~/Library/Application Support/OpenBot/logs/trace.ndjson` (turn durations and outcomes) and
  `logs/providers/providers.log` (how and when it starts Hermes).

## Part 2 (in progress, paused 11 Dec 2026 07:17): why the answers were lazy in khalil's side-by-side test

khalil asked both apps "check why my Kaunas to Copenhagen flight is delayed" (and a Gothenburg transit
follow-up). Ghost Bot's main bot (Dana White, default profile) answered first but wrong ("your
December 20 flight... nine days away"); OpenBot checked the live boards and cited them. It also left
Chrome for Testing windows open (one stuck on a Cloudflare check on kaunas-airport.lt).

Found so far in `~/GhostHermes/logs/agent.log` (11 Dec, 07:02 to 07:08 local):

1. **Bot Chat ran on gpt-6-luna with a long history** (history=94, then 104 messages; ~33,000 tokens on the
   first call, 11% cached). It read memory first and anchored on a saved "December 20" booking, then
   searched for that date instead of today's flight. Wrong date, not a weak model, caused the first answer.
2. **The web search tool is broken.** All three `web_search` calls failed:
   `web_search backend 'openai-native' failed (... cannot run as a client-side search and requires the
   Codex Responses transport)`. The bot then fell back to `execute_code` with a keyless search
   (firecrawl unavailable, failed over to keenable). So it never got real search results, which is the
   main reason the answers were thin. Fix: set a working search backend in the Hermes config (or the
   Codex server-side web search), and test it with one query.
3. **Browser:** `browser.launcher: launched Chromium pid 53247 for local-2a0ff4...` per session, with
   `--disable-blink-features=AutomationControlled` (shown as a warning bar). Nothing in the log closes the
   session when the turn ends, so windows stay open. Cloudflare blocks it on airport sites. To check next:
   the browser idle-close setting in Hermes, and whether a session's browser is closed at turn end.
4. **Turn budget:** each lazy turn stopped after 5 model calls and gave up. OpenBot kept going (several
   minutes) and checked live arrival boards. The Ghost Bot thread run on gpt-6.2-sol (history 0) was
   stopped once at 07:08:16 ("explicit stop requested"), then gave a good answer in 18 steps, 3 m 57 s.
   So the fresh chat on sol matched OpenBot's quality; Bot Chat on luna with a long history did not.

### Web search: broken since Hermes 1.0

Every `web_search` call in the logs has failed: **13 of 13** (10 Dec and 11 Dec), all with the
`openai-native` error. Nothing in the config picks that backend; Hermes autodetects it because the
bots run on the `openai-codex` provider. `openai-native` only works as OpenAI's server-side search
inside a Codex Responses call, not as Hermes' own client-side tool, so the tool always fails and
the bot falls back to `execute_code` with a keyless search (firecrawl unavailable, so keenable).
Every web question since the switch has been answered from thin, keyless results.

### Browser windows

* The bots run a **visible** Chrome for Testing window, not a hidden one, with a throwaway profile
  for each session (no `user_data_dir`). A fresh profile with no cookies is exactly what Cloudflare
  challenges, hence the "Performing security verification" page on kaunas-airport.lt.
* The thread run opened **five separate browsers** in two minutes, one per named session
  (`cphfr`, `cphbus`, `cphtrain`, `cphsas`, `kundefr`): one window per site it checked.
* They are not left open forever. Hermes closes a browser after `browser.inactivity_timeout: 120`
  plus its sweep, so 2 to 2.5 minutes after last use (closed at 07:08:33 and 07:12:15 to 07:14:55).
  None were still running when checked at 08:40. Nothing closes them when the turn ends, though, so
  they sit on screen for two minutes after the answer, and longer if the bot is still working.
* After each close, Hermes' CDP supervisor tries 5 times to reconnect to the dead browser
  (warnings only, harmless, but noise).

### Ranked quality fixes

1. **Fix web search (biggest quality win).** Pin a working backend: `web.search_backend` in the
   Hermes config of every profile (for example `nous`, which gives Perplexity search with the Nous
   sign-in, or a Firecrawl/Brave/Tavily key, or `ddgs`). Then run one test search and check
   `agent.log` for `Web search via <backend>` with no failure. Add a hub health check that flags
   failed searches so this can't go unnoticed again.
2. **Use today's date over saved bookings.** Add a hub turn note for time-sensitive questions
   ("delayed", "today", "now", "status"): today's date, and "check live sources for today before
   using saved bookings from memory". The bot used a saved December 20 booking instead.
3. **Don't let web or research questions stop early.** The Bot Chat turns stopped after 5 model calls
   and handed back "check the airline's app". For questions that need live data, route to the deep
   tier (sol) and add a note: check at least two live sources (airport board, airline) and cite them.
   The sol thread run did this and matched OpenBot.
4. **Run the browser hidden, one window, one profile.** Turn on headless where the bot doesn't need
   you to watch, reuse one browser session per turn with tabs instead of a new browser per site, and
   set a persistent `browser.user_data_dir` so cookies survive and Cloudflare challenges less often.
5. **Close the browser when the turn ends.** Have the hub close the session's browser on turn end
   (or lower `inactivity_timeout` to about 30 s) so windows don't linger.
6. **Keep Bot Chat short** (same as speed fix 2): the lazy answers came from a chat 94 to 104 messages
   long; the fresh thread had none of that baggage.

### Feature logged

The live "what it's doing" line and Working section in the Threads list, like OpenBot's: **KHA-91**
(backlog, not built).

## Part 3: how OpenBot does web search and the browser (checked 11 Dec 2026, reference only)

OpenBot runs the Hermes install in `~/.hermes` (`hermes acp`), signed in to **Nous** and using
**gpt-6-luna**: the same model Ghost Bot's Bot Chat used in the test.

**Web search.** `~/.hermes/config.yaml` pins `web.search_backend: google-grounded` and
`extract_backend: google-grounded`. No search API key is set anywhere; in practice every search went
through **keyless Tavily** (free, no sign-up). In the test it made **52 searches**; 17 hit Tavily's
hourly keyless limit and failed over to another keyless engine (exa unavailable, then parallel). It
also read pages with `web_extract`. So OpenBot's search works because a backend is pinned that runs
on this Mac, not because of a paid key.

**Effort.** The OpenBot run that gave the good answer took **388 s, 44 model calls and 80 tool calls**.
Ghost Bot's lazy Bot Chat answers took 5 model calls each. Same model: the difference is working
search plus not stopping early.

**Browser.** OpenBot's Hermes used **no** separate browser in the test (no Chromium launches in its log).
OpenBot has its own browser built into the app window: tabs belong to a thread and are kept between
runs (`openbot-browser-state-v1.json`), with one saved profile in the app's data folder. Nothing pops
up as a separate Chrome window.

### What this means for Ghost Bot

1. Pin a search backend that works here: `web.search_backend: tavily` (works keyless; a free Tavily
   key removes the hourly limit), with another keyless engine as the fallback. This replaces the
   autodetected `openai-native`, which fails on every call.
2. Prefer search + page reading over opening a browser for research questions; keep the browser for
   sites that need clicking or a sign-in.
3. When the browser is needed: one saved profile, tabs instead of new windows, ideally shown inside the
   Ghost Bot app (KHA-91 would show what it's doing).

## Part 4: khalil's follow-up questions (11 Dec 2026)

* **Local Firecrawl:** none found on this Mac (no Firecrawl process, no Docker, no `firecrawl` CLI, no
  Firecrawl MCP server). Hermes' Firecrawl backend needs either a Firecrawl key or a self-hosted server
  address; the keyless Firecrawl route reported "unavailable" in the test. Tavily keyless worked.
* **Where OpenBot's search setting lives:** not in OpenBot. OpenBot only writes one small overlay for
  all its Hermes agents (`agent.coding_context: focus`). The `web.search_backend: google-grounded` line
  is in the shared `~/.hermes/config.yaml`, so it applies to every agent of that Hermes install.
* **Search first, browser only when needed:** that is what OpenBot did in this test (52 searches,
  3 page reads, 0 browser launches). Its code doesn't show an explicit rule for it; it follows from
  search working, so the model never needed the browser.
* **In-app browser:** OpenBot is an Electron app, so its browser is Chromium in its own window and can
  be driven through Chrome's debugging protocol. Ghost Bot is Tauri, whose Mac webview is Safari's
  WebKit, which Hermes' browser tools can't drive. Realistic path: keep Hermes' Chromium but run it
  hidden, and show a live view of its page in a Ghost Bot panel (screencast frames over the hub),
  per thread, with one saved profile. Medium job (several days). A fully embedded, clickable browser
  in the Tauri window is a large job.
* **Per bot or system-wide:** in Ghost Bot each bot is its own Hermes profile with its own
  `config.yaml`, so the setting has to be written to each one. Best done once in the hub: write the
  web search setting to every profile at start-up and to each new bot when it is made (the hub
  already writes per-bot Hermes settings this way), so it stays system-wide.

## Part 5: plan for a browser inside the app and on the phone (not built)

Ghost Bot already has most of it: **browser take-over** (`hub/groove_hub/takeover.py`, the app's
take-over view and `mobile/src/app/takeover.tsx`) streams a bot's own Chrome live over the hub
(`Page.startScreencast`) to the Mac app and the iPhone, and sends taps and typing back. Today it opens
only when the bot needs Owner (a password, a code, a robot check).

Plan:
1. **Watch mode.** A read-only live view of the bot's browser that opens inside the thread while the bot
   browses (a "Watch" button on the thread's Working line, KHA-91), with a Take over button that switches
   to today's take-over. No lease while only watching, so the bot isn't paused.
2. **Phone view.** The same stream on the iPhone, sized to the phone. Optionally let the bot's Chrome
   use a phone-sized window while the phone is watching, so the page renders as a mobile site.
3. **No windows on the Mac screen.** The stealth setting places Chrome at -32000,-32000, but macOS keeps
   windows on a screen, so it still appeared (khalil's screenshots). Options: put the window behind the
   app on a hidden space, or run headless for sites that allow it, and watch through the stream instead.
4. **Tabs, not windows.** One browser per bot with a tab per task, and the existing saved Ghost Bot
   profile (`abilities.browser_dir`), so sign-ins carry over and Cloudflare challenges less.

Size: steps 1 and 2 build on take-over, about 2 to 3 days with tests on Mac and iPhone. Steps 3 and 4
need a closer look at how Hermes opens browsers, about 1 to 2 days more.

## Part 6: saved browser for every bot, and search backups (11 Dec 2026)

* **Browser (KHA-93):** every bot now defaults to the saved Ghost Bot Chrome profile
  (`~/.groovebot/browser/shared`, real Google Chrome), shared by all bots so a sign-in carries over.
  The main bot was on a throwaway profile; it was moved live. The hub moves any other bot still on a
  throwaway profile once at start-up, and new bots start on the saved profile. Owner's own Chrome
  profile stays an opt-in per bot (riskier: a bad page could steer a bot while it's signed in).
* **Watch view:** delayed by khalil; written down in KHA-91 with the plan in Part 5.
* **Search backups:** the Tavily key is saved in each bot's `.env` (never in git). When Tavily fails or
  runs out, Hermes retries that call through its free ring: Exa, Parallel, Firecrawl, Keenable, in
  rotation. Adding a free **Exa** key (`EXA_API_KEY`; free monthly credits, no card) makes the first
  backup a keyed Exa search instead of the anonymous one, which is the best quality step. Brave no
  longer has a free plan (it needs a card for its monthly credit), so it isn't worth adding. Hermes
  can't chain several keyed engines in a custom order beyond this ring.

## Page reading through the local Firecrawl (KHA-94, 11 Dec 2026, done)

* **Service:** `firecrawl-local` 0.1.1 (the copy Connor installed on 8 Dec) now runs as the launch agent
  `bot.groove.firecrawl`: `serve` on `127.0.0.1:3002`, Chrome for JavaScript pages, private and home-network
  addresses refused. Binary and log in `~/Library/Application Support/GrooveBot/firecrawl/` and `firecrawl.log`.
  Install or reinstall with `scripts/mac/install-firecrawl-agent.sh` (`--remove` to take it off).
* **Hub:** `abilities.ensure_web_search` (hub start and every new bot) sets `web.extract_backend: firecrawl`,
  `web.extract_char_limit: 8000` and `FIRECRAWL_API_URL=http://127.0.0.1:3002` in the bot's `.env`, then
  `reload.env`. Search stays Tavily. The old hub default reader (`tavily`) is moved; any other reader Owner
  picked is kept. A bot can still ask for more of a long page with `char_limit` (the full page is saved to disk).
* **Gotcha:** the bots run in Hermes' own dependency environment (`~/GhostHermes/installs/.../venv`), not
  `hermes-agent/venv` (the hub's). Firecrawl's and Exa's Python add-ons were missing there, so reads silently
  fell back to the free cloud ring. Fixed with `HERMES_HOME=~/GhostHermes ~/GhostHermes/bin/hermes pm install
  --extra firecrawl --extra exa`, then stopping the gateway so the hub started a fresh one. Check `agent.log`
  for `Web extract via firecrawl` with no `failed all ... URL(s)` warning after it.
* **Tested** on all three bots with real questions: Tavily search, local Firecrawl reads in 0.9 to 1.8 s, no
  fallback. Exa search with the saved key works on all three profiles (tool test); it is used as the first
  backup when Tavily fails (Hermes' rescue ring), so it doesn't show in a normal turn.
* **Size:** one Wikipedia page was 23,900 characters from Tavily's reader (about 6,000 tokens, which Hermes cut
  to 15,000 characters, about 3,700 tokens) and is now capped at 8,000 characters (about 2,000 tokens): roughly
  45% fewer tokens per page read. Tavily's cloud reader was faster on that page (0.3 s against 1.5 to 2 s), but
  the local one is free and handles JavaScript pages with Chrome.
* If firecrawl-local is down, page reads fail (no automatic fallback while `FIRECRAWL_API_URL` is set);
  `launchctl kickstart -k gui/$(id -u)/bot.groove.firecrawl` restarts it.

## Rematch after KHA-92/94 (11 Dec 2026, 12:19 local)

Same three questions, same model (gpt-6-luna) on both. Ghost Bot: Charles, in his long-running Bot Chat
(103 messages of history). OpenBot: its own Hermes install (`~/.hermes`, the engine the app runs; Google
grounded search, fresh chat per question), run with `hermes chat -Q` because the app window was on a
full-screen Space that couldn't be driven. OpenBot's times include ~3 s of CLI start-up.

| Question | Ghost Bot | OpenBot |
|---|---|---|
| Lithuania's euro date (simple) | 9 s, 2 calls, 2 searches. Correct (1 Jan 2015, litas, ECB link). | 11 s, 2 calls, 1 search. Same answer and link. |
| Delayed CPH departures now | 21 s, 3 calls, 2 searches + 1 read. Couldn't confirm; linked cph.dk. | 19 s, 5 calls, 2 searches + browser. Couldn't confirm; linked cph.dk. |
| Tivoli hours today | 29 s, 6 calls, 3 searches + 1 read. Couldn't find the hours. | 19 s, 5 calls, 1 search + browser. **11:00 to 23:00, correct** (checked on tivoli.dk). |

Tokens sent: Ghost Bot 65,000 to 77,000 per call (the whole Bot Chat), 775,000 in all; OpenBot 8,000 to
11,500 per call, 123,000 in all. Ghost Bot's are 94 to 99% cached, so the fresh (full-price) part was
~66,000 against OpenBot's ~53,000, except where the cache broke (one call 32% cached, 45,000 fresh). After
the three answers Charles also ran a ~80,000-token background review turn.

Why Ghost Bot lost Tivoli: the hours load with JavaScript. firecrawl-local's `auto` mode fetched the page
without Chrome (0.9 s) and got no hours; with Chrome (`FIRECRAWL_LOCAL_BROWSER=always`, 5.3 s) the hours are
there. OpenBot opened the page in its browser. Charles had a browser too, but the v69 notes say "browser only
for clicking, sign-ins and forms", so he stopped. cph.dk refuses every automated reader ("Access Denied"),
so neither app could answer the flight question from the official board.

Fixes, in order: (1) notes: when a page read comes back without the needed fact (hours, prices, times), open
it in the browser before giving up; (2) keep Bot Chat short (fix 2 above): it is 6 to 7 times the tokens
per call and the source of cache breaks; (3) for live flight status, point the bot at a flight-data source
that allows readers (FlightAware or the airline) instead of cph.dk.

## Closing the gap (KHA-95, 11 Dec 2026)

1. **Browser when a read misses the fact:** operating notes v70. After a web_extract without the hours,
   times, prices or table the question needs, the bot opens that page in the browser before giving up.
   Retest on Charles got Tivoli right (from search results that time, so the browser step itself is untested).
2. **Shorter Bot Chat, same chat in the app** (khalil picked trimming over an automatic fresh chat):
   `abilities.cap_context` now sets `compression.proactive_prune_tokens: 32000`,
   `proactive_prune_min_result_chars: 1500` and `protect_last_n: 8` on every bot (old hub values and Hermes'
   defaults are moved, hand-set values kept). Hermes' deterministic prune shortens old tool results (the full
   originals go to `cache/pruned/`), no LLM call, no new session. **Gotcha:** each Bot Chat stores
   `_proactive_prune_rearm_tokens` in its `sessions.model_config` (state.db); the old 64K rule had left it at
   110,000 to 114,000, so the new trigger wouldn't fire. Reset once to 0 with the gateway stopped (Charles and
   Connor; the main bot's was already 0). Result on Charles: 96,000 tokens per step before, 47,000 after,
   98% cached again from the next step. The turn where it first trims pays one uncached call (39 s here).
   Charles's Bot Chat was 225,000 characters of tool output against 24,000 of real conversation.

## Head-to-head, 11 Dec 2026 14:15 (after KHA-92 to KHA-95)

Read-only test, no code or settings changed, hub not restarted. Same model on both: gpt-6-luna (openai-codex).
Ghost Bot: Charles, his Bot Chat (170 messages of history), sent through the hub's `/api/chat/send` with
`tier: fast` exactly as the app does, timed from send to `message.complete`. OpenBot: its Hermes engine
(`~/.hermes`, `hermes chat -Q`, a fresh chat per question); times include ~3 s of CLI start-up. The OpenBot app
window itself was not driven. Questions asked one after the other, Ghost Bot first.

| Question | Ghost Bot | OpenBot | Right answer |
|---|---|---|---|
| Copenhagen weather tomorrow | 19.9 s. 0.5/−2 °C, 10 %, and 1/−5 °C, 0 %: two sites, says they differ | 10.6 s. 0.6/−1.3 °C, 15 %, one site | Neither used DMI/yr; tie |
| ECB DKK and USD rates today | 30.1 s. 7.4739 (8 Dec), 1.0880 (9 Dec): dated correctly, 2 days old | 27.0 s. Same numbers, DKK labelled with the wrong date | 10 Dec: 7.4740 and 1.0855 (11 Dec not out yet). Ghost Bot slightly better |
| 2026 F1 champion, 2nd, 3rd, last race | 14.4 s. Antonelli, Verstappen, Russell; Verstappen won Abu Dhabi; F1 + BBC | 19.9 s. Same, F1 + Crash.net | Same answer from both |
| Tivoli hours today | 19.1 s. 11:00 to 23:00, tivoli.dk (opened the page in the browser) | 15.4 s. 11:00 to 23:00, tivoli.dk (from search) | 11:00 to 23:00. Both right; last time Ghost Bot missed it |
| Louisiana and National Museum hours | 16.4 s. 11 to 22 and 10 to 17, official links | 12.4 s. Same | Louisiana Friday 11 to 22 checked on louisiana.dk |
| **Total** | **100 s, 5/5 answered, 0 errors** | **85 s, 5/5 answered, 0 errors** | |

* **Tokens:** Ghost Bot 16 model calls, 1,085,000 tokens sent (42,000 per call at the start, 93,000 at the end),
  54,000 of them uncached. OpenBot 13 calls, 154,000 sent (10,000 to 12,000 per call), 25,000 uncached. So 7x the
  tokens and 2x the full-price part. Ghost Bot also ran two Hermes background reviews on the full chat (a memory
  note and a skill edit): 7 calls, 513,000 tokens sent, 9,000 uncached. Logged as **KHA-96** (the trim re-arms at
  ~83,000, so the chat saw-tooths between ~45k and ~90k).
* **Browser windows:** none left on either side. Ghost Bot opened its saved-profile Chrome once (Tivoli,
  `browser_exec`, 6 s) and it was gone by the next check; OpenBot opened none. KHA-95's "browser when the read
  misses the fact" step worked.
* **Search:** every Ghost Bot search went through Tavily and every page read through the local Firecrawl, with no
  failures or fall-backs.
* **Shared gap:** both used stale search snippets for the ECB rates instead of reading the feed: **KHA-97**.

**Verdict:** as reliable and as correct (slightly better on sourcing), about 15 % slower in total (median answer
19 s against 15 s), and still 7x the tokens per call because of the long Bot Chat. Fixing KHA-96 is what closes
the speed and usage gap; the model and search are now the same.

Scripts used (scratch, not kept): a hub sender (`/api/ws` session.resume + `/api/chat/send`), an OpenBot runner
(`hermes chat -Q --query-file`), a token counter over the `API call #` lines in each `agent.log`.

## Fresh context after a quiet gap, trim from 16K (KHA-96, 11 Dec 2026)

Built (commit "perf: fresh working context for a quiet Bot Chat"):

* **Quiet-gap refresh** (`hub/groove_hub/context_refresh.py`): when a bot's Bot Chat has had no finished turn for
  15 minutes and its history is over ~12,000 tokens, the hub runs Hermes' own `/compress --keep 1` on it in the
  background (`session.mutate` operation `compress`). Hermes summarizes the older turns and keeps the last exchange
  word for word, in place: same session id and "Bot Chat" title, and the app still shows every old message (checked:
  Charles's chat shows 407 rows after two refreshes, first row still the 7 Dec vacuum question). Memory pages and
  MEMORY.md are untouched; older turns stay searchable and trimmed tool output stays in `cache/pruned/`. A message
  sent while a refresh runs waits for it (`REFRESHER.wait_ready` in `chat_send`, at most 120 s). Refreshes are
  logged in `hub.log` as `context refresh: {...}`. Charles's took 37 s and 51 s, in the background.
* **Gotcha found on the first run:** the compaction runs outside the bot's live agent, so Hermes kept the old trim
  runway in the session (`_proactive_prune_rearm_tokens: 91001`) and no trim happened until the fresh chat was 101K
  again (run 1 below). The hub now removes `_proactive_prune_rearm_tokens` and `_proactive_prune_cold_credit` after
  each refresh through Hermes' storage interface (`persistence_assembly.open_persistence(...).sessions.patch_model_config`).
  `hermes_state.SessionDB` no longer offers that method.
* **Trim sooner:** `compression.proactive_prune_tokens` 32,000 → 16,000 on every bot (32,000 is moved as an old hub
  value). Hermes re-trims after max(16K, what the last trim freed) of new output; in run 2 it trimmed every ~10K-12K.

### Benchmark (same 5 questions, gpt-6-luna on both, Charles via `/api/chat/send` tier fast; OpenBot `hermes chat -Q`)

| | Time for 5 answers | Model calls | Tokens sent | Per call (mean, range) | Uncached |
|---|---|---|---|---|---|
| Before (14:15, KHA-95 only) | 100 s | 16 | 1,085,000 | 68K (42K to 93K) | 54,000 |
| Run 1 (refresh, runway not cleared) | 119 s | 18 | 1,393,000 | 77K (51K to 101K) | 268,000 |
| **Run 2 (refresh + runway cleared)** | **89 s** | **13** | **745,000** | **57K (45K to 67K)** | 159,000 |
| OpenBot (14:40) | 73 s | 16 | 180,000 | 11K (8K to 20K) | 76,000 |

All five answers right in run 2 (ECB dated correctly, F1 two sources, Louisiana/National Museum official pages).
Tivoli: Ghost Bot said 11:00 to 23:00, OpenBot 11:00 to 22:00 this time (earlier today both said 23:00); not
re-checked. The uncached part is higher than before because each trim and each refresh breaks the prompt cache once
(the next call is ~21K cached); the cached part is what dropped. Ghost Bot is now ~20 % slower in total (median
answer 16 s against 13 s) and sends ~4x OpenBot's tokens, down from 7x.

### Recall test (passed)

Seeded at 14:39 (Rundetaarn hours and prices: 60 DKK adults, children 11 and under accompanied, viewing platform
closed 8 to 12 December). After a refresh plus 5 research questions: asked "what about the viewing platform, and up
to what age must children be accompanied" without searching: right on both (7.5 s). After a second refresh and 5 more
questions: "what adult price, from which page": 60 DKK, rundetaarn.dk/en/visit-us (2 s).

### What is left between Ghost Bot and OpenBot

1. **The fixed part of every call is ~24K tokens** (system prompt, Ghost Bot's notes and tool list): an empty fresh
   chat on Charles starts at 24K-26K, OpenBot at 8K. Trimming tools per bot (fix 4 above) is now the biggest lever.
2. **Hermes' summary is large:** ~48,700 characters (~12K tokens) for Charles's chat, because Hermes' "lean" summary
   keeps every user message word for word plus digests. A shorter summary would need a Hermes setting or a hub-written
   summary.
3. 15 minutes is a guess; a shorter gap refreshes more often (each refresh is one background summary call on luna).

## Lazy or wrong answers: thinking off and no date (KHA-106, 13 Dec 2026)

Branch `fix/kha-106-answer-quality` (draft PR into `macbook`). Not merged, not on any computer, hub not restarted.
Found by reading the hub and Hermes code, not from new logs (no access to `agent.log` from the cloud).

1. **Live-web questions ran with thinking off.** `router.simple_command` counts "weather", "status", "is the" and
   "is it" as home commands, and `chat_send` then sets thinking to off even for a bot set to low or medium. So
   "Copenhagen weather tomorrow" (benchmark question 1) and "is the museum open today?" ran at reasoning off; the rest
   ran at the bot's level (Charles: low). OpenBot runs the same gpt-6-luna at medium. Fix: `router.lookup()`
   (weather, open today, delayed, flights, prices, rates, scores, news, "check why/if..."; never home, music or
   timers). Lookups are never simple, `thinking_for` gives them medium in auto, and `app.lookup_floor` raises an
   unset, off or low level to medium for that message. A level picked in the composer for the message still wins;
   the next ordinary message goes back to the bot's own level (`_apply_thinking` resets).
2. **No reliable date.** Hermes keeps a Bot Chat's system prompt between rebuilds, and current upstream Hermes marks
   Bot Chat prompts "timeless" (no date line at all, `agent/system_prompt.py` `_bot_mode_parts`; not checked against
   the Mac's Hermes build). The memory note said "quote them exactly" with saved dated lines. Fix: `app.now_note()`
   adds `[Groove now: Sunday 13 December 2026, 12:30 (+04), this computer's clock...]` to every message (after the
   cached prefix, so no cache cost; the apps and search hide it like the other one-line notes). The memory note now
   says a dated line is about its own date.

Not changed: SOULs, notes version (still 70), models, configs. Tests: `hub/tests/test_answer_quality_kha106.py`; the
whole `hub/tests` suite passes in the cloud against upstream Hermes source (225 passed), not the Mac's Hermes.

**To check on the Mac after merge and a hub restart:** the message info shows thinking medium for a lookup; rerun the
5-question benchmark and "why is my flight delayed today" on Charles, compare model calls per turn with OpenBot.

**Next lever (needs khalil's OK, it changes the bots' prompts):** KHA-98, moving ~5K tokens of notes out of SOUL.md.
## Notes on demand (KHA-98, 13 Dec 2026)

Branch `perf/kha-98-notes-on-demand` (draft PR into `macbook`, khalil: "do it but don't merge it"). Not merged, not on
any computer, hub not restarted. Notes version 70 → 71.

* **What moved:** the job-specific parts of the operating notes now live in guide files the hub writes beside each
  bot's SOUL.md, in `<profile>/guides/`: `cards.md` (map, route, music, product, shortcut, pages, lyrics), `workflows.md`,
  `canvas.md`, `browser-and-vault.md` (sign-in steps, stealth browser, take-over/PC control/snapshot, the whole vault
  and payment section with the bot's saved items) and `team-setup.md` (botctl create/set-job...). The text is the
  same as v70, moved word for word.
* **What stayed in SOUL:** everything else (how to reply, layout, drafts, files, teammates, safety, knowledge pages,
  owner facts and rules), plus a short pointer per guide that names what it covers and says to read it first.
* **Turn pointer:** `guide_notes()` adds one hidden `[Groove guide: read before you start if you haven't in this chat
  (...)]` line when a message looks like it needs a guide (a place, a product, a page, a sign-in, a payment, a
  workflow, a new bot). The bot then reads the file with read_file: one extra tool call the first time in a chat.
* **Size:** operating notes 39,064 → 23,854 characters, about 3,800 fewer tokens on every model call of every bot
  (~9,800 → ~6,000). Not the full 5-6K estimate: knowledge pages, teammates and "how to reply" were left in SOUL
  because they apply to most turns.
* **Not done (needs a decision):** KHA-98 cuts 2 and 3, fewer tools for helper bots (terminal, patch, write_file,
  skill_manage). Those change each bot's Hermes toolsets, and it is still open whether Charles or Connor should code.
* **Risk to watch:** a bot writing a card or a sign-in step without reading the guide first (wrong block format, or
  clicking a sign-in form itself). Check after a hub restart: send "find me Sony headphones under 1,000 AED" and a
  sign-in request to Charles and confirm a read_file of the guide in `agent.log`, then rerun the 5-question benchmark
  and compare first-call tokens on an empty chat with the ~25K before.

Tests: `hub/tests/test_notes_on_demand_kha98.py`, `test_canvas_notes_kha40.py` updated (the canvas text is checked in
its guide now). Whole `hub/tests` passes in the cloud against upstream Hermes source (224 passed), guard 73/73.
