package com.overforge.lifeos

import android.content.Context
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import org.json.JSONObject
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Android Keystore-backed hardware-encrypted credential vault.
 */
object LifeOsSecureVault {

    private const val TAG = "LifeOsSecureVault"
    private const val ANDROID_KEYSTORE = "AndroidKeyStore"
    private const val KEY_ALIAS = "lifeos_auth_key"
    private const val PREFS_NAME = "lifeos_secure_vault"
    private const val KEY_ENCRYPTED_DATA = "enc_session_payload"
    private const val KEY_IV = "enc_session_iv"
    private const val GCM_TAG_LENGTH = 128
    private const val TRANSFORMATION = "AES/GCM/NoPadding"

    data class ActiveSession(
        val token: String,
        val userId: String,
        val expiresAtMs: Long,
        val deviceBindingId: String
    ) {
        val isExpired: Boolean
            get() = expiresAtMs <= System.currentTimeMillis()
    }

    private fun getOrCreateSecretKey(): SecretKey {
        val keyStore = KeyStore.getInstance(ANDROID_KEYSTORE).apply { load(null) }

        if (keyStore.containsAlias(KEY_ALIAS)) {
            val keyEntry = keyStore.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry
            if (keyEntry != null) {
                return keyEntry.secretKey
            }
        }

        val keyGenerator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, ANDROID_KEYSTORE)
        val spec = KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()

        keyGenerator.init(spec)
        return keyGenerator.generateKey()
    }

    @Synchronized
    fun storeSession(
        context: Context,
        token: String,
        userId: String,
        expiresAtMs: Long,
        deviceBindingId: String
    ): Boolean {
        return try {
            val secretKey = getOrCreateSecretKey()
            val cipher = Cipher.getInstance(TRANSFORMATION)
            cipher.init(Cipher.ENCRYPT_MODE, secretKey)
            val iv = cipher.iv

            val payload = JSONObject().apply {
                put("token", token)
                put("userId", userId)
                put("expiresAtMs", expiresAtMs)
                put("deviceBindingId", deviceBindingId)
            }.toString()

            val ciphertext = cipher.doFinal(payload.toByteArray(Charsets.UTF_8))

            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit()
                .putString(KEY_ENCRYPTED_DATA, Base64.encodeToString(ciphertext, Base64.NO_WRAP))
                .putString(KEY_IV, Base64.encodeToString(iv, Base64.NO_WRAP))
                .commit()

            if (BuildConfig.DEBUG) {
                Log.d(TAG, "Session stored in Android Keystore vault")
            }
            true
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to store session in Keystore vault", t)
            false
        }
    }

    @Synchronized
    fun getActiveSession(context: Context): ActiveSession? {
        return try {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            val encDataB64 = prefs.getString(KEY_ENCRYPTED_DATA, null) ?: return null
            val ivB64 = prefs.getString(KEY_IV, null) ?: return null

            val ciphertext = Base64.decode(encDataB64, Base64.NO_WRAP)
            val iv = Base64.decode(ivB64, Base64.NO_WRAP)

            val secretKey = getOrCreateSecretKey()
            val cipher = Cipher.getInstance(TRANSFORMATION)
            val spec = GCMParameterSpec(GCM_TAG_LENGTH, iv)
            cipher.init(Cipher.DECRYPT_MODE, secretKey, spec)

            val plaintext = cipher.doFinal(ciphertext)
            val json = JSONObject(String(plaintext, Charsets.UTF_8))

            val token = json.getString("token")
            val userId = json.getString("userId")
            val expiresAtMs = json.getLong("expiresAtMs")
            val deviceBindingId = json.optString("deviceBindingId", "")

            if (expiresAtMs <= System.currentTimeMillis()) {
                return null
            }

            val currentDeviceId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
            if (deviceBindingId.isNotEmpty() && deviceBindingId != currentDeviceId) {
                Log.w(TAG, "Device binding mismatch in Keystore vault; session rejected.")
                return null
            }

            ActiveSession(token, userId, expiresAtMs, deviceBindingId)
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to decrypt active session from Keystore vault", t)
            null
        }
    }

    @Synchronized
    fun clearSession(context: Context): Boolean {
        return try {
            val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
            prefs.edit().clear().commit()
            true
        } catch (t: Throwable) {
            Log.e(TAG, "Failed to clear session from vault", t)
            false
        }
    }
}
