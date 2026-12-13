# Handoff: close the bots' Chrome windows when a turn ends (13 Dec 2026)

Item 5 of the open-work list: "Chrome for Testing windows left open after browser tasks: find who opens them and
close them when done." Branch `claude/project-thread-12zmd3` from `macbook`, draft PR into `macbook`.

## Who opens them, and why they stayed

* Hermes' own browser launcher opens one Chrome per browser session ("launched Chromium pid ... for ..." in
  `agent.log`). On a Mac without Google Chrome in /Applications, `abilities._installed_chrome()` finds nothing, so
  Hermes uses its own Chrome build: that is the "Chrome for Testing" title, also after KHA-93 moved every bot to the
  saved profile `~/.groovebot/browser/shared`.
* Hermes closes a turn's browser at turn end **only in headless mode** (`cleanup_task_resources` in
  `agent/chat_completion_helpers.py` skips `cleanup_browser` when `browser.headed` is on). Headed browsers are left to
  the idle reaper: `browser.inactivity_timeout` 120 s plus its sweep, so 2 to 2.5 minutes after the last step.
* Ghost Bot's stealth mode sets `browser.headed: true` and parks the window off-screen with
  `--window-position=-32000,-32000` (`STEALTH_ARGS` in `app.py`). Windows keeps the window there. macOS moves it
  back on screen, so on the Mac every browsing turn left a visible window behind.

## The fix

New Hermes plugin `hub/hermes_plugins/ghost-browser` (no tools, two hooks), copied into every bot's Hermes home and
enabled at hub start, the same way as `ghost-threads` (`thread_plugin.install` now takes a plugin name):

* `post_tool_call` notes whether the turn used a `browser_*` tool, and whether it ran
  `botctl takeover | login | code | pay | fill-card` (the page then stays open for the owner's card).
* `on_session_end` (Hermes fires it at the end of every turn) calls Hermes' own `cleanup_browser(task_id)`: the same
  call Hermes makes for a headless browser. It closes only that turn's sessions. Another thread that is still
  browsing keeps its tabs, and the shared Chrome stops only when its last session lets go.
* It does nothing when: the turn handed a page to the owner; any take-over lease in `~/.groovebot/takeover` is live
  (the owner is driving a bot's browser or the PC); the turn used no browser tool; or on Windows, where the window
  stays off-screen (unchanged there). The idle reaper still closes those later, as before.
* No Hermes files are patched and no bot settings change. Sign-ins come back after a relaunch through
  `login_keeper.py` (saves every 5 s; a cookie set in the very last seconds before a close could be missed).

## Tested (in the cloud container only)

* `hub/tests/test_browser_close.py` (8 cases): closes only the finished turn's browser, keeps pages handed to the
  owner, waits while a take-over lease is live, nothing on Windows, a failing close never breaks the turn, the
  installer copies and enables the plugin per bot.
* Against current upstream Hermes source (Python 3.14 venv, real `browser.session` and launcher, Playwright's
  Chromium, headless because the container has no screen):
  * shared saved profile: two threads on one Chrome; thread A's turn end closed A's session and Chrome kept running
    for thread B; B's turn end stopped Chrome (0 processes left).
  * throwaway profiles: one Chrome per thread; each closed at its own turn end.
  * Hermes' real plugin manager loads the plugin and registers both hooks (`hermes plugins enable` works).
* `py_compile`, `test_guard.py` (73/73), `test_kha75.py` pass.

**Not tested:** on the MacBook with the real bots and a visible window, on the PC, or with the friend's exact
Hermes 1.0 build (tested against current upstream main; the plugin falls back to `tools.browser_tool` on older
Hermes and only logs a warning if neither exists).

## To ship

The hub copies the plugin at start; the **gateway must restart once** to load it (as with any changed plugin).
Then check on the Mac: ask a bot a question that needs a web page and watch the Chrome window close when the
answer arrives (`agent.log`: "ghost-browser: closed the browser of ... at turn end").

## Not in this change

* A Chrome the hub itself opens for sign-in (`abilities.open_browser`, Abilities > Open browser) is meant to stay
  open for the owner; Hermes attaches to it and never stops it.
* Hiding the window on the Mac while a turn runs (headless or minimised) and reusing one session with tabs instead
  of one per site (handoff speed fix 4) are separate items.
