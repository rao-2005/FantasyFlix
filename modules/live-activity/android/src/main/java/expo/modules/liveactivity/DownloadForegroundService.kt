package expo.modules.liveactivity

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat

/**
 * Foreground service that keeps the process alive while downloads run and shows the progress
 * notification (app logo, title, progress bar with percent).
 */
class DownloadForegroundService : Service() {
  private var wakeLock: PowerManager.WakeLock? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      shutdown()
      return START_NOT_STICKY
    }
    val title = intent?.getStringExtra(EXTRA_TITLE) ?: "Downloading"
    val subtitle = intent?.getStringExtra(EXTRA_SUBTITLE) ?: ""
    val percent = intent?.getIntExtra(EXTRA_PERCENT, -1) ?: -1
    val notification = build(this, title, subtitle, percent)
    try {
      if (Build.VERSION.SDK_INT >= 29) {
        startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
      } else {
        startForeground(NOTIFICATION_ID, notification)
      }
    } catch (_: Exception) {
      stopSelf()
      return START_NOT_STICKY
    }
    acquireWakeLock()
    return START_NOT_STICKY
  }

  // Android 15 caps dataSync services at ~6 h per day; stop cleanly instead of crashing.
  override fun onTimeout(startId: Int, fgsType: Int) {
    shutdown()
  }

  override fun onTimeout(startId: Int) {
    shutdown()
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    // The app was swiped away: the JS downloader dies with the process, so drop the notification.
    shutdown()
  }

  override fun onDestroy() {
    running = false
    releaseWakeLock()
    super.onDestroy()
  }

  private fun shutdown() {
    releaseWakeLock()
    if (Build.VERSION.SDK_INT >= 24) stopForeground(STOP_FOREGROUND_REMOVE)
    else @Suppress("DEPRECATION") stopForeground(true)
    stopSelf()
  }

  private fun acquireWakeLock() {
    if (wakeLock?.isHeld == true) return
    val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "fantasyflix:downloads").apply {
      setReferenceCounted(false)
      acquire(4 * 60 * 60 * 1000L)
    }
  }

  private fun releaseWakeLock() {
    try { if (wakeLock?.isHeld == true) wakeLock?.release() } catch (_: Exception) {}
    wakeLock = null
  }

  companion object {
    const val CHANNEL_ID = "downloads"
    const val NOTIFICATION_ID = 7421
    const val ACTION_STOP = "expo.modules.liveactivity.STOP"
    const val EXTRA_TITLE = "title"
    const val EXTRA_SUBTITLE = "subtitle"
    const val EXTRA_PERCENT = "percent"

    @Volatile var running = false

    private var logo: Bitmap? = null

    private fun appLogo(context: Context): Bitmap? {
      logo?.let { return it }
      return try {
        val drawable = context.packageManager.getApplicationIcon(context.packageName)
        val size = (64 * context.resources.displayMetrics.density).toInt().coerceAtLeast(64)
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        drawable.setBounds(0, 0, size, size)
        drawable.draw(canvas)
        logo = bmp
        bmp
      } catch (_: Exception) {
        null
      }
    }

    private fun ensureChannel(context: Context) {
      if (Build.VERSION.SDK_INT < 26) return
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      if (nm.getNotificationChannel(CHANNEL_ID) != null) return
      val channel = NotificationChannel(CHANNEL_ID, "Downloads", NotificationManager.IMPORTANCE_LOW)
      channel.description = "Progress of running downloads"
      channel.setShowBadge(false)
      nm.createNotificationChannel(channel)
    }

    fun build(context: Context, title: String, subtitle: String, percent: Int): Notification {
      ensureChannel(context)
      val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
      val tap = launch?.let {
        PendingIntent.getActivity(context, 0, it, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
      }
      val indeterminate = percent < 0
      val text = if (indeterminate) subtitle
        else listOf("$percent%", subtitle).filter { it.isNotEmpty() }.joinToString(" · ")
      return NotificationCompat.Builder(context, CHANNEL_ID)
        .setSmallIcon(R.drawable.ic_download_notification)
        .setLargeIcon(appLogo(context))
        .setContentTitle(title)
        .setContentText(text)
        .setProgress(100, percent.coerceAtLeast(0), indeterminate)
        .setOngoing(true)
        .setOnlyAlertOnce(true)
        .setSilent(true)
        .setCategory(NotificationCompat.CATEGORY_PROGRESS)
        .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        .setContentIntent(tap)
        .build()
    }

    /** Starts the service, or just refreshes the notification if it is already up. */
    fun show(context: Context, title: String, subtitle: String, percent: Int) {
      if (running) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIFICATION_ID, build(context, title, subtitle, percent))
        return
      }
      val intent = Intent(context, DownloadForegroundService::class.java)
        .putExtra(EXTRA_TITLE, title).putExtra(EXTRA_SUBTITLE, subtitle).putExtra(EXTRA_PERCENT, percent)
      try {
        if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent) else context.startService(intent)
        running = true
      } catch (_: Exception) {
        // Started from the background on Android 12+: not allowed; the next call from the foreground retries.
      }
    }

    fun stop(context: Context) {
      if (!running) return
      running = false
      context.startService(Intent(context, DownloadForegroundService::class.java).setAction(ACTION_STOP))
    }
  }
}
