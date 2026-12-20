# What's new (20 Dec 2026): bot teams, router, Buyer and expert research

For Syst4n. This is the work on branch `kha-124-router` since `macbook` beta 6. For a fresh install, follow
[FRIEND-SETUP.md](FRIEND-SETUP.md) first, then this page. There are no keys or passwords here: you use your own.

## What changed

| Area | What it does | Issues |
|---|---|---|
| Router (Sauron + Laya) | One front door: each message goes to the bot whose job it is, in its own thread. Buying requests go to the Buyer. A bot that gets someone else's job hands it over (`hand_over`). | KHA-124, KHA-127, KHA-133 |
| Bot teams v2 | Bots are built from job cards in `bots/cards`, grouped by `bots/teams.yaml`. Topic picking learns from each card's examples. | KHA-130 |
| Dynamic Island | iPhone Live Activity redone: the bot talks in a speech bubble. | KHA-128 |
| Buyer bot | The only bot that can pay. See below. | KHA-133 |
| Expert research | Every bot researches like an expert and checks each claim against its source. See below. | KHA-134 |

Not in this branch yet: the new Ask box through the router (KHA-129), still being finished.

## Setup

1. Get the code and build the web app:

   ```bash
   cd ~/GhostBot && git fetch && git switch kha-124-router && git pull
   cd app && pnpm install --frozen-lockfile && pnpm build && cd ..
   ```

2. Install the hub and Laya (FRIEND-SETUP Steps 4 and 7), or restart the hub if you already run it. At start the
   hub installs its plugins (`ghost-threads`, `ghost-expert`, and `ghost-buyer` for the Buyer only).
3. Set up search and page reading (FRIEND-SETUP Steps 5 and 6). Expert research needs both Firecrawl and a
   search key (Tavily, with Exa as backup).
4. Build the team. **The cards in `bots/cards` describe khalil's life: edit them for yours first** (names,
   studies, food, training, `timezone` in `bots/teams.yaml`).

   ```bash
   PY=~/GhostHermes/hermes-agent/venv/bin/python
   $PY scripts/bots/build_bots.py           # checks the cards and shows the plan, changes nothing
   $PY scripts/bots/build_bots.py --apply   # creates or updates the bots
   ```

   Don't use `--remove-others` or `--reset-default` unless you mean it: they delete bots or memory.
5. In the app: Settings > Customize Bots > Routing, turn on **Pick bots by topic** once the bots have jobs.
6. New Mac and iPhone builds are needed for the new pay card and for the chat to follow a hand-over
   (`cd app && pnpm tauri build --bundles app`, `cd mobile && npm run iphone`). The web app already has both.

## The Buyer bot (KHA-133)

### What it does

- **Only payer.** Only the bot with profile `buyer` gets the fill and pay tools. Other bots hand purchases to it.
- **Bitwarden.** Shop logins, delivery details and the card live in Bitwarden. The hub types them into the page.
  The model never sees a value, only which fields were filled.
- **Own browser.** It uses its own Chrome profile, `~/.groovebot/browser/buyer`, not the shared one.
- **Asks the address every order.** There is no default. It lists your saved identities and asks which one to
  use for the address and which for the contact email and phone.
- **Limits.** 50 EUR per purchase and 150 EUR per month, changed in Settings > Buyer. Other currencies are
  converted with the European Central Bank rate. Over a limit, the hub refuses, even after your OK.
- **Pay card.** The hub (not the bot) reads the total and items from the checkout page, checks that the form holds
  the details you picked, and shows you a card with a picture of the page, shop, items, total, address, contact and
  card, with **Pay / Change / Deny**. Only after Pay does it type the card and press the shop's button.
- **Approvals** for the Buyer are once only: there is no "always allow".
- **Order history** is kept by the hub (`buyer-orders.json`) and shown in Settings > Buyer. Two weeks after a
  purchase the Buyer asks whether it was good.
- **Codes.** Bank and two-factor codes stay with you: the bot waits and asks.

### Set it up (Mac only, it uses the Keychain)

1. Make a **separate** Bitwarden account for the bot on the **EU server**, https://vault.bitwarden.eu (the code
   uses the EU server only). Put in it only what the bot may use.
2. In that vault add: a card item named **Ghost Bot card** (use a card with a low balance), one or more
   identity items (name, address, email, phone) with any names you like, and shop logins with their website
   address. If you make a folder called `Ghost Bot Buyer`, only items in that folder are used.
3. In your own Terminal, run the Keychain setup and paste the three values when asked (typing is hidden). The
   API key is under Settings > Security > Keys > View API key. It installs the `bw` tool if missing.

   ```bash
   bash scripts/mac/buyer-keychain-setup.sh
   ```

   It saves `ghostbot.buyer.bw.client_id`, `.client_secret` and `.master_password`. Remove them with `--remove`.
4. Create the Buyer from its card (step 4 above) and restart the hub.
5. Check Settings > Buyer, then try a small real order while watching.

**Known limit.** Any program running as your Mac user can read those Keychain items, and the API key opens the
whole bot vault. The guard stops bot commands that reach for them, but it is a rule, not a sandbox. That is why
the bot has its own account and a low-balance card.

## Expert research (KHA-134)

### When it runs

- "What's best", "should I", "recommend": expert research.
- Health, medicine, money, safety and anything to buy: always the full research.
- Plain facts and questions about your own notes, log or calendar stay quick.
- "go deep" or "quick" in your message wins. "Too shallow" or "too long" afterwards changes that topic for good.

### The method

1. **Scope.** It works out what an expert in this topic checks (criteria, trusted sources, red flags, depth) and
   saves it as an "expert pack" for next time. It asks you only when the answer would change the pick (budget,
   size, where to ship).
2. **Search and pick** the pages worth reading (independent tests, studies, owners' reports, shop pages).
3. **Read** 12 pages, up to 16, more for buying or "go deep". A fact counts only if its exact words are on a page
   it opened. Code checks this, not a model.
4. **Write** the pick, alternatives and trade-offs from those facts.
5. **Check.** A strong model re-opens the cited pages and fixes or removes every claim they don't support.
   Prices and stock are read live.

The strong model (`gpt-6.2-sol`) plans, reads, writes and checks. A cheaper reader scored 9 points lower on the
graded test (`bots/research-test.yaml`, `scripts/bots/research_test.py`), so it is off, and so is reusing old
research. The test was small, so treat differences under about 5 points as noise. One research uses about 132K
tokens, so it costs real ChatGPT usage. When your ChatGPT usage is used up, a cheap OpenRouter model
(`openai/gpt-6-luna`, needs an OpenRouter key) answers and says so. The Buyer never runs on it.

### Buying with research

Coach (gear, supplements) or Chef (food, kitchen) researches and picks first, then hands the pick and reasons to
the Buyer. Anything else the Buyer researches itself.

### Memory

Each bot learns your likes, rejections, purchases and ratings from its chats. You can read and edit the pages at
`~/GhostHermes/knowledge/bot-<name>.md`. Packs and past research are in `~/GhostHermes/expert`.
