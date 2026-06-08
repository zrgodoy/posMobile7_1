package com.eventpos.app

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothSocket
import android.content.Context
import android.content.SharedPreferences
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import java.io.OutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.UUID

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var prefs: SharedPreferences

    private var printerMacAddress: String? = null
    private var printerName: String? = null
    private var bluetoothAdapter: BluetoothAdapter? = null

    companion object {
        private const val TAG = "EventPOS"
        private const val REQUEST_LOCATION_PERMISSION = 1001
        private val SPP_UUID = UUID.fromString("00001101-0000-0000-5347-00805F9B34FB")
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        prefs = getSharedPreferences("EventPOSPrefs", Context.MODE_PRIVATE)
        bluetoothAdapter = BluetoothAdapter.getDefaultAdapter()

        webView = findViewById(R.id.webView)
        setupWebView()

        // Tenta carregar impressora pareada no startup
        scanBondedDevicesSilent()

        // Carrega o device-check.html do assets/www
        webView.loadUrl("file:///android_asset/www/device-check.html")
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = true
            allowContentAccess = true
        }

        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                super.onPageFinished(view, url)
                Log.d(TAG, "Page loaded: $url")
            }
        }

        webView.webChromeClient = object : WebChromeClient() {}

        // Injeta a interface JavaScript com o nome "AndroidPOS"
        webView.addJavascriptInterface(WebAppInterface(), "AndroidPOS")
    }

    @SuppressLint("MissingPermission")
    private fun scanBondedDevicesSilent() {
        val adapter = bluetoothAdapter ?: return
        if (!adapter.isEnabled) return

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
            != PackageManager.PERMISSION_GRANTED
        ) return

        val bondedDevices: Set<BluetoothDevice> = adapter.bondedDevices
        for (device in bondedDevices) {
            val name = device.name ?: "Desconhecido"
            val mac = device.address ?: continue

            if (name.contains("innerPrinter", ignoreCase = true)) {
                printerMacAddress = mac
                printerName = name
                Log.d(TAG, "Impressora encontrada: $name | $mac")
                return
            }
        }

        // Fallback: primeiro dispositivo pareado
        if (bondedDevices.isNotEmpty()) {
            val first = bondedDevices.first()
            printerMacAddress = first.address
            printerName = first.name ?: "Desconhecido"
        }
    }

    // ──────────────────────────────────────────────
    // Classe interna exposta ao JavaScript
    // ──────────────────────────────────────────────
    inner class WebAppInterface {

        @JavascriptInterface
        fun getHardwareId(): String {
            return Build.SERIAL
        }

        @JavascriptInterface
        fun getConfig(): String {
            val baseUrl = prefs.getString("baseUrl", "") ?: ""
            return """{"baseUrl": "$baseUrl"}"""
        }

        @JavascriptInterface
        fun getDeviceInfo(): String {
            val version = Build.VERSION.RELEASE
            return """{"device_name": "Sunmi V2 Pro", "device_type": "android_pos", "device_os": "Android", "device_os_version": "$version"}"""
        }

        @JavascriptInterface
        fun setDeviceId(deviceId: String) {
            prefs.edit().putString("deviceId", deviceId).apply()
            Log.d(TAG, "Device ID salvo: $deviceId")
        }

        @JavascriptInterface
        fun onDeviceAuthorized(deviceId: String) {
            Log.d(TAG, "onDeviceAuthorized: $deviceId")
            runOnUiThread {
                Toast.makeText(this@MainActivity, "Aparelho Autorizado no Kotlin!", Toast.LENGTH_SHORT).show()
            }
        }

        @JavascriptInterface
        fun isWisePadConnected(): Boolean {
            // Implementacao futura - por enquanto retorna false
            return false
        }

        @JavascriptInterface
        fun getSelectedPrinter(): String {
            val mac = printerMacAddress ?: ""
            val name = printerName ?: ""
            if (mac.isEmpty()) return "null"
            return """{"name": "$name", "mac": "$mac"}"""
        }
    }

    // ──────────────────────────────────────────────
    // Verifica permissao e faz scan de dispositivos
    // (mantido para uso futuro)
    // ──────────────────────────────────────────────
    private fun checkPermissionAndScan() {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
            != PackageManager.PERMISSION_GRANTED
        ) {
            ActivityCompat.requestPermissions(
                this,
                arrayOf(Manifest.permission.ACCESS_COARSE_LOCATION),
                REQUEST_LOCATION_PERMISSION
            )
        } else {
            scanBondedDevicesSilent()
        }
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == REQUEST_LOCATION_PERMISSION) {
            if (grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                scanBondedDevicesSilent()
            } else {
                Toast.makeText(this, R.string.perm_required, Toast.LENGTH_LONG).show()
            }
        }
    }

    // ──────────────────────────────────────────────
    // Impressao Bluetooth (mantida para uso futuro)
    // ──────────────────────────────────────────────
    private fun printTestViaBluetooth() {
        val mac = printerMacAddress ?: run {
            Toast.makeText(this, "Nenhuma impressora selecionada", Toast.LENGTH_SHORT).show()
            return
        }

        val adapter = bluetoothAdapter ?: return
        if (!adapter.isEnabled) {
            Toast.makeText(this, "Ative o Bluetooth para imprimir", Toast.LENGTH_SHORT).show()
            return
        }

        Thread {
            var socket: BluetoothSocket? = null
            var outputStream: OutputStream? = null
            try {
                @SuppressLint("MissingPermission")
                val device: BluetoothDevice = adapter.getRemoteDevice(mac)
                @SuppressLint("MissingPermission")
                socket = device.createRfcommSocketToServiceRecord(SPP_UUID)
                adapter.cancelDiscovery()
                socket.connect()
                outputStream = socket.outputStream

                outputStream.write(byteArrayOf(0x1B, 0x40))
                Thread.sleep(100)

                val dateFormat = SimpleDateFormat("dd/MM/yyyy HH:mm:ss", Locale.getDefault())
                val currentDate = dateFormat.format(Date())

                outputStream.write(byteArrayOf(0x1B, 0x61, 0x01))
                outputStream.write(byteArrayOf(0x1B, 0x45, 0x01))
                outputStream.write(byteArrayOf(0x1D, 0x21, 0x11))
                outputStream.write("EVENTFLOW POS\n\n".toByteArray(Charsets.US_ASCII))
                outputStream.write(byteArrayOf(0x1D, 0x21, 0x00))
                outputStream.write(byteArrayOf(0x1B, 0x61, 0x00))
                outputStream.write("Teste de Impressao: OK\n".toByteArray(Charsets.US_ASCII))
                outputStream.write("Status: Conectado via Bluetooth\n".toByteArray(Charsets.US_ASCII))
                outputStream.write("Data: $currentDate\n".toByteArray(Charsets.US_ASCII))
                outputStream.write(byteArrayOf(0x1B, 0x45, 0x00))
                outputStream.write("\n\n\n\n".toByteArray(Charsets.US_ASCII))
                outputStream.flush()

                runOnUiThread {
                    Toast.makeText(this@MainActivity, "Impressao enviada com sucesso!", Toast.LENGTH_SHORT).show()
                }
            } catch (e: Exception) {
                runOnUiThread {
                    Toast.makeText(this@MainActivity, "Erro na conexao Bluetooth: ${e.message}", Toast.LENGTH_LONG).show()
                }
            } finally {
                try { outputStream?.close() } catch (_: Exception) {}
                try { socket?.close() } catch (_: Exception) {}
            }
        }.start()
    }
}