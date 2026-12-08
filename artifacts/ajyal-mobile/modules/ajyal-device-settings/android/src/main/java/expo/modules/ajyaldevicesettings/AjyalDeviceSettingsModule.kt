package expo.modules.ajyaldevicesettings

import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class AjyalDeviceSettingsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("AjyalDeviceSettings")

    // Android 14+: whether the app may show full-screen intents (used by the
    // incoming-call screen). Always granted below API 34.
    Function("canUseFullScreenIntent") {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return@Function true
      val context = appContext.reactContext ?: return@Function false
      val manager = context.getSystemService(NotificationManager::class.java)
      manager?.canUseFullScreenIntent() ?: false
    }

    // Whether the app is exempted from battery optimizations.
    Function("isIgnoringBatteryOptimizations") {
      val context = appContext.reactContext ?: return@Function false
      val powerManager = context.getSystemService(Context.POWER_SERVICE) as PowerManager
      powerManager.isIgnoringBatteryOptimizations(context.packageName)
    }

    // Opens THIS app's full-screen-intent settings screen directly.
    // Needs the package: URI form, which React Native's Linking cannot send.
    Function("openFullScreenIntentSettings") {
      val context = appContext.reactContext ?: return@Function false
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return@Function false
      context.startActivity(
        Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT).apply {
          data = Uri.parse("package:${context.packageName}")
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        },
      )
      true
    }
  }
}
