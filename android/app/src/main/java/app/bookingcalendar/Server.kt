package app.bookingcalendar

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.security.GeneralSecurityException
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

class SignedOutException : Exception("signed out")
class BadCredentialsException : Exception("credentials")

/**
 * Supabase 로그인과 조회. 로그인 갱신은 이 객체 한 곳에서만 하므로
 * 앱 화면과 위젯이 동시에 갱신해 로그인이 풀리는 일이 없다.
 */
object Server {
    private const val PREFS = "session"
    private const val KEY_ALIAS = "session-key"
    private const val EARLY_MS = 60_000L

    private class Reply(val code: Int, val body: String)

    private fun request(
        method: String,
        path: String,
        token: String? = null,
        body: JSONObject? = null,
        readTimeout: Int = 12_000,
    ): Reply {
        val connection = URL(BuildConfig.SUPABASE_URL + path).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = 8_000
            connection.readTimeout = readTimeout
            connection.instanceFollowRedirects = false
            connection.useCaches = false
            connection.setRequestProperty("apikey", BuildConfig.PUBLISHABLE_KEY)
            if (token != null) connection.setRequestProperty("Authorization", "Bearer $token")
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            val code = connection.responseCode
            val stream = if (code < 400) connection.inputStream else connection.errorStream
            return Reply(code, stream?.bufferedReader()?.use { it.readText() }.orEmpty())
        } finally {
            connection.disconnect()
        }
    }

    /* ---------- 로그인 ---------- */

    fun signedIn(context: Context): Boolean = loadSession(context) != null

    @Synchronized
    fun login(context: Context, email: String, password: String) {
        val body = JSONObject().put("email", email).put("password", password)
        val reply = request("POST", "/auth/v1/token?grant_type=password", body = body)
        when {
            reply.code == 200 -> saveSession(context, JSONObject(reply.body))
            reply.code == 400 && errorCode(reply) == "invalid_credentials" -> throw BadCredentialsException()
            else -> throw IOException("login ${reply.code}")
        }
    }

    @Synchronized
    fun logout(context: Context) {
        val session = loadSession(context)
        clearSession(context)
        if (session != null) {
            runCatching { request("POST", "/auth/v1/logout?scope=local", session.getString("access_token"), JSONObject()) }
        }
    }

    @Synchronized
    fun accessToken(context: Context): String {
        val session = loadSession(context) ?: throw SignedOutException()
        if (session.getLong("expires_ms") - EARLY_MS > System.currentTimeMillis()) return session.getString("access_token")

        val body = JSONObject().put("refresh_token", session.getString("refresh_token"))
        val reply = request("POST", "/auth/v1/token?grant_type=refresh_token", body = body)
        if (reply.code == 200) return saveSession(context, JSONObject(reply.body))

        // 서버가 로그인을 명확히 거부했을 때만 지운다. 서버 중지나 통신 오류로 로그아웃되면 안 된다.
        val code = errorCode(reply)
        if (reply.code in 400..403 && listOf("refresh_token_", "session_", "user_").any(code::startsWith)) {
            clearSession(context)
            throw SignedOutException()
        }
        throw IOException("refresh ${reply.code}")
    }

    private fun errorCode(reply: Reply): String = try {
        JSONObject(reply.body).optString("error_code")
    } catch (_: JSONException) {
        ""
    }

    /* ---------- 조회 ---------- */

    fun sync(context: Context) {
        val reply = request("POST", "/functions/v1/sync", accessToken(context), JSONObject(), readTimeout = 25_000)
        if (reply.code != 200) throw IOException("sync ${reply.code}")
    }

    fun rows(context: Context, pathAndQuery: String): JSONArray {
        val reply = request("GET", "/rest/v1/$pathAndQuery", accessToken(context))
        if (reply.code != 200) throw IOException("rows ${reply.code}")
        return JSONArray(reply.body)
    }

    /* ---------- 암호화 보관 ---------- */

    private fun prefs(context: Context) = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        val spec = KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").apply { init(spec) }.generateKey()
    }

    private fun saveSession(context: Context, reply: JSONObject): String {
        val token = reply.getString("access_token")
        val plain = JSONObject()
            .put("access_token", token)
            .put("refresh_token", reply.getString("refresh_token"))
            .put("expires_ms", System.currentTimeMillis() + reply.getLong("expires_in") * 1000)
        val cipher = Cipher.getInstance("AES/GCM/NoPadding").apply { init(Cipher.ENCRYPT_MODE, key()) }
        val sealed = cipher.iv + cipher.doFinal(plain.toString().toByteArray())
        prefs(context).edit().putString("sealed", Base64.encodeToString(sealed, Base64.NO_WRAP)).commit()
        return token
    }

    private fun loadSession(context: Context): JSONObject? {
        val sealed = prefs(context).getString("sealed", null) ?: return null
        return try {
            val bytes = Base64.decode(sealed, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, 12))
            JSONObject(String(cipher.doFinal(bytes, 12, bytes.size - 12)))
        } catch (_: GeneralSecurityException) {
            // 기기 잠금 초기화 등으로 열쇠가 바뀌면 다시 로그인하게 한다.
            clearSession(context)
            null
        }
    }

    private fun clearSession(context: Context) {
        prefs(context).edit().clear().commit()
    }
}
