package com.rongorus.opencodepocket.plugins

import android.content.Intent
import android.net.Uri
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/**
 * Update — comprobación de actualizaciones contra GitHub Releases.
 *
 * La app se distribuye fuera de Play Store: la fuente de verdad es
 * https://github.com/rongorus1/RemoteAPPCode/releases (asset app-debug.apk).
 *
 * Interfaz JS:
 *  info() -> {version}                     versión instalada (sin red)
 *  check() -> {current, latest, available, url, page, notes}
 *  openUrl({url}) -> {ok}                  abre el navegador (https solo)
 */
@CapacitorPlugin(name = "Update")
class UpdatePlugin : Plugin() {

    private val owner = "rongorus1"
    private val repo = "RemoteAPPCode"
    private val releaseApi = "https://api.github.com/repos/$owner/$repo/releases/latest"

    private fun currentVersion(): String {
        return try {
            context.packageManager.getPackageInfo(context.packageName, 0).versionName ?: "0.0.0"
        } catch (e: Exception) {
            "0.0.0"
        }
    }

    @PluginMethod
    fun info(call: PluginCall) {
        call.resolve(JSObject().put("version", currentVersion()))
    }

    @PluginMethod
    fun check(call: PluginCall) {
        val current = currentVersion()
        try {
            val conn = URL(releaseApi).openConnection() as HttpURLConnection
            conn.connectTimeout = 10000
            conn.readTimeout = 15000
            conn.setRequestProperty("Accept", "application/vnd.github+json")
            conn.setRequestProperty("User-Agent", "OpenCodePocket/$current")
            if (conn.responseCode != 200) {
                call.reject("GitHub respondió ${conn.responseCode}", "http")
                return
            }
            val text = conn.inputStream.bufferedReader().use { it.readText() }
            val rel = JSONObject(text)
            val latest = rel.optString("tag_name", "").trim().trimStart('v')
            val page = rel.optString("html_url", "")
            val notes = rel.optString("body", "")
            var apkUrl = ""
            val assets = rel.optJSONArray("assets")
            if (assets != null) {
                for (i in 0 until assets.length()) {
                    val a = assets.getJSONObject(i)
                    if (a.optString("name", "").endsWith(".apk", true)) {
                        apkUrl = a.optString("browser_download_url", "")
                        break
                    }
                }
            }
            val out = JSObject()
            out.put("current", current)
            out.put("latest", latest)
            out.put("available", isNewer(latest, current))
            out.put("url", if (apkUrl.isNotEmpty()) apkUrl else page)
            out.put("page", if (page.isNotEmpty()) page else "https://github.com/$owner/$repo/releases")
            out.put("notes", notes.take(1200))
            call.resolve(out)
        } catch (e: Exception) {
            call.reject("No se pudo consultar GitHub", "network")
        }
    }

    @PluginMethod
    fun openUrl(call: PluginCall) {
        val url = call.getString("url")
        if (url.isNullOrEmpty() || !url.startsWith("https://")) {
            call.reject("URL inválida", "bad_args")
            return
        }
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            context.startActivity(intent)
            call.resolve(JSObject().put("ok", true))
        } catch (e: Exception) {
            call.reject("No se pudo abrir el navegador", "open_failed")
        }
    }

    private fun isNewer(latest: String, current: String): Boolean {
        fun parts(v: String) = v.split(".").map { it.takeWhile(Char::isDigit).toIntOrNull() ?: 0 }
        val a = parts(latest)
        val b = parts(current)
        for (i in 0 until maxOf(a.size, b.size)) {
            val x = a.getOrElse(i) { 0 }
            val y = b.getOrElse(i) { 0 }
            if (x != y) return x > y
        }
        return false
    }
}
