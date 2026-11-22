package com.diego.homelab.inspector

import android.app.ActivityManager
import android.app.AppOpsManager
import android.app.usage.StorageStatsManager
import android.app.usage.UsageStatsManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Environment
import android.os.PowerManager
import android.os.Process
import android.os.StatFs
import android.os.SystemClock
import android.os.storage.StorageManager
import android.provider.Settings
import android.util.DisplayMetrics
import android.view.WindowManager
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.net.Inet4Address
import java.net.NetworkInterface

class S24InspectorModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("S24Inspector")

    AsyncFunction("getSystemMetrics") {
      collectSystemMetrics(context)
    }

    AsyncFunction("clearAppCache") {
      clearCacheDirs(context)
    }

    AsyncFunction("hasUsageAccess") {
      hasUsageAccess(context)
    }

    AsyncFunction("openUsageAccessSettings") {
      val ctx = context
      // Android 10+ can deep link to this app's toggle; some OEM builds reject the data URI.
      val withPackage = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)
        .setData(Uri.parse("package:${ctx.packageName}"))
      startIntent(ctx, withPackage) || startIntent(ctx, Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS))
    }

    AsyncFunction("getAppStorageStats") {
      collectAppStorageStats(context)
    }

    AsyncFunction("openAppDetails") { packageName: String ->
      val intent = Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS)
        .setData(Uri.parse("package:$packageName"))
      startIntent(context, intent)
    }

    AsyncFunction("requestUninstall") { packageName: String ->
      val intent = Intent(Intent.ACTION_DELETE).setData(Uri.parse("package:$packageName"))
      startIntent(context, intent)
    }
  }

  /** Starts [intent] from the current activity when possible, otherwise as a new task. */
  private fun startIntent(ctx: Context, intent: Intent): Boolean {
    return try {
      val activity = appContext.currentActivity
      if (activity != null) {
        activity.startActivity(intent)
      } else {
        ctx.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
      true
    } catch (_: ActivityNotFoundException) {
      false
    } catch (_: SecurityException) {
      false
    }
  }

  private fun hasUsageAccess(ctx: Context): Boolean {
    return try {
      val appOps = ctx.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
      val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        appOps.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
      } else {
        @Suppress("DEPRECATION")
        appOps.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), ctx.packageName)
      }
      if (mode == AppOpsManager.MODE_DEFAULT) {
        ctx.checkCallingOrSelfPermission(android.Manifest.permission.PACKAGE_USAGE_STATS) ==
          PackageManager.PERMISSION_GRANTED
      } else {
        mode == AppOpsManager.MODE_ALLOWED
      }
    } catch (_: Exception) {
      false
    }
  }

  private fun collectAppStorageStats(ctx: Context): Map<String, Any?> {
    val started = SystemClock.elapsedRealtime()
    val ssm = ctx.getSystemService(Context.STORAGE_STATS_SERVICE) as StorageStatsManager
    val deviceTotal = try { ssm.getTotalBytes(StorageManager.UUID_DEFAULT) } catch (_: Exception) { 0L }
    val deviceFree = try { ssm.getFreeBytes(StorageManager.UUID_DEFAULT) } catch (_: Exception) { 0L }

    val access = hasUsageAccess(ctx)
    if (!access) {
      return mapOf(
        "hasUsageAccess" to false,
        "apps" to emptyList<Map<String, Any?>>(),
        "deviceTotalBytes" to deviceTotal.toDouble(),
        "deviceFreeBytes" to deviceFree.toDouble(),
        "elapsedMs" to (SystemClock.elapsedRealtime() - started).toDouble()
      )
    }

    val pm = ctx.packageManager
    val installed: List<ApplicationInfo> = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      pm.getInstalledApplications(PackageManager.ApplicationInfoFlags.of(0L))
    } else {
      @Suppress("DEPRECATION")
      pm.getInstalledApplications(0)
    }

    // Last time each package was in the foreground (aggregated over the retained history).
    val lastUsed = mutableMapOf<String, Long>()
    try {
      val usm = ctx.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
      val now = System.currentTimeMillis()
      val stats = usm.queryAndAggregateUsageStats(now - 2L * 365L * 24L * 3600L * 1000L, now)
      stats?.forEach { (pkg, us) ->
        if (us.lastTimeUsed > 0L) lastUsed[pkg] = us.lastTimeUsed
      }
    } catch (_: Exception) {
      // Usage history unavailable; lastUsed stays null
    }

    val user = Process.myUserHandle()
    val apps = ArrayList<Map<String, Any?>>(installed.size)
    for (ai in installed) {
      val pkg = ai.packageName ?: continue
      var appBytes = 0L
      var dataBytes = 0L
      var cacheBytes = 0L
      var statsOk = true
      try {
        val st = ssm.queryStatsForPackage(StorageManager.UUID_DEFAULT, pkg, user)
        appBytes = st.appBytes
        cacheBytes = st.cacheBytes
        // StorageStats.dataBytes includes the cache; report them separately.
        dataBytes = (st.dataBytes - st.cacheBytes).coerceAtLeast(0L)
      } catch (_: Exception) {
        statsOk = false
      }
      val label = try { pm.getApplicationLabel(ai).toString() } catch (_: Exception) { pkg }
      val isSystem = (ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0
      val isUpdatedSystem = (ai.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) != 0
      val used = lastUsed[pkg]
      apps.add(
        mapOf(
          "label" to label,
          "packageName" to pkg,
          "isSystem" to isSystem,
          "isUpdatedSystem" to isUpdatedSystem,
          "enabled" to ai.enabled,
          "appBytes" to appBytes.toDouble(),
          "dataBytes" to dataBytes.toDouble(),
          "cacheBytes" to cacheBytes.toDouble(),
          "totalBytes" to (appBytes + dataBytes + cacheBytes).toDouble(),
          "statsAvailable" to statsOk,
          "lastUsed" to used?.let { (it / 1000L).toDouble() }
        )
      )
    }

    return mapOf(
      "hasUsageAccess" to true,
      "apps" to apps,
      "deviceTotalBytes" to deviceTotal.toDouble(),
      "deviceFreeBytes" to deviceFree.toDouble(),
      "elapsedMs" to (SystemClock.elapsedRealtime() - started).toDouble()
    )
  }

  private fun collectSystemMetrics(ctx: Context): Map<String, Any> {
    val am = ctx.getSystemService(Context.ACTIVITY_SERVICE) as ActivityManager
    val memInfo = ActivityManager.MemoryInfo()
    am.getMemoryInfo(memInfo)

    val totalMemMB = memInfo.totalMem.toDouble() / (1024.0 * 1024.0)
    val availMemMB = memInfo.availMem.toDouble() / (1024.0 * 1024.0)
    val usedMemMB = (totalMemMB - availMemMB).coerceAtLeast(0.0)

    val procMem = readProcMeminfo()
    val swapTotalMB = (procMem["SwapTotal"] ?: 0L).toDouble() / 1024.0
    val swapFreeMB = (procMem["SwapFree"] ?: 0L).toDouble() / 1024.0
    val cachedMB = (procMem["Cached"] ?: 0L).toDouble() / 1024.0
    val buffersMB = (procMem["Buffers"] ?: 0L).toDouble() / 1024.0

    val stat = StatFs(Environment.getDataDirectory().path)
    val blockSize = stat.blockSizeLong.toDouble()
    val storageTotalGB = (stat.blockCountLong.toDouble() * blockSize) / (1024.0 * 1024.0 * 1024.0)
    val storageAvailGB = (stat.availableBlocksLong.toDouble() * blockSize) / (1024.0 * 1024.0 * 1024.0)
    val storageUsedGB = (storageTotalGB - storageAvailGB).coerceAtLeast(0.0)

    val uptimeSeconds = SystemClock.elapsedRealtime().toDouble() / 1000.0
    val cpuCores = Runtime.getRuntime().availableProcessors()
    val abis = (Build.SUPPORTED_ABIS ?: emptyArray()).toList()
    val socModel = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
      Build.SOC_MODEL.takeIf { !it.isNullOrBlank() && it != Build.UNKNOWN } ?: Build.HARDWARE
    } else {
      Build.HARDWARE
    }

    val thermalStatus = readThermalStatus(ctx)

    // Battery sticky broadcast
    val batteryIntent = ctx.registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
    val levelRaw = batteryIntent?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
    val scaleRaw = batteryIntent?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
    val batteryLevel = if (levelRaw >= 0 && scaleRaw > 0) {
      (levelRaw.toDouble() * 100.0) / scaleRaw.toDouble()
    } else {
      -1.0
    }
    val tempTenths = batteryIntent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, 0) ?: 0
    val batteryTempC = tempTenths.toDouble() / 10.0
    val batteryVoltageMv = batteryIntent?.getIntExtra(BatteryManager.EXTRA_VOLTAGE, 0) ?: 0
    val healthCode = batteryIntent?.getIntExtra(BatteryManager.EXTRA_HEALTH, BatteryManager.BATTERY_HEALTH_UNKNOWN)
      ?: BatteryManager.BATTERY_HEALTH_UNKNOWN
    val batteryHealth = when (healthCode) {
      BatteryManager.BATTERY_HEALTH_GOOD -> "good"
      BatteryManager.BATTERY_HEALTH_OVERHEAT -> "overheat"
      BatteryManager.BATTERY_HEALTH_DEAD -> "dead"
      BatteryManager.BATTERY_HEALTH_OVER_VOLTAGE -> "over_voltage"
      BatteryManager.BATTERY_HEALTH_COLD -> "cold"
      BatteryManager.BATTERY_HEALTH_UNSPECIFIED_FAILURE -> "failure"
      else -> "unknown"
    }
    val statusCode = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, BatteryManager.BATTERY_STATUS_UNKNOWN)
      ?: BatteryManager.BATTERY_STATUS_UNKNOWN
    val batteryCharging = statusCode == BatteryManager.BATTERY_STATUS_CHARGING ||
      statusCode == BatteryManager.BATTERY_STATUS_FULL
    val pluggedCode = batteryIntent?.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0) ?: 0
    val batteryPlugged = when (pluggedCode) {
      BatteryManager.BATTERY_PLUGGED_AC -> "AC"
      BatteryManager.BATTERY_PLUGGED_USB -> "USB"
      BatteryManager.BATTERY_PLUGGED_WIRELESS -> "Wireless"
      else -> if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
        pluggedCode == BatteryManager.BATTERY_PLUGGED_DOCK
      ) {
        "Dock"
      } else {
        "Bateria"
      }
    }
    val batteryTech = batteryIntent?.getStringExtra(BatteryManager.EXTRA_TECHNOLOGY) ?: "Li-ion"

    val interfaces = collectNetworkInterfaces()

    // Display metrics
    var screenWidthPx = ctx.resources.displayMetrics.widthPixels
    var screenHeightPx = ctx.resources.displayMetrics.heightPixels
    val densityDpi = ctx.resources.displayMetrics.densityDpi
    try {
      val wm = ctx.getSystemService(Context.WINDOW_SERVICE) as WindowManager?
      if (wm != null) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          val bounds = wm.currentWindowMetrics.bounds
          screenWidthPx = bounds.width()
          screenHeightPx = bounds.height()
        } else {
          val dm = DisplayMetrics()
          @Suppress("DEPRECATION")
          wm.defaultDisplay.getRealMetrics(dm)
          screenWidthPx = dm.widthPixels
          screenHeightPx = dm.heightPixels
        }
      }
    } catch (_: Exception) {
      // Keep resource displayMetrics fallback
    }

    val cacheBytes = dirSizeBytes(ctx.cacheDir) + dirSizeBytes(ctx.externalCacheDir)
    val appCacheMB = cacheBytes.toDouble() / (1024.0 * 1024.0)

    return mapOf(
      "totalMemMB" to totalMemMB,
      "availMemMB" to availMemMB,
      "usedMemMB" to usedMemMB,
      "lowMemory" to memInfo.lowMemory,
      "swapTotalMB" to swapTotalMB,
      "swapFreeMB" to swapFreeMB,
      "cachedMB" to cachedMB,
      "buffersMB" to buffersMB,
      "storageTotalGB" to storageTotalGB,
      "storageUsedGB" to storageUsedGB,
      "storageAvailGB" to storageAvailGB,
      "uptimeSeconds" to uptimeSeconds,
      "cpuCores" to cpuCores,
      "abis" to abis,
      "hardware" to (Build.HARDWARE ?: "unknown"),
      "socModel" to (socModel ?: "unknown"),
      "board" to (Build.BOARD ?: "unknown"),
      "model" to (Build.MODEL ?: "Android"),
      "brand" to (Build.BRAND ?: "Android"),
      "androidVersion" to (Build.VERSION.RELEASE ?: "unknown"),
      "sdkInt" to Build.VERSION.SDK_INT,
      "thermalStatus" to thermalStatus,
      "batteryLevel" to batteryLevel,
      "batteryTempC" to batteryTempC,
      "batteryVoltageMv" to batteryVoltageMv,
      "batteryHealth" to batteryHealth,
      "batteryCharging" to batteryCharging,
      "batteryPlugged" to batteryPlugged,
      "batteryTech" to batteryTech,
      "interfaces" to interfaces,
      "screenWidthPx" to screenWidthPx,
      "screenHeightPx" to screenHeightPx,
      "densityDpi" to densityDpi,
      "appCacheMB" to appCacheMB
    )
  }

  private fun readProcMeminfo(): Map<String, Long> {
    val result = mutableMapOf<String, Long>()
    try {
      File("/proc/meminfo").useLines { lines ->
        lines.forEach { line ->
          val idx = line.indexOf(':')
          if (idx > 0) {
            val key = line.substring(0, idx).trim()
            val rest = line.substring(idx + 1).trim().split(Regex("\\s+"))
            val valueKb = rest.firstOrNull()?.toLongOrNull()
            if (valueKb != null) {
              result[key] = valueKb
            }
          }
        }
      }
    } catch (_: Exception) {
      // /proc/meminfo may be restricted on some kernels; safe fallback
    }
    return result
  }

  private fun readThermalStatus(ctx: Context): String {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return "none"
    return try {
      val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
      when (pm.currentThermalStatus) {
        PowerManager.THERMAL_STATUS_NONE -> "none"
        PowerManager.THERMAL_STATUS_LIGHT -> "light"
        PowerManager.THERMAL_STATUS_MODERATE -> "moderate"
        PowerManager.THERMAL_STATUS_SEVERE -> "severe"
        PowerManager.THERMAL_STATUS_CRITICAL -> "critical"
        PowerManager.THERMAL_STATUS_EMERGENCY -> "emergency"
        PowerManager.THERMAL_STATUS_SHUTDOWN -> "shutdown"
        else -> "none"
      }
    } catch (_: Exception) {
      "none"
    }
  }

  private fun isTailscaleIpv4(ip: String): Boolean {
    val parts = ip.split(".")
    if (parts.size != 4) return false
    val first = parts[0].toIntOrNull() ?: return false
    val second = parts[1].toIntOrNull() ?: return false
    return first == 100 && second in 64..127
  }

  private fun collectNetworkInterfaces(): List<Map<String, Any>> {
    val list = mutableListOf<Map<String, Any>>()
    try {
      val ifaces = NetworkInterface.getNetworkInterfaces() ?: return list
      while (ifaces.hasMoreElements()) {
        val iface = ifaces.nextElement()
        if (!iface.isUp || iface.isLoopback) continue
        val addrs = iface.inetAddresses
        while (addrs.hasMoreElements()) {
          val addr = addrs.nextElement()
          if (addr is Inet4Address && !addr.isLoopbackAddress) {
            val ip = addr.hostAddress ?: continue
            val isTs = iface.name.startsWith("tun") || isTailscaleIpv4(ip)
            list.add(
              mapOf(
                "name" to iface.name,
                "ip" to ip,
                "isTailscale" to isTs
              )
            )
          }
        }
      }
    } catch (_: Exception) {
      // Ignore interface query error
    }
    return list.sortedByDescending { (it["isTailscale"] as? Boolean) == true }
  }

  private fun dirSizeBytes(dir: File?): Long {
    if (dir == null || !dir.exists()) return 0L
    var total = 0L
    val stack = ArrayDeque<File>()
    stack.add(dir)
    while (stack.isNotEmpty()) {
      val current = stack.removeLast()
      val children = current.listFiles() ?: continue
      for (child in children) {
        if (child.isDirectory) {
          stack.add(child)
        } else {
          total += child.length()
        }
      }
    }
    return total
  }

  private fun clearCacheDirs(ctx: Context): Map<String, Any> {
    val before = dirSizeBytes(ctx.cacheDir) + dirSizeBytes(ctx.externalCacheDir)
    listOfNotNull(ctx.cacheDir, ctx.externalCacheDir).forEach { root ->
      root.listFiles()?.forEach { child ->
        try {
          child.deleteRecursively()
        } catch (_: Exception) {
          // Best effort
        }
      }
    }
    val after = dirSizeBytes(ctx.cacheDir) + dirSizeBytes(ctx.externalCacheDir)
    val freedMB = ((before - after).coerceAtLeast(0L)).toDouble() / (1024.0 * 1024.0)
    return mapOf(
      "ok" to true,
      "freedMB" to freedMB
    )
  }
}
