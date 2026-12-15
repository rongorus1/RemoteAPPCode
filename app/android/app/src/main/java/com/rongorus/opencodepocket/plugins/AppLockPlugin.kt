package com.rongorus.opencodepocket.plugins

import android.util.Base64
import android.view.WindowManager
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import java.security.MessageDigest
import java.security.SecureRandom
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec

/**
 * AppLock — biometría del sistema + PIN propio + FLAG_SECURE.
 *
 *  isAvailable() -> {biometric, deviceCredential, combined}
 *  authenticate({title?, subtitle?}) -> {ok} | rechazo code "auth_error"/"unavailable"
 *      BiometricPrompt con BIOMETRIC_STRONG | DEVICE_CREDENTIAL si el sistema lo
 *      soporta; si no, cae a STRONG solo o DEVICE_CREDENTIAL solo. Sin nada: PIN propio.
 *  setPin({pin}) / hasPin() / verifyPin({pin}) / clearPin()
 *      PIN de 4-8 dígitos, hash PBKDF2WithHmacSHA256 (120k iter, salt 16 B) guardado
 *      en el Vault (SecureStore). Nunca el PIN en claro, nunca en logs.
 *  setFlagSecure({enabled}) — oculta contenido en capturas y apps recientes.
 *      MainActivity lo activa por defecto en onCreate; JS lo togglea según Ajustes.
 */
@CapacitorPlugin(name = "AppLock")
class AppLockPlugin : Plugin() {

    @PluginMethod
    fun isAvailable(call: PluginCall) {
        try {
            val bm = BiometricManager.from(context)
            val strong = bm.canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS
            val credential = bm.canAuthenticate(DEVICE_CREDENTIAL) == BiometricManager.BIOMETRIC_SUCCESS
            val combined = bm.canAuthenticate(BIOMETRIC_STRONG or DEVICE_CREDENTIAL) == BiometricManager.BIOMETRIC_SUCCESS
            call.resolve(
                JSObject()
                    .put("biometric", strong)
                    .put("deviceCredential", credential)
                    .put("combined", combined)
            )
        } catch (e: Exception) {
            call.resolve(JSObject().put("biometric", false).put("deviceCredential", false).put("combined", false))
        }
    }

    @PluginMethod
    fun authenticate(call: PluginCall) {
        val activity = activity as? FragmentActivity
            ?: return call.reject("Sin actividad", "no_activity")
        // Capacitor 9 no admite @PluginMethod(mainThread = true) y ejecuta el metodo en un
        // hilo de trabajo; BiometricPrompt exige construirse y abrirse en el hilo UI.
        activity.runOnUiThread { authenticateOnMain(call, activity) }
    }

