// Adds native/GhostShortcuts.swift (the Siri and Shortcuts actions) to the app target and starts it at launch.
// It runs on every `expo prebuild`, so a rebuild from scratch keeps the actions.
const fs = require('fs')
const path = require('path')
const { withAppDelegate, withDangerousMod, withXcodeProject, IOSConfig } = require('expo/config-plugins')

const FILE = 'GhostShortcuts.swift'
const START = 'GhostShortcuts.start()'

function withShortcutsFile(config) {
  config = withDangerousMod(config, ['ios', (cfg) => {
    const name = IOSConfig.XcodeUtils.getProjectName(cfg.modRequest.projectRoot)
    const target = path.join(cfg.modRequest.platformProjectRoot, name, FILE)
    fs.copyFileSync(path.join(cfg.modRequest.projectRoot, 'native', FILE), target)
    return cfg
  }])
  return withXcodeProject(config, (cfg) => {
    const name = IOSConfig.XcodeUtils.getProjectName(cfg.modRequest.projectRoot)
    const project = cfg.modResults
    if (!project.hasFile(`${name}/${FILE}`)) {
      IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath: `${name}/${FILE}`, groupName: name, project })
    }
    return cfg
  })
}

function withShortcutsStart(config) {
  return withAppDelegate(config, (cfg) => {
    const src = cfg.modResults.contents
    if (cfg.modResults.language !== 'swift') throw new Error('with-siri-shortcuts: AppDelegate is not Swift')
    if (src.includes(START)) return cfg
    const anchor = 'return super.application(application, didFinishLaunchingWithOptions: launchOptions)'
    if (!src.includes(anchor)) throw new Error('with-siri-shortcuts: launch code not found in AppDelegate.swift')
    cfg.modResults.contents = src.replace(anchor, `${START}\n    ${anchor}`)
    return cfg
  })
}

module.exports = (config) => withShortcutsStart(withShortcutsFile(config))
