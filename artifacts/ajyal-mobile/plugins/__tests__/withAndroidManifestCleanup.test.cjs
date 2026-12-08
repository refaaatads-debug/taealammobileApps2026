const assert = require("node:assert/strict");
const Module = require("node:module");
const { test } = require("node:test");

// The plugin only needs expo/config-plugins for its mod wrapper; the pure
// manifest function under test does not touch it.
const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === "expo/config-plugins") {
    return new Proxy({}, { get: () => () => undefined });
  }
  return originalLoad.call(this, request, ...rest);
};
const {
  applyManifestCleanup,
  REMOVED_PERMISSIONS,
  REMOVED_SERVICES,
} = require("../withAndroidManifestCleanup");
Module._load = originalLoad;

const KEPT_PERMISSIONS = [
  "android.permission.FOREGROUND_SERVICE",
  "android.permission.FOREGROUND_SERVICE_MICROPHONE",
  "android.permission.RECORD_AUDIO",
  "android.permission.USE_FULL_SCREEN_INTENT",
  "android.permission.ACCESS_FINE_LOCATION",
  "android.permission.CAMERA",
];

function fixture() {
  return {
    manifest: {
      $: { "xmlns:android": "http://schemas.android.com/apk/res/android" },
      "uses-permission": KEPT_PERMISSIONS.map((name) => ({ $: { "android:name": name } })),
      application: [
        {
          service: [
            { $: { "android:name": ".IncomingCallMessagingService" } },
            { $: { "android:name": "expo.modules.audio.service.AudioControlsService" } },
          ],
        },
      ],
    },
  };
}

test("removes the unused foreground-service permissions and services", () => {
  const root = applyManifestCleanup(fixture());
  assert.equal(root.manifest.$["xmlns:tools"], "http://schemas.android.com/tools");
  for (const name of REMOVED_PERMISSIONS) {
    const entry = root.manifest["uses-permission"].find((item) => item.$["android:name"] === name);
    assert.equal(entry?.$["tools:node"], "remove", name);
  }
  for (const name of REMOVED_SERVICES) {
    const entry = root.manifest.application[0].service.find((item) => item.$["android:name"] === name);
    assert.equal(entry?.$["tools:node"], "remove", name);
  }
});

test("keeps the microphone, call, location and camera permissions and the call service", () => {
  const root = applyManifestCleanup(fixture());
  for (const name of KEPT_PERMISSIONS) {
    const entry = root.manifest["uses-permission"].find((item) => item.$["android:name"] === name);
    assert.ok(entry, name);
    assert.equal(entry.$["tools:node"], undefined, name);
  }
  const call = root.manifest.application[0].service.find(
    (item) => item.$["android:name"] === ".IncomingCallMessagingService",
  );
  assert.equal(call.$["tools:node"], undefined);
  assert.ok(!REMOVED_PERMISSIONS.includes("android.permission.FOREGROUND_SERVICE_MICROPHONE"));
});

test("is idempotent and creates no duplicate entries", () => {
  const once = applyManifestCleanup(fixture());
  const snapshot = JSON.stringify(once);
  assert.equal(JSON.stringify(applyManifestCleanup(once)), snapshot);
  const names = once.manifest.application[0].service.map((item) => item.$["android:name"]);
  assert.equal(new Set(names).size, names.length);
});

test("fails loudly when the manifest has no application element", () => {
  assert.throws(() => applyManifestCleanup({ manifest: { $: {} } }), /application/);
});
