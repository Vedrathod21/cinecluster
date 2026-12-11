package com.clouddynasty.cinecluster

import org.json.JSONArray
import org.json.JSONObject
import java.net.URL
import java.security.MessageDigest
import javax.crypto.Mac
import javax.crypto.spec.SecretKeySpec
import javax.net.ssl.HttpsURLConnection

class CineClusterClient(
    private val baseUrl: String,
    private val expectedCertSha256: String?
) {
    fun hmacProof(secret: String, name: String, ts: Long, nonce: String): String {
        val msg = "register:$name:$ts:$nonce"
        val mac = Mac.getInstance("HmacSHA256")
        mac.init(SecretKeySpec(secret.toByteArray(Charsets.UTF_8), "HmacSHA256"))
        return mac.doFinal(msg.toByteArray(Charsets.UTF_8)).joinToString("") { "%02x".format(it) }
    }

    fun postJson(path: String, body: JSONObject, bearerToken: String? = null): JSONObject {
        val conn = URL(baseUrl.trimEnd('/') + path).openConnection() as HttpsURLConnection
        conn.requestMethod = "POST"
        conn.connectTimeout = 10_000
        conn.readTimeout = 30_000
        conn.doOutput = true
        conn.setRequestProperty("Content-Type", "application/json")
        if (bearerToken != null) {
            conn.setRequestProperty("Authorization", "Bearer $bearerToken")
        }
        conn.connect()
        if (!expectedCertSha256.isNullOrBlank()) {
            val peerCert = conn.serverCertificates.firstOrNull()
                ?: throw SecurityException("Missing peer TLS certificate")
            val digest = MessageDigest.getInstance("SHA-256").digest(peerCert.encoded)
            val hex = digest.joinToString("") { "%02x".format(it) }
            if (!hex.equals(expectedCertSha256.replace(":", ""), ignoreCase = true)) {
                throw SecurityException("TLS certificate pin mismatch")
            }
        }
        conn.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        val code = conn.responseCode
        val stream = if (code < 400) conn.inputStream else conn.errorStream
        val text = stream.bufferedReader().readText()
        if (code >= 400) throw IllegalStateException("HTTP $code: $text")
        return JSONObject(text)
    }

    fun register(name: String, secret: String, cores: Int, ramMb: Long, telemetry: JSONObject): JSONObject {
        val ts = System.currentTimeMillis() / 1000L
        val nonce = java.util.UUID.randomUUID().toString().replace("-", "")
        val proof = hmacProof(secret, name, ts, nonce)
        val payload = JSONObject()
            .put("name", name)
            .put("ts", ts)
            .put("nonce", nonce)
            .put("proof", proof)
            .put("platform", "android-native")
            .put("resources", JSONObject()
                .put("cpu", JSONObject().put("cores", cores))
                .put("ram_mb", JSONObject().put("total", ramMb)))
            .put("backends", JSONArray().put("onnx").put("procedural"))
            .put("telemetry", telemetry)
        return postJson("/api/register", payload)
    }
}
