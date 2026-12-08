# Handoff: bot tags only for explicit @name (KHA-TBD, 8 Dec 2026)

**Problem.** The plain word "Ghost" (for example in "Ghost Bot", the app's name) was drawn as the tagged bot Ghost, with its icon,
in bot replies. Cause: `linkBotNames` in `app/src/lib/mentions.ts` turned every capitalised bot name written as a whole word into a tag.
Your own messages showed no tags at all on the iPhone (`@Gandalf` stayed plain), and on the PC the match was loose (`@Ghost.` failed).

**Change (display and parsing only, no hub, bot prompt or setting touched).**
- `app/src/lib/mentions.ts`: `linkBotNames` is gone. New `linkBotTags` (markdown for replies) and `splitBotTags` (your own plain messages).
  A tag is `@` + a bot's exact name or profile id (any capitals; `@hermes` = the default bot). The `@` must start a word, the name must
  end there: `@Ghost.`, `@Ghost,` and `@Ghost's` are the bot; `@Ghostly`, `@Ghost-Bot`, `@ghost.com`, `a@ghost.com` are not.
  Never inside code, links, URLs or Windows paths. Plain "Ghost" / "Ghost Bot" always stays text.
- PC/web `Markdown.tsx`: replies use `linkBotTags`; `MentionText` (your bubbles) uses `splitBotTags` (so trailing punctuation works).
- iPhone `Markdown.tsx`: `tagBots` = `linkBotTags`; new `MineText` draws your own messages with tags (tag text in the bubble's own colour so it is readable on the bubble); `ChatItems.tsx` uses it.
- Canvas text (`TaggedText`, iPhone) follows the same rule, so a plain "Ghost" in a task line is no longer a chip either; `@ghost` is.
- The composer's own @ picker already writes `@Name `, which this matches exactly.

**Tests.** `app/tests/mentions.test.mjs` (5 cases). Run: `cd app && node --test tests/*.test.mjs` (91 pass), `npx tsc --noEmit -p .` in `app/` and `mobile/` (clean), `py_compile` of the hub.
Not tested: on the real iPhone or the Windows exe (cloud only); needs a PC web build/exe rebuild and the phone update tap.
