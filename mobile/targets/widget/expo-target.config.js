// Home screen and lock screen widgets (ask one bot in a tap: type, talk, camera, photo; or a grid of bots) and the
// Control Center / Action button controls. iOS 18, which controls need.
// The bot list comes from the App Group, which apple-targets copies from app.config.js.
/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: 'widget',
  name: 'GhostWidget',
  displayName: 'Ghost Bot',
  bundleIdentifier: '.widget',
  deploymentTarget: '18.0',
  entitlements: {
    'com.apple.security.application-groups': config.ios.entitlements['com.apple.security.application-groups'],
  },
})
