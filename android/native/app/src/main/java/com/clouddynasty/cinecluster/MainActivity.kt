package com.clouddynasty.cinecluster

import android.content.Intent
import android.os.Bundle
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity

class MainActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val statusText = TextView(this).apply { text = "CINECLUSTER Native Android Worker (Idle)" }
        val urlInput = EditText(this).apply { hint = "https://controller-ip:3443" }
        val secretInput = EditText(this).apply { hint = "Cluster pairing secret" }
        val pinInput = EditText(this).apply { hint = "TLS SHA-256 cert pin" }
        val consentCheck = CheckBox(this).apply {
            text = "I consent to background compute within thermal/battery safety limits"
        }
        val startBtn = Button(this).apply { text = "Start Worker" }
        val stopBtn = Button(this).apply { text = "Stop Worker" }

        startBtn.setOnClickListener {
            if (!consentCheck.isChecked) {
                statusText.text = "User consent required before background compute."
                return@setOnClickListener
            }
            val i = Intent(this, WorkerForegroundService::class.java).apply {
                putExtra("user_consent", true)
                putExtra("controller_url", urlInput.text.toString())
                putExtra("pairing_secret", secretInput.text.toString())
                putExtra("cert_pin", pinInput.text.toString())
            }
            startForegroundService(i)
            statusText.text = "Worker service started."
        }
        stopBtn.setOnClickListener {
            stopService(Intent(this, WorkerForegroundService::class.java))
            statusText.text = "Worker service stopped."
        }

        val layout = android.widget.LinearLayout(this).apply {
            orientation = android.widget.LinearLayout.VERTICAL
            setPadding(40, 40, 40, 40)
            addView(statusText)
            addView(urlInput)
            addView(secretInput)
            addView(pinInput)
            addView(consentCheck)
            addView(startBtn)
            addView(stopBtn)
        }
        setContentView(layout)
    }
}
