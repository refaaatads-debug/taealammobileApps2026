const fs = require("node:fs");
const path = require("node:path");
const {
  IOSConfig,
  withAppDelegate,
  withDangerousMod,
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
} = require("expo/config-plugins");

const CALLKEEP_HEADER_PATH =
  '"$(SRCROOT)/../node_modules/react-native-callkeep/ios/RNCallKeep"';
const VOIP_HEADER_PATH =
  '"$(SRCROOT)/../node_modules/react-native-voip-push-notification/ios/RNVoipPushNotification"';

// RNCallKeep and RNVoipPushNotification are Objective-C pods that do not build
// as Clang modules in the pinned versions, so Swift cannot `import` them
// ("no such module 'RNCallKeep'"). They are exposed through the app's
// Objective-C bridging header instead.
const BRIDGING_HEADER_IMPORTS = [
  '#import "RNCallKeep.h"',
  '#import "RNVoipPushNotificationManager.h"',
];

function patchBridgingHeader(contents) {
  let next = contents ?? "";
  if (next.length > 0 && !next.endsWith("\n")) next += "\n";
  for (const line of BRIDGING_HEADER_IMPORTS) {
    if (!next.includes(line)) next += `${line}\n`;
  }
  return next;
}

function withBridgingHeader(config) {
  return withDangerousMod(config, [
    "ios",
    async (modConfig) => {
      const { platformProjectRoot, projectName } = modConfig.modRequest;
      const headerPath = path.join(
        platformProjectRoot,
        projectName,
        `${projectName}-Bridging-Header.h`,
      );
      const existing = fs.existsSync(headerPath) ? fs.readFileSync(headerPath, "utf8") : "";
      fs.mkdirSync(path.dirname(headerPath), { recursive: true });
      fs.writeFileSync(headerPath, patchBridgingHeader(existing));
      return modConfig;
    },
  ]);
}

function ensureBridgingHeaderSetting(project, value) {
  const configurations = project.pbxXCBuildConfigurationSection();
  for (const [key, configuration] of Object.entries(configurations)) {
    if (key.endsWith("_comment")) continue;
    const settings = configuration.buildSettings;
    const productName = String(settings?.PRODUCT_NAME ?? "").replace(/^"(.*)"$/, "$1");
    if (!settings || productName !== project.productName) continue;
    if (!settings.SWIFT_OBJC_BRIDGING_HEADER) settings.SWIFT_OBJC_BRIDGING_HEADER = value;
  }
}

function addHeaderSearchPath(project, value) {
  const configurations = project.pbxXCBuildConfigurationSection();
  for (const [key, configuration] of Object.entries(configurations)) {
    if (key.endsWith("_comment")) continue;
    const settings = configuration.buildSettings;
    const productName = String(settings?.PRODUCT_NAME ?? "").replace(/^"(.*)"$/, "$1");
    if (!settings || productName !== project.productName) continue;
    const paths = settings.HEADER_SEARCH_PATHS;
    const normalized = Array.isArray(paths) ? paths : paths ? [paths] : ['"$(inherited)"'];
    if (!normalized.includes(value)) normalized.push(value);
    settings.HEADER_SEARCH_PATHS = normalized;
  }
}

