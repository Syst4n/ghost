# Ghost Bot Browser Control

An extension that lets your Ghost Bot bots use the Chrome, Edge or Firefox you already have open, with your sign-ins, in
the tabs you choose. It is off until you turn it on, and you can turn it off at any moment.

It needs Ghost Bot running on the same computer, on a version that has this folder.

## Install

Get the files first: clone this repository, or press **Code > Download ZIP** on GitHub and unpack it. Keep the folder where
it is afterwards, because the browser reads the extension from there.

**Chrome:** open `chrome://extensions`, switch on **Developer mode**, press **Load unpacked** and choose the
`browser-extension/extension` folder.

**Edge:** open `edge://extensions`, switch on **Developer mode**, press **Load unpacked** and choose the
`browser-extension/extension` folder.

**Firefox:** run `node browser-extension/build.mjs` once (Node 22.2 or newer). Open `about:debugging#/runtime/this-firefox`, press
**Load Temporary Add-on** and choose `browser-extension/dist/firefox/manifest.json`. Normal Firefox forgets an add-on that
Mozilla has not signed when it closes, so this has to be repeated each time. To keep it, send the Firefox zip from `dist/`
to [addons.mozilla.org](https://addons.mozilla.org/developers/) with your own Mozilla account, choose "On your own", and
install the signed file you get back.

Then, in each browser:

1. Pin the Ghost Bot button to the toolbar, press it and choose **Connect**. It shows a four-digit code.
2. In Ghost Bot, open **Settings > Privacy and Security** and allow the browser with that code.
3. Press the Ghost Bot button again and choose what bots can use: **Nothing**, **Tabs I pick** or **Every tab**, and until
   when. The first time, the browser itself asks whether the extension may use web pages.

Now ask a bot, for example "summarise the tab I have open in Edge". The toolbar button shows **ON** while bots have access,
and a small label appears in a tab while a bot is using it. Bots notice a newly connected browser in their next new chat.

## What bots can and can't do

- They can list the open tabs, read a page, take a picture of the tab in front, press, type, choose, scroll and go to an
  address. In **Every tab** they can also open new tabs, behind yours. They can only close tabs they opened.
- A tab you share stays shared when it moves to another site.
- Buying always asks you first in the Ghost Bot app. Sending and deleting follow the bot's own setting and your approval
  rules, as in the bots' own browser. This is judged by the words on the button, so an oddly named button can slip past.
- They never see or type passwords, card numbers or codes. You fill those in yourself.
- They can't use Ghost Bot's own pages, browser settings, files on your computer or private windows.
- Pages that only accept a real mouse or keyboard may ignore a bot's press.

## Privacy

The extension talks only to Ghost Bot on this computer (`127.0.0.1`), never to a server of ours. What a bot reads goes to
the model that bot runs on, like everything else in its chat. The choice you make in the popup is kept and checked in the
browser, so neither Ghost Bot nor a bot can widen it.

## For developers

- `extension/` is the whole extension. `background.js` holds the connection, your choice and every check; `page.js` works
  inside a page; `popup.*` is the button's window. Firefox uses `firefox-manifest.json` instead of `manifest.json`.
- `node build.mjs` makes `dist/chrome`, `dist/firefox` and a zip of each. Give both manifests the same version.
- The other half is `hub/groove_hub/browser_link.py`, the bots' tools in `hub/hermes_plugins/ghost-open-browser` and the
  rules in `hub/groove_hub/guard.py`. Tests: `hub/tests/test_browser_link.py`.
