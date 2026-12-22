package app.fantasyflix.tv.bridge

import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.net.Inet4Address
import java.net.InetSocketAddress
import java.net.NetworkInterface
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.Executors

/**
 * LAN HTTP server for cross-device "Continue Watching Here" — the Android TV
 * port of the server in Flix_Win/electron/main.ts (port 47847).
 *
 *   GET  /continuity/ping      -> {"ok":true,"deviceId":..,"deviceName":..}
 *   GET  /continuity/status    -> current playback state JSON
 *   POST /continuity/transfer  -> body {byName}; notifies the renderer
 *   OPTIONS *                  -> 204 (CORS preflight)
 *
 * Plain ServerSocket on background threads, no dependencies. It is a process
 * singleton so an Activity re-creation can't try to bind the port twice; the
 * bridge just re-points [onTransfer] at its current WebView.
 *
 * Like the desktop server it is unauthenticated and bound to 0.0.0.0 — it only
 * exposes the small playback-state object and a "stop playing here" signal, and
 * is only running while this device is linked to a device group.
 */
object ContinuityServer {

    const val PORT = 47847
    private const val MAX_BODY = 8 * 1024
    private const val MAX_HEADER_LINE = 8 * 1024
    private const val SOCKET_TIMEOUT_MS = 3000

    /** Invoked (off the main thread) when another device POSTs /continuity/transfer. */
    @Volatile var onTransfer: ((byName: String?) -> Unit)? = null

    private val lock = Any()
    private var serverSocket: ServerSocket? = null
    private var acceptThread: Thread? = null
    private val workers = Executors.newCachedThreadPool { r ->
        Thread(r, "continuity-http").apply { isDaemon = true }
    }

    // Mirrors the desktop defaults.
    private var playbackState = JSONObject().apply {
        put("isPlaying", false)
        put("activeDeviceId", JSONObject.NULL)
        put("activeDeviceName", JSONObject.NULL)
        put("updatedAt", 0)
    }
    private var lanDeviceId: String? = null
    private var lanDeviceName: String? = null

    // ── Control (called from the JS bridge) ──────────────────────────────────

    /** Shallow-merge `json` into the served playback state (ipc 'continuity:update-state'). */
    fun updateState(json: String) {
        val patch = try { JSONObject(json) } catch (_: Exception) { return }
        synchronized(lock) {
            val keys = patch.keys()
            while (keys.hasNext()) {
                val k = keys.next()
                playbackState.put(k, patch.get(k))
            }
        }
    }

    /** Start/stop the server (ipc 'continuity:set-active'). */
    fun setActive(active: Boolean, deviceId: String?, deviceName: String?) {
        if (active) {
            synchronized(lock) {
                lanDeviceId = deviceId
                lanDeviceName = deviceName
            }
            start()
        } else {
            stop()
        }
    }

    private fun start() {
        synchronized(lock) {
            if (serverSocket != null) return
            try {
                val ss = ServerSocket().apply {
                    reuseAddress = true
                    bind(InetSocketAddress(PORT)) // 0.0.0.0
                }
                serverSocket = ss
                acceptThread = Thread({ acceptLoop(ss) }, "continuity-accept").apply {
                    isDaemon = true
                    start()
                }
                android.util.Log.i("Continuity", "LAN server listening on port $PORT")
            } catch (e: Exception) {
                // EADDRINUSE etc. — same as desktop: log and run without the LAN fast-path.
                android.util.Log.w("Continuity", "LAN server disabled: ${e.message}")
                serverSocket = null
            }
        }
    }

    private fun stop() {
        synchronized(lock) {
            try { serverSocket?.close() } catch (_: Exception) {}
            serverSocket = null
            acceptThread = null
        }
    }

    // ── Server loop ──────────────────────────────────────────────────────────

    private fun acceptLoop(ss: ServerSocket) {
        while (!ss.isClosed) {
            try {
                val client = ss.accept()
                workers.execute { handle(client) }
            } catch (_: Exception) {
                if (ss.isClosed) break
            }
        }
    }

    private class Request(val method: String, val path: String, val body: String)

    private fun handle(socket: Socket) {
        socket.use { s ->
            try {
                s.soTimeout = SOCKET_TIMEOUT_MS
                val req = readRequest(BufferedInputStream(s.getInputStream())) ?: return
                val out = s.getOutputStream()
                route(req, out)
                out.flush()
            } catch (_: Exception) {
                // malformed / timed-out client — drop it
            }
        }
    }