    private fun authenticateOnMain(call: PluginCall, activity: FragmentActivity) {
        val bm = BiometricManager.from(context)
        val authenticators = when {
            bm.canAuthenticate(BIOMETRIC_STRONG or DEVICE_CREDENTIAL) == BiometricManager.BIOMETRIC_SUCCESS ->
                BIOMETRIC_STRONG or DEVICE_CREDENTIAL
            bm.canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS -> BIOMETRIC_STRONG
            bm.canAuthenticate(DEVICE_CREDENTIAL) == BiometricManager.BIOMETRIC_SUCCESS -> DEVICE_CREDENTIAL
            else -> return call.reject("Sin biometría ni bloqueo de sistema", "unavailable")
        }
        val prompt = BiometricPrompt(
            activity,
            ContextCompat.getMainExecutor(context),
            object : BiometricPrompt.AuthenticationCallback() {
                override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                    call.resolve(JSObject().put("ok", true))
                }

                override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                    call.reject(errString.toString(), "auth_error")
                }

                override fun onAuthenticationFailed() {
                    // Huella no reconocida: el prompt sigue abierto; no resolver aún.
                }
            }
        )
        val infoBuilder = BiometricPrompt.PromptInfo.Builder()
            .setTitle(call.getString("title") ?: "Desbloquea OpenCode Pocket")
            .setSubtitle(call.getString("subtitle") ?: "Confirma que eres tú")
            .setAllowedAuthenticators(authenticators)
        // Con DEVICE_CREDENTIAL no se permite botón negativo; con STRONG solo es obligatorio.
        if (authenticators == BIOMETRIC_STRONG) {
            infoBuilder.setNegativeButtonText("Usar PIN")
        }
        try {
            prompt.authenticate(infoBuilder.build())
        } catch (e: Exception) {
            call.reject("No se pudo abrir el diálogo de desbloqueo", "unavailable")
        }
    }

    /* ---------- PIN propio (hash salado en el Vault) ---------- */

    private fun hashPin(pin: String, salt: ByteArray, iterations: Int): ByteArray {
        val spec = PBEKeySpec(pin.toCharArray(), salt, iterations, 256)
        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
    }

    @PluginMethod
    fun setPin(call: PluginCall) {
        val pin = call.getString("pin") ?: return call.reject("pin requerido", "bad_args")
        if (!pin.matches(Regex("\\d{4,8}"))) return call.reject("PIN inválido (4-8 dígitos)", "bad_args")
        try {
            val salt = ByteArray(16).also { SecureRandom().nextBytes(it) }
            val iterations = 120_000
            val hash = hashPin(pin, salt, iterations)
            val rec = "pbkdf2:$iterations:" +
                Base64.encodeToString(salt, Base64.NO_WRAP) + ":" +
                Base64.encodeToString(hash, Base64.NO_WRAP)
            val obj = Vault.readAll(context)
            obj.put("pin", rec)
            Vault.writeAll(context, obj)
            call.resolve(JSObject().put("ok", true))
        } catch (e: Exception) {
            call.reject("No se pudo guardar el PIN", "vault")
        }
    }

    @PluginMethod
    fun hasPin(call: PluginCall) {
        try {
            call.resolve(JSObject().put("has", Vault.readAll(context).has("pin")))
        } catch (e: Exception) {
            call.reject("No se pudo leer el almacén seguro", "vault")
        }
    }

    @PluginMethod
    fun verifyPin(call: PluginCall) {
        val pin = call.getString("pin") ?: return call.reject("pin requerido", "bad_args")
        try {
            val rec = Vault.readAll(context).optString("pin", "")
            if (rec.isEmpty()) return call.reject("Sin PIN configurado", "no_pin")
            val parts = rec.split(":")
            if (parts.size != 4 || parts[0] != "pbkdf2") return call.reject("Registro de PIN inválido", "vault")
            val iterations = parts[1].toInt()
            val salt = Base64.decode(parts[2], Base64.NO_WRAP)
            val expected = Base64.decode(parts[3], Base64.NO_WRAP)
            val actual = hashPin(pin, salt, iterations)
            call.resolve(JSObject().put("ok", MessageDigest.isEqual(expected, actual)))
        } catch (e: Exception) {
            call.reject("No se pudo verificar el PIN", "vault")
        }
    }

    @PluginMethod
    fun clearPin(call: PluginCall) {
        try {
            val obj = Vault.readAll(context)
            obj.remove("pin")
            Vault.writeAll(context, obj)
            call.resolve(JSObject().put("ok", true))
        } catch (e: Exception) {
            call.reject("No se pudo borrar el PIN", "vault")
        }
    }

    /* ---------- FLAG_SECURE ---------- */

    @PluginMethod
    fun setFlagSecure(call: PluginCall) {
        val enabled = call.getBoolean("enabled") ?: true
        val act = activity ?: return call.reject("Sin actividad", "no_activity")
        val window = act.window
        // Capacitor 9 no admite @PluginMethod(mainThread = true): el metodo corre en un
        // hilo de trabajo y los flags de ventana solo se pueden tocar desde el hilo UI.
        act.runOnUiThread {
            if (enabled) {
                window.setFlags(
                    WindowManager.LayoutParams.FLAG_SECURE,
                    WindowManager.LayoutParams.FLAG_SECURE
                )
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
            }
            call.resolve(JSObject().put("ok", true))
        }
    }
}
