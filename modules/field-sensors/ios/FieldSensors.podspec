Pod::Spec.new do |s|
  s.name           = 'FieldSensors'
  s.version        = '1.0.0'
  s.summary        = 'GNSS and IMU capture for Cone Setter'
  s.description    = 'Streams GPS fixes and device motion with monotonic timestamps and writes sensor logs.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = {
    :ios => '16.4'
  }
  s.frameworks     = 'CoreLocation', 'CoreMotion'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # Swift/Objective-C compatibility
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
