const assert = require("node:assert/strict");
const Module = require("node:module");
const { test } = require("node:test");

// The plugin only needs expo/config-plugins for its mod wrappers; the pure
// patch functions under test do not touch it.
const originalLoad = Module._load;
Module._load = function load(request, ...rest) {
  if (request === "expo/config-plugins") {
    return new Proxy({}, { get: () => () => undefined });
  }
  return originalLoad.call(this, request, ...rest);
};
const withAjyalNativeCalls = require("../withAjyalNativeCalls");
Module._load = originalLoad;

const { patchAppDelegateSource, patchBridgingHeader } = withAjyalNativeCalls;

const appDelegateFixture = `import Expo
import React
import ReactAppDependencyProvider

@UIApplicationMain
public class AppDelegate: ExpoAppDelegate {
  var window: UIWindow?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    let delegate = ReactNativeDelegate()
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }
}

class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {
}
`;

test("AppDelegate patch adds PushKit without module imports of the Objective-C pods", () => {
  const patched = patchAppDelegateSource(appDelegateFixture);
  assert.match(patched, /^import PushKit$/m);
  assert.doesNotMatch(patched, /^import RNCallKeep$/m);
  assert.doesNotMatch(patched, /^import RNVoipPushNotification$/m);
  assert.match(patched, /class AppDelegate: ExpoAppDelegate, PKPushRegistryDelegate/);
  assert.match(patched, /RNCallKeep\.setup\(\[/);
  assert.match(patched, /registry\.desiredPushTypes = \[\.voIP\]/);
  assert.match(patched, /RNVoipPushNotificationManager\.didUpdate\(pushCredentials, forType: type\.rawValue\)/);
  assert.match(patched, /RNCallKeep\.reportNewIncomingCall\(/);
  // Swift names imported from the pods' Objective-C selectors (verified against the pod headers).
  assert.match(patched, /RNVoipPushNotificationManager\.didReceiveIncomingPush\(with: payload, forType: type\.rawValue\)/);
  assert.doesNotMatch(patched, /didUpdatePushCredentials|didReceiveIncomingPush\(withPayload/);
});

test("every VoIP push is reported to CallKit, malformed ones are ended right away", () => {
  const patched = patchAppDelegateSource(appDelegateFixture);
  assert.match(patched, /let isValidCall =/);
  assert.match(patched, /RNCallKeep\.endCall\(withUUID: uuid, reason: 1\)/);
  assert.match(patched, /UUID\(\)\.uuidString/);
  assert.doesNotMatch(patched, /guard\s+data\["type"\]/);
});

test("AppDelegate patch is idempotent", () => {
  const once = patchAppDelegateSource(appDelegateFixture);
  assert.equal(patchAppDelegateSource(once), once);
});

test("AppDelegate patch fails loudly when the Expo AppDelegate shape changes", () => {
  assert.throws(() => patchAppDelegateSource("import UIKit\n"), /ExpoAppDelegate/);
});

test("bridging header exposes both call pods and is idempotent", () => {
  const empty = patchBridgingHeader("");
  assert.match(empty, /#import "RNCallKeep\.h"/);
  assert.match(empty, /#import "RNVoipPushNotificationManager\.h"/);
  assert.equal(patchBridgingHeader(empty), empty);

  const existing = "//\n// Use this file to import your target's public headers\n//";
  const merged = patchBridgingHeader(existing);
  assert.ok(merged.startsWith(existing));
  assert.match(merged, /#import "RNCallKeep\.h"/);
  assert.equal(patchBridgingHeader(merged), merged);
});
