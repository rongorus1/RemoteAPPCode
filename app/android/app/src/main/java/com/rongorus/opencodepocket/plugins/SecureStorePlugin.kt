package com.rongorus.opencodepocket.plugins

import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Vault — fichero cifrado propio con clave AES-256-GCM custodiada en AndroidKeyStore
 * (hardware-backed / StrongBox si el dispositivo lo soporta).
 *
 * Formato de ocp_vault.bin: [12 bytes IV][ciphertext+tag GCM] de un JSON UTF-8.
 * IV nuevo en cada escritura; escritura atómica (tmp + rename).
 * Nunca texto plano en disco, nunca logs. Si el vault no se puede descifrar,
 * se rechaza la operación: JAMÁS hay fallback en claro.
 *
 * Se eligió fichero cifrado propio (permitido por la spec) en vez de
 * EncryptedSharedPreferences para no añadir la dependencia androidx.security
 * (deprecated) y mantener el control del formato.
 */
internal object Vault {
    private const val ALIAS = "ocp_master_key"
    private const val FILE = "ocp_vault.bin"
    private const val TRANSFORM = "AES/GCM/NoPadding"

    private fun buildSpec(strongBox: Boolean): KeyGenParameterSpec {
        val b = KeyGenParameterSpec.Builder(
            ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(false) // la app debe poder leer en segundo plano
            .setRandomizedEncryptionRequired(true)
        if (strongBox) b.setIsStrongBoxBacked(true)
        return b.build()
    }

    private fun key(context: Context): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        val strongBox = Build.VERSION.SDK_INT >= 28 &&
            context.packageManager.hasSystemFeature(PackageManager.FEATURE_STRONGBOX_KEYSTORE)
        if (strongBox) {
            try {
                gen.init(buildSpec(true))
                return gen.generateKey()
            } catch (e: Exception) {
                // StrongBox no disponible en la práctica: caer a TEE normal
            }
        }
        gen.init(buildSpec(false))
        return gen.generateKey()
    }

    @Synchronized
    fun readAll(context: Context): JSONObject {
        val f = File(context.filesDir, FILE)
        if (!f.exists()) return JSONObject()
        val bytes = f.readBytes()
        if (bytes.size < 13) throw IllegalStateException("vault corrupto")
        val iv = bytes.copyOfRange(0, 12)
        val ct = bytes.copyOfRange(12, bytes.size)
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.DECRYPT_MODE, key(context), GCMParameterSpec(128, iv))
        return JSONObject(String(cipher.doFinal(ct), Charsets.UTF_8))
    }

    @Synchronized
    fun writeAll(context: Context, obj: JSONObject) {
        val cipher = Cipher.getInstance(TRANSFORM)
        cipher.init(Cipher.ENCRYPT_MODE, key(context))
        val ct = cipher.doFinal(obj.toString().toByteArray(Charsets.UTF_8))
        val out = cipher.iv + ct
        val target = File(context.filesDir, FILE)
        val tmp = File(context.filesDir, "$FILE.tmp")
        tmp.writeBytes(out)
        if (!tmp.renameTo(target)) {
            tmp.copyTo(target, overwrite = true)
            tmp.delete()
        }
    }

    @Synchronized
    fun clear(context: Context) {
        File(context.filesDir, FILE).delete()
        File(context.filesDir, "$FILE.tmp").delete()
    }
}

/**
 * SecureStore — get/set/remove/clear de valores string en el Vault.
 * JS guarda aquí {baseUrl, mode, credential} como un único JSON ("connection")
 * y el hash salado del PIN ("pin", gestionado por AppLock).
 */
@CapacitorPlugin(name = "SecureStore")
class SecureStorePlugin : Plugin() {

    @PluginMethod
    fun get(call: PluginCall) {
        val k = call.getString("key") ?: return call.reject("key requerida", "bad_args")
        try {
            val obj = Vault.readAll(context)
            val out = JSObject()
            if (obj.has(k)) out.put("value", obj.getString(k)) else out.put("value", JSONObject.NULL)
            call.resolve(out)
        } catch (e: Exception) {
            call.reject("No se pudo leer el almacén seguro", "vault")
        }
    }

    @PluginMethod
    fun set(call: PluginCall) {
        val k = call.getString("key") ?: return call.reject("key requerida", "bad_args")
        val v = call.getString("value") ?: return call.reject("value requerido", "bad_args")
        try {
            val obj = Vault.readAll(context)
            obj.put(k, v)
            Vault.writeAll(context, obj)
            call.resolve(JSObject().put("ok", true))
        } catch (e: Exception) {
            call.reject("No se pudo guardar en el almacén seguro", "vault")
        }
    }

    @PluginMethod
    fun remove(call: PluginCall) {
        val k = call.getString("key") ?: return call.reject("key requerida", "bad_args")
        try {
            val obj = Vault.readAll(context)
            obj.remove(k)
            Vault.writeAll(context, obj)
            call.resolve(JSObject().put("ok", true))
        } catch (e: Exception) {
            call.reject("No se pudo borrar del almacén seguro", "vault")
        }
    }

    @PluginMethod
    fun clear(call: PluginCall) {
        try {
            Vault.clear(context)
            call.resolve(JSObject().put("ok", true))
        } catch (e: Exception) {
            call.reject("No se pudo borrar el almacén seguro", "vault")
        }
    }
}
