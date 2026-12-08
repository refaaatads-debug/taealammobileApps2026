import { requireOptionalNativeModule } from 'expo-modules-core';

type AjyalDeviceSettingsNativeModule = {
  canUseFullScreenIntent(): boolean;
  isIgnoringBatteryOptimizations(): boolean;
  openFullScreenIntentSettings(): boolean;
};

// Null until a store build ships the native module (OTA bundles keep the
// fallback behavior in PermissionsOnboarding).
const nativeModule =
  requireOptionalNativeModule<AjyalDeviceSettingsNativeModule>('AjyalDeviceSettings');

export function canUseFullScreenIntent(): boolean | null {
  return nativeModule ? nativeModule.canUseFullScreenIntent() : null;
}

export function isIgnoringBatteryOptimizations(): boolean | null {
  return nativeModule ? nativeModule.isIgnoringBatteryOptimizations() : null;
}

export function openFullScreenIntentSettings(): boolean {
  return nativeModule ? nativeModule.openFullScreenIntentSettings() : false;
}