function patchAppDelegateSource(source) {
  {
    let contents = source;
    if (!contents.includes("class AppDelegate: ExpoAppDelegate")) {
      throw new Error("Unable to find ExpoAppDelegate in AppDelegate.swift");
    }
    if (!contents.includes("import PushKit")) {
      contents = contents.replace(
        "import React\n",
        "import React\nimport PushKit\n",
      );
    }
    contents = contents.replace(
      "class AppDelegate: ExpoAppDelegate {",
      "class AppDelegate: ExpoAppDelegate, PKPushRegistryDelegate {",
    );
    if (!contents.includes("private var ajyalVoipRegistry: PKPushRegistry?")) {
      contents = contents.replace(
        "  var window: UIWindow?\n",
        "  var window: UIWindow?\n  private var ajyalVoipRegistry: PKPushRegistry?\n",
      );
    }
    if (!contents.includes("RNCallKeep.setup([")) {
      contents = contents.replace(
        "  ) -> Bool {\n    let delegate = ReactNativeDelegate()",
        `  ) -> Bool {
    RNCallKeep.setup([
      "appName": "أجيال المعرفة",
      "supportsVideo": false,
      "maximumCallGroups": 1,
      "maximumCallsPerCallGroup": 1
    ])
    let registry = PKPushRegistry(queue: .main)
    registry.delegate = self
    registry.desiredPushTypes = [.voIP]
    ajyalVoipRegistry = registry
    let delegate = ReactNativeDelegate()`,
      );
    }

    const delegateEnd = "\n}\n\nclass ReactNativeDelegate";
    if (!contents.includes("func pushRegistry(")) {
      if (!contents.includes(delegateEnd)) {
        throw new Error("Unable to find the AppDelegate extension point for PushKit handlers");
      }
      contents = contents.replace(
        delegateEnd,
        `

  func pushRegistry(
    _ registry: PKPushRegistry,
    didUpdate pushCredentials: PKPushCredentials,
    for type: PKPushType
  ) {
    RNVoipPushNotificationManager.didUpdate(pushCredentials, forType: type.rawValue)
  }

  func pushRegistry(
    _ registry: PKPushRegistry,
    didReceiveIncomingPushWith payload: PKPushPayload,
    for type: PKPushType,
    completion: @escaping () -> Void
  ) {
    let data = payload.dictionaryPayload
    RNVoipPushNotificationManager.didReceiveIncomingPush(with: payload, forType: type.rawValue)
    // iOS requires every VoIP push to be reported to CallKit, otherwise it can
    // stop delivering VoIP pushes to the app or terminate it. A push that is not
    // a well-formed incoming_call is reported and ended right away.
    let isValidCall =
      data["type"] as? String == "incoming_call"
      && data["uuid"] is String
      && data["handle"] is String
    let uuid = data["uuid"] as? String ?? UUID().uuidString
    let handle = data["handle"] as? String ?? "unknown"
    RNCallKeep.reportNewIncomingCall(
      uuid,
      handle: handle,
      handleType: "generic",
      hasVideo: false,
      localizedCallerName: data["callerName"] as? String ?? "مكالمة واردة",
      supportsHolding: false,
      supportsDTMF: false,
      supportsGrouping: false,
      supportsUngrouping: false,
      fromPushKit: true,
      payload: data,
      withCompletionHandler: {
        if !isValidCall {
          RNCallKeep.endCall(withUUID: uuid, reason: 1)
        }
        completion()
      }
    )
  }
}

class ReactNativeDelegate`,
      );
    }
    return contents;
  }
}

function withPushKitAppDelegate(config) {
  return withAppDelegate(config, (modConfig) => {
    const { modResults } = modConfig;
    if (modResults.language !== "swift") {
      throw new Error("Ajyal native calls require an Expo Swift AppDelegate");
    }
    modResults.contents = patchAppDelegateSource(modResults.contents);
    return modConfig;
  });
}

function withCallKitProject(config) {
  return withXcodeProject(config, (modConfig) => {
    const project = modConfig.modResults;
    const target = IOSConfig.XcodeUtils.getApplicationNativeTarget({
      project,
      projectName: modConfig.modRequest.projectName,
    });
    project.addFramework("CallKit.framework", { target: target.uuid });
    addHeaderSearchPath(project, CALLKEEP_HEADER_PATH);
    addHeaderSearchPath(project, VOIP_HEADER_PATH);
    const appName = modConfig.modRequest.projectName;
    ensureBridgingHeaderSetting(project, `"${appName}/${appName}-Bridging-Header.h"`);
    return modConfig;
  });
}

module.exports = function withAjyalNativeCalls(config) {
  const voipEnvironment =
    process.env.EXPO_PUBLIC_APNS_ENV === "sandbox" ? "sandbox" : "production";
  config.extra = {
    ...config.extra,
    apnsVoipEnvironment: voipEnvironment,
  };
  config = withInfoPlist(config, (modConfig) => {
    const modes = modConfig.modResults.UIBackgroundModes ?? [];
    for (const mode of ["voip", "remote-notification", "audio"]) {
      if (!modes.includes(mode)) modes.push(mode);
    }
    modConfig.modResults.UIBackgroundModes = modes;
    return modConfig;
  });
  config = withEntitlementsPlist(config, (modConfig) => {
    modConfig.modResults["aps-environment"] =
      voipEnvironment === "sandbox" ? "development" : "production";
    return modConfig;
  });
  return withBridgingHeader(withCallKitProject(withPushKitAppDelegate(config)));
};

module.exports.patchAppDelegateSource = patchAppDelegateSource;
module.exports.patchBridgingHeader = patchBridgingHeader;
