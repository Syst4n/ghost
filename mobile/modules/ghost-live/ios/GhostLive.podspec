Pod::Spec.new do |s|
  s.name           = 'GhostLive'
  s.version        = '1.0.0'
  s.summary        = 'A working bot as a Live Activity in the Dynamic Island and on the lock screen (KHA-103).'
  s.author         = 'Ghost Bot'
  s.homepage       = 'https://github.com/Syst4n/ghost'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '16.2' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
