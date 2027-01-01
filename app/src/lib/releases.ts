/**
 * Ghost Bot's version history, shown in Settings on the PC and the iPhone (same list on both).
 * Add a row at the top with every new version, in short plain words.
 */

export const APP_VERSION = '0.4.4'
/** First stable (non-beta) release. */
export const BETA = false

export interface Release { version: string; date: string; notes: string[] }

export const RELEASES: Release[] = [
  {
    version: '0.4.4', date: '1 Jan 2027', notes: [
      'Approvals: one yes can cover a whole job on a site, in this chat or always. Paying always asks again.',
      'Settings > Permissions shows what each bot may do without asking, and lets you take a yes back.',
      'A changed job, skill or permission counts from your next message. When a restart is needed, a button waits until no bot is replying.',
      'New model panel: thinking as a slider, your own pick for the backup model, and faster answers.',
      'iPhone: the model button offers one model, or Fast and Deep with a slider each. Lightning switches the fast one, the brain the deep one.',
      'Usage: one bar for each window of the ChatGPT plan, in your bots\' colors. Black is what you used outside Ghost Bot.',
      'Twelve new faces for your bots, photos round everywhere, and a picture viewer with zoom and download. iPhone photos (HEIC) show on every device.',
      'Skills in groups with a switch each, and connectors you can switch off for single bots.',
      'About you, your instructions and what bots know are short lines you can edit, grouped and searchable.',
      'Windows: the app no longer freezes, chats open faster, and the resize cursor no longer sticks.',
      'iPhone: chats open at the newest message, follow a long answer smoothly and no longer jump.',
      'Files keep their full name. Copy on a file copies the file itself.',
      'A suggestion for your next message after an answer, and thread groups that fold.',
      'A routine\'s error goes away after the next good run, or with the X.',
      'Updates no longer stop at a file that lies in the folder with the same name as a new one.',
    ],
  },
  {
    version: '0.4.1', date: '28 Dec 2026', notes: [
      'What a bot finds comes with its photo: products, game items and other things with a price and a link.',
      'The photo comes from the shop\'s own page, else from an image search for exactly that item. A shop\'s logo no longer counts.',
      'Approve and Deny work again from the floating card and from notifications.',
      'Logins: a login you type on a sign-in card is saved in the Vault, and a wrong saved password brings up a card to replace it.',
      'Browser: only the bot using the browser shows it, and you can switch, open and close its tabs.',
      'Controlling the PC from the phone says so when the PC is locked.',
      'Smaller fixes: the message box stays on one line, bot names look the same everywhere, pages get their right title, addresses without a postcode can be saved.',
    ],
  },
  {
    version: '0.4.0', date: '25 Dec 2026', notes: [
      'Bots and routines show right away, also when a bot is busy or the computer has just started.',
      'New Routines page: see what your bots do on a schedule and what failed, run one now, change it, move it to another bot or delete it.',
      'Your message goes to the bot whose job it is. A bot that gets another bot\'s job hands it over.',
      'Buyer: the only bot that can pay, with limits you set, and only after your OK.',
      'Bots research more carefully and check what they say against their sources.',
      'Make your own groups in the bot list, and make a new bot by describing it.',
      'iPhone: smoother and faster, with softer movement, chats that open filled and no more missed taps after Back.',
      'Bots no longer get stuck on a sign-in card you can\'t see.',
    ],
  },
  {
    version: '0.3.8-beta.13', date: '22 Dec 2026', notes: [
      'iPhone: the scroll bar runs all the way down the chat, messages line up with the message box, and wide tables have a small scroll bar.',
      'iPhone: a smaller name card closer to the bot, and the thinking bubbles stay on the screen.',
      'Dynamic Island: goes away when the bot is done, shows the bot\'s picture, and says what it is doing in plain words.',
      'Settings: About you and Your profile are one page. iPhone: Connectors and Plugins opens inside Settings.',
      'The mic stays beside Send while you type, so you can speak the rest of a message.',
    ],
  },
  {
    version: '0.3.8-beta.12', date: '21 Dec 2026', notes: [
      'iPhone: messages no longer draw over each other after you hold one or swipe it to reply.',
      'iPhone: the Paste menu no longer pops up by itself when you tap the message box.',
      'iPhone: the chat stays at your newest message after you send, and when you come back to the app.',
    ],
  },
  {
    version: '0.3.8-beta.11', date: '21 Dec 2026', notes: [
      'iPhone: messages in long chats no longer draw on top of each other, and the chat scrolls all the way to the last message.',
      'iPhone: no more big empty gap under a long reply.',
      'Windows: faster page switching and chat display, sidebar photos and previews fixed.',
    ],
  },
  {
    // Same number as the Windows PC and its iPhone (20 Dec 2026).
    version: '0.3.8-beta.10', date: '20 Dec 2026', notes: [
      'Several photos show as tiles in the chat again; open one and swipe to the rest (trackpad and swipe on PC and Mac too).',
    ],
  },
  {
    version: '0.3.8-beta.9', date: '20 Dec 2026', notes: [
      'The router\'s page shows what needs you now, with a headline that changes.',
      'Small tasks stay with the bot you asked; pictures come from search; Laya picks the right bot more often.',
      'Chat header with the bot\'s logo, swipeable photos, wide tables that scroll, bot logos beside their names.',
      'Claude and Gemini next to ChatGPT: plan sign-in and API keys in Settings > Models and API keys.',
      'Windows: Laya installs with one script (port 7432); sidebar lag, Mica glass and page column fixes; same-version iPhone updates.',
    ],
  },
  {
    version: '0.3.8', date: '9 Dec 2026', notes: [
      'Approve / Deny card: one tap to allow or stop a bot\'s send, post, pay or delete, on every device and in the bot\'s chat.',
      'iPhone: hold-to-talk mic like ChatGPT and Claude, pull down on Home for older messages, a quieter header fade, Home comes back after iOS closes the app.',
      'iPhone: shared photos and links land in the chat box (the share sheet part needs a Mac build); no update offered for a build that already runs that version.',
      'Mac and PC: usage circle above your name, sidebar fixes; a teammate\'s sign-in card types into the right browser.',
    ],
  },
  {
    version: '0.3.7', date: '8 Dec 2026', notes: [
      'Windows: Alt+Space picks up the selected text every time, not every other time.',
    ],
  },
  {
    version: '0.3.6', date: '8 Dec 2026', notes: [
      'Ghost Bot updates in three steps: Download, Install and rebuild, Send to iPhone.',
      'PC: opens on Home with the main bot, like the iPhone; replies to cards; faster switching between bots; Settings grouped like the iPhone.',
      "PC: Canvas redesigned for wide screens, and bots' eyes fixed.",
      'PC polish: focus rings, top bar, New bot, Claude and Codex setup, bot look, black theme.',
      'Pick the bot that opens first (PC and iPhone).',
      'Usage numbers agree everywhere: the meter, Usage and costs, and the OpenRouter key.',
      'iPhone: the chat stays put when older messages load or a reply comes in.',
      "iPhone: Home header with the bot's name and a small Load/Hide old messages button.",
      'iPhone: the Light/Dark switch answers at once, and the light-mode dock matches the chat.',
    ],
  },
  {
    version: '0.3.5', date: '8 Dec 2026', notes: [
      'iPhone: the loading logo stays until Home is ready, so the main bot\'s picture and chat are there when it opens.',
      'iPhone: starts faster (the Libraries load after the chats) and bots\' pictures show at once.',
    ],
  },
  {
    version: '0.3.4', date: '8 Dec 2026', notes: [
      'Product cards sit side by side in a row you can swipe, like ChatGPT\'s (PC, Mac, web and iPhone).',
      'Product cards find the shop\'s photo more often.',
      'The Ask box shows a dot on a bot\'s picture while it is working.',
    ],
  },
  {
    version: '0.3.3', date: '8 Dec 2026', notes: [
      'iPhone sheets: the top of the page (the day buttons, the Vault card) is no longer under the header\'s shade.',
      'Usage and costs opens at once and switches between 7, 30 and 90 days without waiting.',
      'Scrolling up fast in a chat keeps you where you are while older messages come in.',
      'Recording: swipe left cancels (it used to change page), and the mic turns into the Send button.',
      'Swipe right on Home, or pull down on Bots, to open Search.',
      'Light mode: the dock and the message box sit on white glass instead of grey.',
    ],
  },
  {
    version: '0.3.2', date: '8 Dec 2026', notes: [
      'iPhone: the dock and the message box share one dark glass background that reaches down to the bottom of the screen.',
      'The message box has a plain + and mic, like ChatGPT\'s; the dock icons are spaced out and sit lower.',
      'Starting a voice recording keeps the keyboard up.',
      'Scrolling up in a chat no longer jumps or flickers while older messages come in.',
    ],
  },
  {
    version: '0.3.1', date: '8 Dec 2026', notes: [
      'iPhone opens on Home: the main bot\'s picture, a new greeting each visit, and only this visit\'s messages until you load the old ones.',
      'Swipe left to go from Home to Bots to Canvas; Search opens from Home\'s search button.',
      'A bot\'s chat from the Bots page opens over the pages with the dock below it; swipe right or tap a dock button to close it.',
      'Swipe a message left to see the times; swipe anywhere else to change page.',
      'The dock looks like ChatGPT\'s bar, on black, with a glass pill behind the current page.',
      'The model button stays in place while typing; the model and mic buttons have no background.',
      'The typing dots sit right above the message box, the greeting rises with the keyboard, and the keyboard comes up sooner.',
      'A message is no longer shown or sent twice after an answer fails (for example when usage runs out).',
      'Sheet titles sit a little lower, clear of the top edge.',
      'Canvas on the PC, Mac and web; Library > Tools lists each bot\'s interactive pages.',
      'Messages send faster; the Add to your Vault card closes only once the PC has saved or skipped.',
    ],
  },
  {
    version: '0.3.0', date: '8 Dec 2026', notes: [
      'Chat opens at the newest message without jumping, with the keyboard up; pulling down to read closes it at once.',
      'The mic sits where Send goes until you type; the model button opens a model menu.',
      'Swiping a chat left uncovers Pin and Hide; no alert when nothing was heard while dictating.',
      'The "can\'t reach your PC" note shows only when the link is really down.',
      'Pure black background, Settings in one list with coloured icons, 11 more bot colours including aqua.',
      'Vault: cards look like real cards; bots ask for a missing login or card with an Add to your Vault card.',
      'Canvas: black, solid rounded lines with a pulse, each bot\'s actions and results.',
      'Top meter: this week\'s API spend next to a smaller ChatGPT meter.',
      'ChatGPT models made only for your account, like GPT 6.2 Sol, stay in the model list.',
    ],
  },
  {
    version: '0.2.9', date: '7 Dec 2026', notes: [
      'Canvas: bots working on the same thing share one task; a follow-up to the same bot joins its task.',
      'Canvas shows only bigger projects, not quick asks like lights on or off.',
      'Canvas loads faster: only recent work, finished tasks a few at a time.',
      'Every Show all has a Show less, and swiping right goes back in the task and bot pages.',
    ],
  },
  {
    version: '0.2.8', date: '7 Dec 2026', notes: [
      "Canvas: a task no longer stays waiting on a bot that has already finished.",
      'Canvas is quieter: only the latest work between bots shows under a task; replies are in the task details.',
      'Bot tags on the Canvas show the bot\'s icon and colour, like in chats.',
    ],
  },
  {
    version: '0.2.7', date: '7 Dec 2026', notes: [
      'iPhone Canvas shows your bots working together live: idle bots move aside, the bots on a task grow into a tree with lines in the task colour.',
      'Each task has a name, a colour and progress on top; rings show how many tasks a bot is in, and working bots glow.',
      'Tap a bot or a task to see what was sent, received and done; finished tasks are listed below.',
      'A new task puts a number on the Canvas button until you open it.',
    ],
  },
  {
    version: '0.2.6', date: '7 Dec 2026', notes: [
      "When one bot asks another, the teammate's answer no longer flashes in the main bot's chat before the main bot replies.",
      'A new plan meter shows your ChatGPT Session and Weekly use at the top of Home and the sidebar; tap it for Usage and costs.',
      'The Memory keeper switch is gone: bots save what you ask them to remember in the same reply.',
    ],
  },
  {
    version: '0.2.5', date: '7 Dec 2026', notes: [
      'A message you send while a bot is answering always reaches it, and "Added to the answer in progress" goes when the answer ends.',
      'Long chats open faster: the newest messages load first and older ones come in as you scroll up, with a small loader.',
      'Scrolling up through older messages no longer jumps.',
      'One version number on the PC, the iPhone and the hub.',
    ],
  },
  {
    version: '0.2.4', date: '30 Nov 2026', notes: [
      'The @ list and the redesigned Vault now on the iPhone too, matching the PC.',
      'Gentle ease-in-out animations across the app on hover, menus and lists.',
    ],
  },
  {
    version: '0.2.3', date: '30 Nov 2026', notes: [
      'The Vault is rebuilt: filter by type, search it, and see each site with its logo.',
      'Bigger bot faces with bigger eyes, on the PC and the iPhone.',
      'The @ list and the Usage page open instantly on the PC.',
    ],
  },
  {
    version: '0.2.2', date: '30 Nov 2026', notes: [
      'The window buttons are back in the app (only the loading screen hides them).',
      'Paste a copied image or screenshot straight into the message box on the PC.',
      'The @ list shows every bot, your routines and your plugins, each labelled.',
      'The bot faces follow the cursor only when it is near them, with bigger eyes.',
    ],
  },
  {
    version: '0.2.1', date: '29 Nov 2026', notes: [
      'The PC app now shows the latest look as soon as it opens — no reinstall needed for interface updates.',
      'Delete any message — a photo, a file or a card too — by right-click on the PC or a long press on the phone.',
      'A long paste (or many lines) is kept as a file instead of a wall of text that could freeze the app.',
      'The ChatGPT plan usage and the other recent changes now reach the PC, matching the phone.',
    ],
  },
  {
    version: '0.2.0', date: '28 Nov 2026', notes: [
      'Ghost Bot: renamed, with its own look on the PC, the web and the iPhone.',
      'Hold any reply to see the real model and thinking level that wrote it.',
      'Usage shows your ChatGPT plan: how much of the session and weekly limits you\'ve used.',
      'Notifications stay on the device you\'re using — the others go quiet.',
      'Take over: the PC and browser views fit the screen, with Back, Reload and Close; bots can send a screenshot.',
      'Voice messages record properly again. The composer stacks long messages like a normal box.',
      'Each group shows how many bots are in it. Bots research like a sharp personal shopper.',
      'Faster start, a security pass, and the groundwork for a Mac build.',
    ],
  },
  {
    version: '0.1.6', date: '25 Nov 2026', notes: [
      'Ghost Bot warms chat and Library data while it opens.',
      'Progress updates show in the conversation. Tool calls stay under Steps.',
      'Fast and Deep have their own thinking controls. Cloud model pickers show available prices.',
      'Sign-in cards can reopen the requested site in the shared browser.',
    ],
  },
  {
    version: '0.1.5', date: '18 Nov 2026', notes: [
      'New ghost logo on the PC, the web and the iPhone.',
      'Take over: a card like Grok\'s with a live picture, Skip, I\'m done and Take over.',
      'Take over the whole PC, not just the bot\'s browser, and switch screens.',
      'Typing on the iPhone goes straight into the page as you type. Pinch to zoom, Paste from Phone, Copy to Phone.',
      'Shows which browser the bot uses. Pauses by itself when you stop tapping, or leave the app.',
      'Alerts reach the iPhone whenever you\'re not looking at that bot\'s chat. Settings shows the ntfy topic.',
      'Phone updates install only when you tap Update.',
      'Bots reply warmly and fully. The memory keeper runs on gemma3:4b.',
      'Swipes and hold menus feel calmer. Several bots can be pinned. Reply to one part of a message.',
    ],
  },
  {
    version: '0.1.4', date: '15–17 Nov 2026', notes: [
      'The new iPhone app (Groove Native), updated from the PC without the Mac.',
      'Vault, sign-in cards and the action guard: bots ask before risky actions.',
      'Files and pictures as cards, voice messages, reactions, split reply bubbles.',
      'Memory keeper, routines, Library, bot-to-bot conversations.',
    ],
  },
  {
    version: '0.1.3', date: '15 Nov 2026', notes: ['A big batch update that broke many things. Replaced by 0.1.4.'],
  },
  {
    version: '0.1.2', date: '14 Nov 2026', notes: ['First version on the PC and in the browser: chat with all the bots, settings, Edit Bot.'],
  },
]
