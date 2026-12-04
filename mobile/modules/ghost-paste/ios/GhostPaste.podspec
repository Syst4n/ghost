Pod::Spec.new do |s|
  s.name           = 'GhostPaste'
  s.version        = '1.0.0'
  s.summary        = 'Paste copied files (PDFs, photos, documents) into a Ghost Bot chat.'
  s.author         = 'Ghost Bot'
  s.homepage       = 'https://github.com/example/private-project'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '16.0' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
