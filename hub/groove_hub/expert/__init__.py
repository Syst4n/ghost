"""Expert research for every bot (KHA-134). Plan: "ghost bot/EXPERT-RESEARCH-2026-12-20.md".

  depth.py    how deep a message needs to go (quick, expert, or the bot's call)
  packs.py    per-topic expert packs and finished research, saved and reused
  web.py      search and full-page reading
  verify.py   what code can check without a model: quotes, numbers, edits
  engine.py   the method: scope, search, read, write, check
  worker.py   runs one research in a child process with Hermes' models and search
  learned.py  what each bot learned about the owner, and the shared core
  shown.py    puts the checked answer into the chat, letter for letter
  desk.py     the hub's side: runs it for a bot, writes the depth note, learns from quiet chats, asks how a buy was
"""
