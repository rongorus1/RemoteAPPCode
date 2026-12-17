package com.rongorus.opencodepocket.plugins

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.rongorus.opencodepocket.MainActivity
import com.rongorus.opencodepocket.R

/**
 * DeviceNotifications - notificaciones locales de Android.
 *
 * Interfaz JS:
 *  status() -> { granted, enabled, sdk, needsRuntimePermission }
 *  requestPermission() -> { granted, enabled, sdk, needsRuntimePermission }
 *  show({ id?, tag?, title, body, channel?, sessionId? }) -> { shown, reason? }
 *  openSettings() -> { ok }
 *  getOpenedSession() -> { sessionId? }   (limpia el intent pendiente)
 *  cancelAll() -> { ok }
 *
 * Canales:
 *  ocp_alerts (HIGH)  permisos, preguntas, interrupciones/errores
 *  ocp_done   (DEFAULT) tareas terminadas y problemas de conexion
 */
@CapacitorPlugin(
    name = "DeviceNotifications",
    permissions = [
        Permission(
            alias = "notifications",
            strings = [Manifest.permission.POST_NOTIFICATIONS]
        )
    ]
)
class DeviceNotificationsPlugin : Plugin() {

    companion object {
        private const val CHANNEL_ALERTS = "ocp_alerts"
        private const val CHANNEL_DONE = "ocp_done"
        private const val DEFAULT_ID = 1001
        private const val EXTRA_SESSION = "ocp_session_id"

        @Volatile
        private var launchSessionId: String? = null

        /** La llama MainActivity desde onCreate/onNewIntent al tocar una notificacion. */
        @JvmStatic
        fun captureIntent(intent: Intent?) {
            val sid = intent?.getStringExtra(EXTRA_SESSION)
            if (!sid.isNullOrBlank()) {
                launchSessionId = sid
                intent.removeExtra(EXTRA_SESSION)
            }
        }
    }

    override fun load() {
        ensureChannels()
    }

    private fun ensureChannels() {
        val nm = context.getSystemService(NotificationManager::class.java) ?: return
        if (nm.getNotificationChannel(CHANNEL_ALERTS) == null) {
            val c = NotificationChannel(
                CHANNEL_ALERTS,
                "Permisos, preguntas e interrupciones",
                NotificationManager.IMPORTANCE_HIGH
            )
            c.description = "Avisos importantes cuando el agente necesita tu atención."
            c.enableVibration(true)
            c.vibrationPattern = longArrayOf(0, 250, 150, 250)
            c.lockscreenVisibility = NotificationCompat.VISIBILITY_PRIVATE
            nm.createNotificationChannel(c)
        }
        if (nm.getNotificationChannel(CHANNEL_DONE) == null) {
            val d = NotificationChannel(
                CHANNEL_DONE,
                "Tareas y conexión",
                NotificationManager.IMPORTANCE_DEFAULT
            )
            d.description = "Avisos cuando termina una tarea o cambia la conexión con tu PC."
            d.enableVibration(false)
            d.lockscreenVisibility = NotificationCompat.VISIBILITY_PRIVATE
            nm.createNotificationChannel(d)
        }
    }

    private fun statusObject(): JSObject {
        val sdk = Build.VERSION.SDK_INT
        val runtimePerm = sdk >= 33
        val granted = if (runtimePerm) {
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                PackageManager.PERMISSION_GRANTED
        } else true
        val enabled = NotificationManagerCompat.from(context).areNotificationsEnabled()
        return JSObject()
            .put("granted", granted)
            .put("enabled", enabled)
            .put("sdk", sdk)
            .put("needsRuntimePermission", runtimePerm)
    }

    @PluginMethod
    fun status(call: PluginCall) {
        ensureChannels()
        call.resolve(statusObject())
    }

    @PluginMethod
    fun requestPermission(call: PluginCall) {
        ensureChannels()
        if (Build.VERSION.SDK_INT < 33) {
            call.resolve(statusObject())
            return
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED) {
            call.resolve(statusObject())
            return
        }
        requestPermissionForAlias("notifications", call, "notificationsPermissionCallback")
    }

    @PermissionCallback
    fun notificationsPermissionCallback(call: PluginCall) {
        call.resolve(statusObject())
    }

    @PluginMethod
    fun show(call: PluginCall) {
        ensureChannels()
        val st = statusObject()
        val allowed = st.optBoolean("granted", false) && st.optBoolean("enabled", false)
        if (!allowed) {
            call.resolve(JSObject().put("shown", false).put("reason", "permission"))
            return
        }
        val title = (call.getString("title") ?: "OpenCode Pocket").trim().ifEmpty { "OpenCode Pocket" }
        val body = call.getString("body") ?: ""
        val isAlert = call.getString("channel") == "alerts"
        val channel = if (isAlert) CHANNEL_ALERTS else CHANNEL_DONE
        val tag = call.getString("tag")
        val id = call.getInt("id") ?: DEFAULT_ID
        val sessionId = call.getString("sessionId")

        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            if (!sessionId.isNullOrBlank()) putExtra(EXTRA_SESSION, sessionId)
        }
        val pi = PendingIntent.getActivity(
            context,
            id,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val builder = NotificationCompat.Builder(context, channel)
            .setSmallIcon(R.drawable.ic_stat_ocp)
            .setContentTitle(title.take(120))
            .setContentText(body.take(200))
            .setStyle(NotificationCompat.BigTextStyle().bigText(body.take(600)))
            .setAutoCancel(true)
            .setContentIntent(pi)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPriority(
                if (isAlert) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT
            )
            .setCategory(
                if (isAlert) NotificationCompat.CATEGORY_MESSAGE else NotificationCompat.CATEGORY_STATUS
            )

        try {
            val nm = NotificationManagerCompat.from(context)
            if (!tag.isNullOrBlank()) nm.notify(tag, id, builder.build())
            else nm.notify(id, builder.build())
            call.resolve(JSObject().put("shown", true))
        } catch (e: SecurityException) {
            call.resolve(JSObject().put("shown", false).put("reason", "permission"))
        } catch (e: Exception) {
            call.reject("No se pudo mostrar la notificación", "notify_failed")
        }
    }

    @PluginMethod
    fun openSettings(call: PluginCall) {
        try {
            val intent = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            context.startActivity(intent)
            call.resolve(JSObject().put("ok", true))
        } catch (e: Exception) {
            try {
                val fallback = Intent(
                    Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + context.packageName)
                ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                context.startActivity(fallback)
                call.resolve(JSObject().put("ok", true))
            } catch (e2: Exception) {
                call.reject("No se pudieron abrir los ajustes", "open_failed")
            }
        }
    }

    @PluginMethod
    fun getOpenedSession(call: PluginCall) {
        val sid = launchSessionId
        launchSessionId = null
        val out = JSObject()
        if (!sid.isNullOrBlank()) out.put("sessionId", sid)
        call.resolve(out)
    }

    @PluginMethod
    fun cancelAll(call: PluginCall) {
        try {
            NotificationManagerCompat.from(context).cancelAll()
            call.resolve(JSObject().put("ok", true))
        } catch (e: Exception) {
            call.resolve(JSObject().put("ok", false))
        }
    }
}