    private fun route(req: Request, out: java.io.OutputStream) {
        if (req.method == "OPTIONS") {
            write(out, 204, null)
            return
        }
        when (req.path) {
            "/continuity/ping" -> {
                val body = JSONObject().apply {
                    put("ok", true)
                    put("deviceId", synchronized(lock) { lanDeviceId } ?: JSONObject.NULL)
                    put("deviceName", synchronized(lock) { lanDeviceName } ?: JSONObject.NULL)
                }
                write(out, 200, body.toString())
            }
            "/continuity/status" -> {
                val snapshot = synchronized(lock) { playbackState.toString() }
                write(out, 200, snapshot)
            }
            "/continuity/transfer" -> {
                if (req.method != "POST") {
                    write(out, 404, """{"error":"not found"}""")
                    return
                }
                val byName = try {
                    if (req.body.isNotEmpty()) JSONObject(req.body).let { o ->
                        // optString() turns JSON null into the text "null".
                        if (o.isNull("byName")) null else o.optString("byName", "").takeIf { it.isNotEmpty() }
                    } else null
                } catch (_: Exception) { null }
                try { onTransfer?.invoke(byName) } catch (_: Exception) {}
                write(out, 200, """{"ok":true}""")
            }
            else -> write(out, 404, """{"error":"not found"}""")
        }
    }

    // ── Minimal HTTP/1.1 ─────────────────────────────────────────────────────

    private fun readLine(input: BufferedInputStream): String? {
        val buf = ByteArrayOutputStream()
        while (true) {
            val b = input.read()
            if (b < 0) return if (buf.size() == 0) null else buf.toString("ISO-8859-1")
            if (b == '\n'.code) break
            if (b != '\r'.code) buf.write(b)
            if (buf.size() > MAX_HEADER_LINE) return null
        }
        return buf.toString("ISO-8859-1")
    }

    private fun readRequest(input: BufferedInputStream): Request? {
        val requestLine = readLine(input) ?: return null
        val parts = requestLine.split(' ')
        if (parts.size < 2) return null
        val method = parts[0].uppercase()
        val path = parts[1].substringBefore('?')

        var contentLength = 0
        var headerCount = 0
        while (true) {
            val line = readLine(input) ?: return null
            if (line.isEmpty()) break
            if (++headerCount > 64) return null
            val idx = line.indexOf(':')
            if (idx > 0 && line.substring(0, idx).trim().equals("content-length", ignoreCase = true)) {
                contentLength = line.substring(idx + 1).trim().toIntOrNull() ?: 0
            }
        }

        var body = ""
        if (contentLength > 0) {
            val n = minOf(contentLength, MAX_BODY)
            val bytes = ByteArray(n)
            var read = 0
            while (read < n) {
                val r = input.read(bytes, read, n - read)
                if (r < 0) break
                read += r
            }
            body = String(bytes, 0, read, Charsets.UTF_8)
        }
        return Request(method, path, body)
    }

    private fun write(out: java.io.OutputStream, status: Int, json: String?) {
        val reason = when (status) { 200 -> "OK"; 204 -> "No Content"; 404 -> "Not Found"; else -> "OK" }
        val payload = (json ?: "").toByteArray(Charsets.UTF_8)
        val head = StringBuilder()
            .append("HTTP/1.1 $status $reason\r\n")
            .append("Access-Control-Allow-Origin: *\r\n")
            .append("Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n")
            .append("Access-Control-Allow-Headers: Content-Type\r\n")
            // Chrome Private Network Access preflight (public page -> LAN device)
            .append("Access-Control-Allow-Private-Network: true\r\n")
            .append("Content-Type: application/json\r\n")
            .append("Cache-Control: no-cache, no-store, must-revalidate\r\n")
            .append("Pragma: no-cache\r\n")
            .append("Expires: 0\r\n")
            .append("Content-Length: ${if (status == 204) 0 else payload.size}\r\n")
            .append("Connection: close\r\n\r\n")
            .toString()
            .toByteArray(Charsets.ISO_8859_1)
        out.write(head)
        if (status != 204) out.write(payload)
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    /** First non-loopback site-local IPv4 address (what `os.networkInterfaces()` gave the desktop). */
    fun localIpv4(): String? {
        return try {
            NetworkInterface.getNetworkInterfaces().toList()
                .filter { it.isUp && !it.isLoopback }
                .sortedBy { if (it.name.startsWith("wlan") || it.name.startsWith("eth")) 0 else 1 }
                .flatMap { it.inetAddresses.toList() }
                .firstOrNull { it is Inet4Address && !it.isLoopbackAddress && it.isSiteLocalAddress }
                ?.hostAddress
        } catch (_: Exception) {
            null
        }
    }
}
