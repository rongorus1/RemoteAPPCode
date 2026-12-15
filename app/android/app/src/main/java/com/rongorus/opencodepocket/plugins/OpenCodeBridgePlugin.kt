package com.rongorus.opencodepocket.plugins

import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import okhttp3.Call
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * OpenCodeBridge — todo el HTTP/SSE de la app pasa por aquí (nativo, OkHttp).
 *
 * Motivos:
 *  - El WebView no hace peticiones de red (CSP connect-src 'none') → sin CORS.
 *  - EventSource de JS no admite cabecera Authorization; el stream SSE se abre
 *    en nativo con Basic auth (usuario "opencode", contraseña/token).
 *
 * Seguridad: baseUrl y credencial viven SOLO en memoria de este plugin.
 * Nunca se registran en logs ni se devuelven a JS. Los errores no incluyen
 * mensajes de excepción crudos (pueden contener rutas/códigos sensibles).
 *
 * Interfaz JS:
 *  configure({baseUrl, credential}) -> {ok}
 *  request({method, path, body?, accept?}) -> {status, ok, data}
 *      body llega como STRING JSON (JSON.stringify desde JS).
 *      data es JSON parseado (objeto/array) o string si no es JSON.
 *      Rechaza con code "network" si no hay conexión; "not_configured" sin configure.
 *  openStream({types?}) -> {ok, gen}   (resuelve al recibir 200 del SSE)
 *      eventos: notifyListeners("event", {event, id?, data})
 *      estado:  notifyListeners("streamState", {state: "open"|"closed", reason?, gen})
 *  closeStream() -> {ok}
 */
@CapacitorPlugin(name = "OpenCodeBridge")
class OpenCodeBridgePlugin : Plugin() {

    @Volatile private var baseUrl: String = ""
    @Volatile private var credential: String = ""

