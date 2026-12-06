import React from "react";
import { Text } from "react-native";
import * as Updates from "expo-updates";
import Constants from "expo-constants";

/**
 * Tiny line that says exactly which bundle is running, so a report like
 * "the fix did not work" can be matched to the right build.
 * Shows: app version, runtime, update id (first 8 chars) or "embedded".
 */
export default function BuildStamp({ color }: { color: string }) {
  const version = Constants.expoConfig?.version ?? "?";
  const updateId = Updates.updateId ? Updates.updateId.slice(0, 8) : "embedded";
  const source = Updates.isEmbeddedLaunch ? "embedded" : "OTA";
  return (
    <Text testID="build-stamp" selectable style={{ color, fontSize: 11, textAlign: "center", marginTop: 8 }}>
      {`v${version} · ${source} · ${updateId}`}
    </Text>
  );
}
