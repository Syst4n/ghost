// Adds native/GhostShortcuts.swift (the Siri and Shortcuts actions) and native/GhostLiveIntents.swift (Approve / Deny
// on the Live Activity, KHA-103) to the app target and starts the shortcuts at launch.
// It runs on every `expo prebuild`, so a rebuild from scratch keeps the actions.
const fs = require('fs')
const path = require('path')
const { withAppDelegate, withDangerousMod, withXcodeProject, IOSConfig } = require('expo/config-plugins')

const FILES = ['GhostShortcuts.swift', 'GhostLiveIntents.swift']
const START = 'GhostShortcuts.start()'

function withShortcutsFile(config) {
  config = withDangerousMod(config, ['ios', (cfg) => {
    const name = IOSConfig.XcodeUtils.getProjectName(cfg.modRequest.projectRoot)
    for (const file of FILES) {
      fs.copyFileSync(path.join(cfg.modRequest.projectRoot, 'native', file), path.join(cfg.modRequest.platformProjectRoot, name, file))
    }
    return cfg
  }])
  return withXcodeProject(config, (cfg) => {
    const name = IOSConfig.XcodeUtils.getProjectName(cfg.modRequest.projectRoot)
    const project = cfg.modResults
    for (const file of FILES) {
      if (!project.hasFile(`${name}/${file}`)) {
        IOSConfig.XcodeUtils.addBuildSourceFileToGroup({ filepath: `${name}/${file}`, groupName: name, project })
      }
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