    private val client: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(30, TimeUnit.SECONDS)
            .build()
    }

    // SSE: sin timeout de lectura (stream largo); watchdog propio detecta redes muertas.
    private val streamClient: OkHttpClient by lazy {
        client.newBuilder().readTimeout(0, TimeUnit.MILLISECONDS).build()
    }

    @Volatile private var streamCall: Call? = null
    private val streamRunning = AtomicBoolean(false)
    @Volatile private var lastByteAt: Long = 0
    @Volatile private var streamGen: Long = 0

    @PluginMethod
    fun configure(call: PluginCall) {
        val url = call.getString("baseUrl")
        if (url.isNullOrEmpty() || (!url.startsWith("http://") && !url.startsWith("https://"))) {
            return call.reject("baseUrl inválida", "bad_args")
        }
        baseUrl = url.trimEnd('/')
        credential = call.getString("credential") ?: ""
        call.resolve(JSObject().put("ok", true))
    }

    private fun authHeader(): String? {
        if (credential.isEmpty()) return null
        val raw = "opencode:$credential"
        return "Basic " + Base64.encodeToString(raw.toByteArray(Charsets.UTF_8), Base64.NO_WRAP)
    }

    private fun parseJson(text: String): Any? {
        val t = text.trim()
        if (t.isEmpty()) return null
        return try {
            if (t.startsWith("[")) JSONArray(t) else JSONObject(t)
        } catch (e: Exception) {
            null
        }
    }

    @PluginMethod
    fun request(call: PluginCall) {
        val method = (call.getString("method") ?: "GET").uppercase()
        val path = call.getString("path")
        if (path.isNullOrEmpty() || !path.startsWith("/")) return call.reject("path inválido", "bad_args")
        if (baseUrl.isEmpty()) return call.reject("Sin configurar", "not_configured")
        val bodyStr = call.getString("body")
        val accept = call.getString("accept")
        try {
            val builder = Request.Builder().url(baseUrl + path)
            authHeader()?.let { builder.header("Authorization", it) }
            if (!accept.isNullOrEmpty()) builder.header("Accept", accept)
            val media = "application/json; charset=utf-8".toMediaType()
            when (method) {
                "GET" -> builder.get()
                "HEAD" -> builder.head()
                "DELETE" -> if (bodyStr != null) builder.delete(bodyStr.toRequestBody(media)) else builder.delete()
                else -> builder.method(method, (bodyStr ?: "{}").toRequestBody(media))
            }
            client.newCall(builder.build()).execute().use { resp ->
                val text = resp.body?.string() ?: ""
                val out = JSObject()
                out.put("status", resp.code)
                out.put("ok", resp.isSuccessful)
                val parsed = parseJson(text)
                out.put("data", parsed ?: text)
                call.resolve(out)
            }
        } catch (e: Exception) {
            // Sin detalles crudos: pueden incluir la URL o el código de pairing.
            call.reject("Error de red", "network")
        }
    }

    @PluginMethod
    fun openStream(call: PluginCall) {
        if (baseUrl.isEmpty()) return call.reject("Sin configurar", "not_configured")
        closeStreamInternal()
        val gen = ++streamGen
        val types = call.getString("types")
        var url = "$baseUrl/api/event"
        if (!types.isNullOrEmpty()) {
            url += "?types=" + java.net.URLEncoder.encode(types, "UTF-8")
        }
        val builder = Request.Builder().url(url)
            .header("Accept", "text/event-stream")
            .header("Cache-Control", "no-cache")
        authHeader()?.let { builder.header("Authorization", it) }
        val httpCall = streamClient.newCall(builder.build())
        streamCall = httpCall
        streamRunning.set(true)
        lastByteAt = System.currentTimeMillis()
        val resolved = AtomicBoolean(false)

        Thread {
            try {
                httpCall.execute().use { resp ->
                    if (!resp.isSuccessful) {
                        streamRunning.set(false)
                        if (resolved.compareAndSet(false, true)) {
                            if (resp.code == 401 || resp.code == 403) call.reject("No autorizado", "auth")
                            else call.reject("HTTP " + resp.code, "http")
                        }
                        notifyState("closed", "http_" + resp.code, gen)
                        return@Thread
                    }
                    if (resolved.compareAndSet(false, true)) {
                        call.resolve(JSObject().put("ok", true).put("gen", gen))
                    }
                    notifyState("open", null, gen)
                    val source = resp.body?.source()
                    if (source == null) {
                        streamRunning.set(false)
                        notifyState("closed", "no_body", gen)
                        return@Thread
                    }
                    var eventName: String? = null
                    var eventId: String? = null
                    val data = StringBuilder()
                    while (streamRunning.get()) {
                        val line = source.readUtf8Line() ?: break
                        lastByteAt = System.currentTimeMillis()
                        when {
                            line.isEmpty() -> {
                                if (data.isNotEmpty()) dispatch(eventName, eventId, data.toString(), gen)
                                eventName = null
                                data.setLength(0)
                            }
                            line.startsWith(":") -> { /* heartbeat/comentario SSE */ }
                            line.startsWith("event:") -> eventName = line.substring(6).trim()
                            line.startsWith("id:") -> eventId = line.substring(3).trim()
                            line.startsWith("data:") -> {
                                if (data.isNotEmpty()) data.append('\n')
                                data.append(line.substring(5).trimStart())
                            }
                        }
                    }
                    streamRunning.set(false)
                    notifyState("closed", if (httpCall.isCanceled()) "cancelled" else "eof", gen)
                }
            } catch (e: Exception) {
                streamRunning.set(false)
                if (resolved.compareAndSet(false, true)) call.reject("Error de red", "network")
                notifyState("closed", if (httpCall.isCanceled()) "cancelled" else "error", gen)
            }
        }.start()

        // Watchdog: si no llegan bytes en 45 s (red muerta sin FIN), cancelar.
        Thread {
            while (streamRunning.get()) {
                try { Thread.sleep(5000) } catch (ie: InterruptedException) { return@Thread }
                if (streamRunning.get() && System.currentTimeMillis() - lastByteAt > 45000) {
                    httpCall.cancel()
                    return@Thread
                }
            }
        }.start()
    }

    @PluginMethod
    fun closeStream(call: PluginCall) {
        closeStreamInternal()
        call.resolve(JSObject().put("ok", true))
    }

    private fun closeStreamInternal() {
        streamRunning.set(false)
        streamCall?.cancel()
        streamCall = null
    }

    private fun dispatch(eventName: String?, id: String?, dataStr: String, gen: Long) {
        val out = JSObject()
        out.put("event", eventName ?: "message")
        if (id != null) out.put("id", id)
        if (gen > 0) out.put("gen", gen)
        val parsed = parseJson(dataStr)
        out.put("data", parsed ?: dataStr)
        notifyListeners("event", out)
    }

    private fun notifyState(state: String, reason: String?, gen: Long) {
        val o = JSObject().put("state", state).put("gen", gen)
        if (reason != null) o.put("reason", reason)
        notifyListeners("streamState", o)
    }

    override fun handleOnDestroy() {
        closeStreamInternal()
        credential = ""
    }
}
