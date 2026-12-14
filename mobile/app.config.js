// Values that belong to one PC (the hub's Tailscale address the iPhone app checks for updates) live in app.local.json,
// which is not in git, so a build for another person's computer never carries this one's address.
const fs = require('fs')
const path = require('path')

module.exports = ({ config }) => {
  const file = path.join(__dirname, 'app.local.json')
  const local = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}
  // A friend's own build sets its own bundle id here (ios.bundleIdentifier): Apple gives each id to one team only.
  const ios = { ...config.ios, ...(local.ios || {}) }
  // The widget, the Share Sheet and Siri read the bot list from one App Group, named after the bundle id so each
  // person's build gets its own (a free Apple account can't use another team's group).
  const group = `group.${ios.bundleIdentifier}`
  ios.entitlements = { ...(ios.entitlements || {}), 'com.apple.security.application-groups': [group] }
  // NSSupportsLiveActivities: the working bot in the Dynamic Island and on the lock screen (KHA-103).
  ios.infoPlist = { ...(ios.infoPlist || {}), GhostAppGroup: group, NSSupportsLiveActivities: true }
  return {
    ...config,
    ...local,
    ios,
    updates: process.env.GHOSTBOT_RELEASE_UNSIGNED === '1'
      ? { enabled: false }
      : { ...config.updates, ...(local.updates || {}) },
    extra: { ...(config.extra || {}), appGroup: group },
    // targets/ holds the widget and the Share Sheet; plugins/ adds the Siri actions to the app itself.
    plugins: [...(config.plugins || []), '@bacons/apple-targets', './plugins/with-siri-shortcuts'],
  }
}
