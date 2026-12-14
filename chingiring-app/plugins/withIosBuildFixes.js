// Config plugin: iOS build fixes for Xcode 26/27 + Swift 6.4.
//
// Continuous Native Generation regenerates ios/ (and re-downloads Pods) on every
// `expo prebuild`, local or on EAS, so these fixes must live in a plugin rather
// than as hand edits. Both are injected into the generated Podfile's post_install:
//
//   1. Force every pod target to iOS 15.1. Xcode 26/27 reject deployment targets
//      below 15.0, and several transitive pods (the GoogleSignIn chain, RNSVG,
//      ReachabilitySwift, Promises) still declare 9.0-12.4.
//
//   2. Patch HaishinKit 1.9.3 (pinned by ApiVideoLiveStream 1.4.6 -> the api.video
//      live-streaming SDK). Its MixerNode/OutputNode pass a *stored*
//      AudioComponentDescription inout to super.init while self is only partially
//      initialized; the Swift 6.4 compiler (Xcode 27) crashes on that SIL
//      ownership pattern (SILGenCleanup). We overwrite AudioNode.swift with a
//      vendored copy that declares those descriptions as *local* vars instead
//      (semantically identical). The copy only runs when the crashing stored-
//      property form is present, so it is idempotent and version-guarded: if
//      api.video ever bumps HaishinKit, this leaves the new source untouched.
const { withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const MARKER = '# chingiringi-ios-build-fixes';
const ANCHOR = 'post_install do |installer|';

const INJECTION = `post_install do |installer|
    ${MARKER}
    installer.pods_project.targets.each do |t|
      t.build_configurations.each do |bc|
        current = bc.build_settings['IPHONEOS_DEPLOYMENT_TARGET']
        if current.nil? || current.to_f < 15.1
          bc.build_settings['IPHONEOS_DEPLOYMENT_TARGET'] = '15.1'
        end
      end
    end
    haishinkit = File.join(installer.sandbox.root.to_s, 'HaishinKit', 'Sources', 'IO', 'AudioNode.swift')
    vendored = File.join(__dir__, '..', 'plugins', 'haishinkit-1.9.3', 'AudioNode.swift')
    if File.exist?(haishinkit) && File.exist?(vendored) && File.read(haishinkit).include?('private var mixerComponentDescription')
      File.write(haishinkit, File.read(vendored))
      Pod::UI.puts '[chingiringi] Patched HaishinKit AudioNode.swift for Swift 6.4 (Xcode 27)'
    end`;

module.exports = function withIosBuildFixes(config) {
  return withDangerousMod(config, [
    'ios',
    (cfg) => {
      const podfile = path.join(cfg.modRequest.platformProjectRoot, 'Podfile');
      let contents = fs.readFileSync(podfile, 'utf8');
      if (!contents.includes(MARKER)) {
        if (!contents.includes(ANCHOR)) {
          throw new Error('[withIosBuildFixes] post_install anchor not found in Podfile');
        }
        contents = contents.replace(ANCHOR, INJECTION);
        fs.writeFileSync(podfile, contents);
      }
      return cfg;
    },
  ]);
};
