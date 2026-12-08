const { withAndroidManifest } = require("expo/config-plugins");

// Library defaults that this app does not use. Removing them from the merged
// manifest keeps Google Play's foreground-service declarations limited to the
// microphone (live voice lessons and calls).
const REMOVED_PERMISSIONS = [
  "android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK",
  "android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION",
];

const REMOVED_SERVICES = [
  // expo-audio lock-screen/notification controls (not used by the app).
  "expo.modules.audio.service.AudioControlsService",
  // expo-location background tracking (the app only reads the location in the foreground).
  "expo.modules.location.services.LocationTaskService",
  // Agora screen capture (mobile only watches the teacher's shared screen).
  "io.agora.rtc2.extensions.MediaProjectionMgr$LocalScreenSharingService",
];

function markRemoved(list, name) {
  const existing = list.find((item) => item.$?.["android:name"] === name);
  if (existing) {
    existing.$["tools:node"] = "remove";
  } else {
    list.push({ $: { "android:name": name, "tools:node": "remove" } });
  }
}

function applyManifestCleanup(manifestRoot) {
  const manifest = manifestRoot.manifest;
  manifest.$ = manifest.$ ?? {};
  manifest.$["xmlns:tools"] = "http://schemas.android.com/tools";

  manifest["uses-permission"] = manifest["uses-permission"] ?? [];
  for (const name of REMOVED_PERMISSIONS) markRemoved(manifest["uses-permission"], name);

  const application = manifest.application?.[0];
  if (!application) throw new Error("withAndroidManifestCleanup could not find <application>");
  application.service = application.service ?? [];
  for (const name of REMOVED_SERVICES) markRemoved(application.service, name);
  return manifestRoot;
}

module.exports = function withAndroidManifestCleanup(config) {
  return withAndroidManifest(config, (modConfig) => {
    applyManifestCleanup(modConfig.modResults);
    return modConfig;
  });
};

module.exports.applyManifestCleanup = applyManifestCleanup;
module.exports.REMOVED_PERMISSIONS = REMOVED_PERMISSIONS;
module.exports.REMOVED_SERVICES = REMOVED_SERVICES;
