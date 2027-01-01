// Config plugin: register the locally-vendored, 16 KB-aligned rtmpdroid AAR so
// that EVERY Gradle subproject (":app" included) can resolve it — not just the
// react-native-livestream library module that declares the dependency.
//
// Why this is needed
// ------------------
// Google Play requires all native .so libraries to be 16 KB page-aligned for
// apps targeting Android 15+. The only unaligned lib in our bundle was
// librtmpdroid.so, which ships prebuilt (4 KB-aligned) inside
// video.api:rtmpdroid:1.2.1-packed on Maven Central. We rebuilt rtmpdroid from
// its v1.2.1 source on NDK 27 (librtmpdroid.so now 0x4000-aligned) and published
// it into a local Maven repo at <project>/android-libs/maven under a DISTINCT
// version, 1.2.1-packed-16kb, so Gradle can never silently fall back to the
// 4 KB Maven Central original. The react-native-livestream build.gradle (patched
// via patch-package) depends on that coordinate.
//
// Gradle resolves an app's transitive runtime classpath against the root /
// allprojects repositories, NOT against repositories declared inside a library
// module. So the repo must be registered here, at the root, or :app fails with
// "Could not find video.api:rtmpdroid:1.2.1-packed-16kb".
//
// Continuous Native Generation regenerates android/ on every `expo prebuild`
// (local and on EAS), so this must be a config plugin rather than a hand edit.
// The repo path is computed from rootProject.projectDir at build time, so it is
// correct on any machine (EAS included) regardless of checkout location.
const { withProjectBuildGradle } = require('@expo/config-plugins');

const MARKER = '// chingiringi-rtmpdroid-maven-repo';

// rootProject.projectDir is the generated android/ directory; its parent is the
// Expo project root, where android-libs/maven lives. Computing an absolute URI
// keeps resolution consistent across every subproject (a relative path would be
// resolved against each subproject's own dir).
const SNIPPET = `
${MARKER}
allprojects {
    repositories {
        maven {
            url new File(rootProject.projectDir.parentFile, "android-libs/maven").toURI()
        }
    }
}
`;

module.exports = function withRtmpdroidMavenRepo(config) {
  return withProjectBuildGradle(config, (cfg) => {
    if (cfg.modResults.language !== 'groovy') {
      throw new Error(
        '[withRtmpdroidMavenRepo] expected a Groovy android/build.gradle, got ' +
          cfg.modResults.language
      );
    }
    if (!cfg.modResults.contents.includes(MARKER)) {
      cfg.modResults.contents += SNIPPET;
    }
    return cfg;
  });
};
