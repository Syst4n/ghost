// Home screen and lock screen widgets: one bot, or a grid of bots. Tapping a bot opens its chat.
// The bot list comes from the App Group, which apple-targets copies from app.config.js.
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'widget',
  name: 'GhostWidget',
  displayName: 'Ghost Bot',
  bundleIdentifier: '.widget',
  deploymentTarget: '17.0',
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
})
