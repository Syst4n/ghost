// "Ghost Bot" in the iPhone share list: pick a bot, and the link, text, photo or file waits in its chat.
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'share',
  name: 'GhostShare',
  displayName: 'Ghost Bot',
  bundleIdentifier: '.share',
  deploymentTarget: '17.0',
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
})
