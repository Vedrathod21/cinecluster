package com.clouddynasty.cinecluster

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.content.IntentFilter
import android.os.BatteryManager
import android.os.Build
import android.os.IBinder
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import org.json.JSONObject

class WorkerForegroundService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val consent = intent?.getBooleanExtra("user_consent", false) ?: false
        if (!consent) {
            stopSelf()
            return START_NOT_STICKY
        }
        val controllerUrl = intent?.getStringExtra("controller_url") ?: return START_NOT_STICKY
        val secret = intent.getStringExtra("pairing_secret") ?: return START_NOT_STICKY
        val pin = intent.getStringExtra("cert_pin")
        val nodeName = intent.getStringExtra("node_name") ?: Build.MODEL

        createChannel()
        startForeground(1, buildNotification("Pairing with CINECLUSTER controller..."))

        scope.launch {
            val client = CineClusterClient(controllerUrl, pin)
            try {
                val reg = client.register(
                    name = nodeName,
                    secret = secret,
                    cores = Runtime.getRuntime().availableProcessors(),
                    ramMb = Runtime.getRuntime().maxMemory() / (1024 * 1024),
                    telemetry = readTelemetry()
                )
                val nodeId = reg.getString("node_id")
                val token = reg.getString("token")
                updateNotification("Connected as $nodeName ($nodeId)")

                while (isActive) {
                    val tel = readTelemetry()
                    client.postJson(
                        "/api/heartbeat",
                        JSONObject().put("node_id", nodeId).put("telemetry", tel),
                        token
                    )
                    delay(2000)
                }
            } catch (e: Exception) {
                updateNotification("Worker error: ${e.message}")
                stopSelf()
            }
        }
        return START_STICKY
    }

    private fun readTelemetry(): JSONObject {
        val battStatus = registerReceiver(null, IntentFilter(Intent.ACTION_BATTERY_CHANGED))
        val level = battStatus?.getIntExtra(BatteryManager.EXTRA_LEVEL, -1) ?: -1
        val scale = battStatus?.getIntExtra(BatteryManager.EXTRA_SCALE, 100) ?: 100
        val status = battStatus?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
        val tempTenths = battStatus?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1) ?: -1
        val pct = if (level >= 0 && scale > 0) (level * 100) / scale else null
        val charging = status == BatteryManager.BATTERY_STATUS_CHARGING || status == BatteryManager.BATTERY_STATUS_FULL
        val tempC = if (tempTenths > 0) tempTenths / 10.0 else null
        return JSONObject()
            .put("battery_pct", pct)
            .put("charging", charging)
            .put("temp_c", tempC)
    }

    private fun createChannel() {
        val mgr = getSystemService(NotificationManager::class.java)
        mgr.createNotificationChannel(
            NotificationChannel("cinecluster_worker", "CINECLUSTER Worker", NotificationManager.IMPORTANCE_LOW)
        )
    }

    private fun buildNotification(text: String): Notification =
        Notification.Builder(this, "cinecluster_worker")
            .setContentTitle("CINECLUSTER Worker")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_upload_done)
            .build()

    private fun updateNotification(text: String) {
        getSystemService(NotificationManager::class.java).notify(1, buildNotification(text))
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }
}
