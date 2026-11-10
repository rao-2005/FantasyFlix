package app.fantasyflix.tv.bridge

import android.content.Context
import android.os.PowerManager
import android.os.StatFs
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import okhttp3.Call
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.util.concurrent.Callable
import java.util.concurrent.CancellationException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutionException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong

/**
 * Native offline-download engine for the TV app — the Android counterpart of
 * Flix_Win/electron/ipc/downloadManager.ts (ffmpeg is not available on Android).
 *
 * Formats
 *  - Direct files (.mp4/.mkv/.webm): streamed straight to `<downloads>/<name>.<ext>`.
 *  - HLS (.m3u8): NOT remuxed. Every segment (plus AES-128 key / fMP4 init map /
 *    one default audio rendition) is saved into `<downloads>/<name>/` together with a
 *    rewritten, fully-local VOD playlist `index.m3u8`. The web player already plays any
 *    `.m3u8` through hls.js, so offline playback keeps seeking, audio tracks and
 *    encryption with zero transcoding and zero native codec dependencies.
 *
 * Offline playback: [serve] exposes the downloads directory to the WebView at
 * `https://appassets.androidplatform.net/downloads/<relative path>` with HTTP Range
 * support (required for `<video>` seeking). web-shim/tv-downloads.js maps the
 * `file://<abs path>` URLs the renderer builds onto that origin.
 *
 * JS contract (mirrors electron/preload.ts `downloadAPI`):
 *  - [start] returns immediately; progress goes out on channel `download:progress`
 *    ({key,status,progress,downloadedBytes,totalBytes,speed,providerName,localPath?,
 *    subtitlePath?,error?}) and the final result on `download:result`
 *    ({key,success,localPath?,error?}) — the shim resolves the JS promise from it.
 */
class DownloadBridge(
    private val context: Context,
    /** Deliver an event to the web layer; payload must be a valid JS literal (JSON). */
    private val emit: (channel: String, payload: String) -> Unit
) {

    private class CancelledException : IOException("Download cancelled")

    private class Job(val key: String) {
        @Volatile var cancelled = false
        val calls: MutableSet<Call> = ConcurrentHashMap.newKeySet()
        @Volatile var pool: ExecutorService? = null
        /** File or folder to remove if the job is cancelled / fails. */
        @Volatile var partial: File? = null

        fun cancel() {
            cancelled = true
            calls.forEach { runCatching { it.cancel() } }
            pool?.shutdownNow()
        }
    }

    private class Params(
        val key: String,
        val title: String,
        val streamUrl: String,
        val subtitleUrl: String?,
        val referer: String,
        val filename: String?,
        val providerName: String
    )

    private class Fetch(val url: String, val file: File)

    private class Rewritten(val text: String, val fetches: List<Fetch>)

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .retryOnConnectionFailure(true)
        .build()

    private val jobs = ConcurrentHashMap<String, Job>()
    private val runner: ExecutorService = Executors.newCachedThreadPool()
    private val activeCount = AtomicInteger(0)
    private var wakeLock: PowerManager.WakeLock? = null

    // ── JS-facing API ─────────────────────────────────────────────────────────

    /** Begin a download. Returns right away with {"accepted":true} or an error result. */
    fun start(paramsJson: String): String {
        val p = try {
            parseParams(paramsJson)
        } catch (e: Exception) {
            return JSONObject().put("success", false)
                .put("error", e.message ?: "Invalid download request").toString()
        }

        // Same key already running → replace it (matches Electron behaviour).
        jobs.remove(p.key)?.cancel()
        val job = Job(p.key)
        jobs[p.key] = job
        runner.execute { run(job, p) }
        return JSONObject().put("accepted", true).toString()
    }

    fun cancel(key: String): String {
        val job = jobs.remove(key)
        return if (job != null) {
            job.cancel()
            JSONObject().put("success", true).toString()
        } else {
            JSONObject().put("success", false).put("error", "No active download found").toString()
        }
    }

    fun getDir(): String = downloadsDir(context).absolutePath

    fun checkExists(path: String): Boolean {
        val f = resolveInside(path) ?: return false
        return f.exists()
    }

    fun deleteFile(path: String): String {
        val f = resolveInside(path)
            ?: return JSONObject().put("success", false).put("error", "Path outside downloads").toString()
        return try {
            val root = downloadsDir(context).canonicalFile
            // HLS downloads live in their own folder (…/<name>/index.m3u8): remove all of it.
            val target = if (f.name == "index.m3u8" && f.parentFile != null && f.parentFile != root) {
                f.parentFile!!
            } else {
                f
            }
            if (target.isDirectory) target.deleteRecursively() else target.delete()
            // Sibling subtitle files of a direct download.
            if (target.isFile || !target.exists()) {
                val base = target.name.substringBeforeLast('.', target.name)
                for (ext in listOf("vtt", "srt")) {
                    File(target.parentFile ?: root, "$base.$ext").delete()
                }
            }
            JSONObject().put("success", true).toString()
        } catch (e: Exception) {
            JSONObject().put("success", false).put("error", e.message ?: "Delete failed").toString()
        }
    }

    // ── Core job runner ───────────────────────────────────────────────────────

    private fun run(job: Job, p: Params) {
        acquireWake()
        try {
            emitProgress(p.key) { put("status", "downloading"); put("progress", 0); put("providerName", p.providerName) }

            val dir = downloadsDir(context)
            val safe = sanitize(p.filename?.takeIf { it.isNotBlank() } ?: p.title)
            val isHls = looksLikeHls(p.streamUrl) || sniffHls(job, p)

            val localPath: File
            var subtitlePath: File? = null

            if (isHls) {
                val folder = File(dir, safe)
                if (folder.exists()) folder.deleteRecursively()
                if (!folder.mkdirs()) throw IOException("Cannot create download folder")
                job.partial = folder
                downloadHls(job, p, folder)
                localPath = File(folder, "index.m3u8")
                p.subtitleUrl?.let { subtitlePath = downloadSubtitle(job, it, folder, "subtitle") }
            } else {
                val ext = Regex("""\.(mp4|mkv|webm)""").find(p.streamUrl)?.groupValues?.get(1) ?: "mp4"
                val out = File(dir, "$safe.$ext")
                job.partial = out
                downloadDirect(job, p, out)
                localPath = out
                p.subtitleUrl?.let { subtitlePath = downloadSubtitle(job, it, dir, safe) }
            }

            if (job.cancelled) throw CancelledException()

            emitProgress(p.key) {
                put("status", "completed")
                put("progress", 100)
                put("localPath", localPath.absolutePath)
                put("subtitlePath", subtitlePath?.absolutePath ?: JSONObject.NULL)
                put("providerName", p.providerName)
            }
            emitResult(p.key, true, localPath.absolutePath, null)
        } catch (e: Exception) {
            val cancelled = job.cancelled || e is CancelledException || e is CancellationException ||
                (e is ExecutionException && e.cause is CancelledException) ||
                e is InterruptedException
            // If a newer job with the same key replaced us, it owns the same output path:
            // leave cleanup to it so we don't delete its fresh files.
            val superseded = jobs[p.key].let { it != null && it !== job }
            if (superseded) return // the replacement job reports on this key from now on
            job.partial?.let { runCatching { if (it.isDirectory) it.deleteRecursively() else it.delete() } }
            if (cancelled) {
                emitProgress(p.key) { put("status", "cancelled"); put("progress", 0) }
                emitResult(p.key, false, null, "Download cancelled")
            } else {
                val msg = e.message ?: e.javaClass.simpleName
                android.util.Log.e(TAG, "Download failed for ${p.key}: $msg", e)
                emitProgress(p.key) { put("status", "error"); put("error", msg) }
                emitResult(p.key, false, null, msg)
            }
        } finally {
            jobs.remove(p.key, job)
            releaseWake()
        }
    }

    // ── Direct file download ──────────────────────────────────────────────────

    private fun downloadDirect(job: Job, p: Params, out: File) {
        val call = newCall(job, p.streamUrl, p.referer)
        call.execute().use { resp ->
            if (!resp.isSuccessful) throw IOException("HTTP ${resp.code}")
            val body = resp.body ?: throw IOException("Empty response")
            val total = body.contentLength().coerceAtLeast(0L)
            ensureSpace(out.parentFile ?: downloadsDir(context), total)

            val smooth = SpeedSmoother()
            var downloaded = 0L
            var lastEmit = 0L
            val buf = ByteArray(256 * 1024)
            body.byteStream().use { input ->
                out.outputStream().buffered(1024 * 1024).use { output ->
                    while (true) {
                        if (job.cancelled) throw CancelledException()
                        val n = input.read(buf)
                        if (n < 0) break
                        output.write(buf, 0, n)
                        downloaded += n
                        val now = System.currentTimeMillis()
                        if (now - lastEmit >= 500) {
                            lastEmit = now
                            val progress = if (total > 0) downloaded * 100.0 / total else 0.0
                            val speed = smooth.update(downloaded)
                            val dl = downloaded
                            emitProgress(p.key) {
                                put("status", "downloading")
                                put("progress", minOf(progress, 99.0))
                                put("downloadedBytes", dl)
                                put("totalBytes", total)
                                put("speed", speed)
                                put("providerName", p.providerName)
                            }
                        }
                    }
                }
            }
        }
        job.calls.clear()
    }

    // ── HLS download (segments + local playlist) ──────────────────────────────

    private fun downloadHls(job: Job, p: Params, folder: File) {
        val rootText = fetchText(job, p.streamUrl, p.referer)

        var videoUrl = p.streamUrl
        var videoText = rootText
        var audioUrl: String? = null
        var masterStreamInf: Map<String, String>? = null
        var audioMedia: Map<String, String>? = null

        if (rootText.contains("#EXT-X-STREAM-INF")) {
            val (variant, variantUri) = pickVariant(rootText)
                ?: throw IOException("HLS master playlist has no variants")
            videoUrl = resolve(p.streamUrl, variantUri)
            videoText = fetchText(job, videoUrl, p.referer)
            masterStreamInf = variant

            // Separate audio rendition (video-only variants referencing an AUDIO group).
            val group = unq(variant["AUDIO"])
            if (group != null) {
                val media = pickAudioMedia(rootText, group)
                val uri = media?.get("URI")?.let { unq(it) }
                if (media != null && !uri.isNullOrEmpty()) {
                    audioUrl = resolve(p.streamUrl, uri)
                    audioMedia = media
                }
            }
        }

        val videoRw = rewritePlaylist(videoText, videoUrl, "v_", folder)
        val audioRw = audioUrl?.let {
            rewritePlaylist(fetchText(job, it, p.referer), it, "a_", folder)
        }

        val all = ArrayList<Fetch>(videoRw.fetches.size + (audioRw?.fetches?.size ?: 0))
        all.addAll(videoRw.fetches)
        audioRw?.let { all.addAll(it.fetches) }
        if (all.isEmpty()) throw IOException("HLS playlist contains no segments")

        fetchAll(job, p, all)

        // Write local playlists last so a half-finished folder is never "playable".
        if (audioRw != null) {
            File(folder, "video.m3u8").writeText(videoRw.text)
            File(folder, "audio.m3u8").writeText(audioRw.text)
            File(folder, "index.m3u8").writeText(buildLocalMaster(masterStreamInf, audioMedia))
        } else {
            File(folder, "index.m3u8").writeText(videoRw.text)
        }
    }

    /** Download all items concurrently, emitting aggregate progress. */
    private fun fetchAll(job: Job, p: Params, items: List<Fetch>) {
        val pool = Executors.newFixedThreadPool(HLS_PARALLEL)
        job.pool = pool
        val bytes = AtomicLong(0)
        val done = AtomicInteger(0)
        val total = items.size
        val lastEmit = AtomicLong(0)
        val smooth = SpeedSmoother()
        var lockedTotal = 0L

        fun report(force: Boolean) {
            val now = System.currentTimeMillis()
            val prev = lastEmit.get()
            if (!force && (now - prev < 500 || !lastEmit.compareAndSet(prev, now))) return
            val progress = minOf(done.get() * 100.0 / total, 99.0)
            val dl = bytes.get()
            synchronized(smooth) {
                if (progress > 5 && dl > 0 && lockedTotal == 0L) {
                    lockedTotal = (dl / (progress / 100.0)).toLong()
                }
                val speed = smooth.update(dl)
                val locked = lockedTotal
                emitProgress(p.key) {
                    put("status", "downloading")
                    put("progress", progress)
                    put("downloadedBytes", dl)
                    put("totalBytes", locked)
                    put("speed", speed)
                    put("providerName", p.providerName)
                }
            }
        }

        try {
            val futures = items.map { item ->
                pool.submit(Callable {
                    fetchToFile(job, item, p.referer, bytes)
                    done.incrementAndGet()
                    report(false)
                })
            }
            try {
                futures.forEach { it.get() }
            } catch (e: ExecutionException) {
                // One segment failed for good: abort the remaining workers.
                pool.shutdownNow()
                job.calls.forEach { runCatching { it.cancel() } }
                throw (e.cause ?: e)
            }
        } finally {
            pool.shutdown()
            job.pool = null
        }
    }

    private fun fetchToFile(job: Job, item: Fetch, referer: String, bytes: AtomicLong) {
        var last: Exception? = null
        for (attempt in 0 until RETRIES) {
            if (job.cancelled) throw CancelledException()
            var got = 0L
            var call: Call? = null
            try {
                call = newCall(job, item.url, referer)
                val tmp = File(item.file.parentFile, item.file.name + ".part")
                call.execute().use { resp ->
                    if (!resp.isSuccessful) throw IOException("HTTP ${resp.code} for ${item.file.name}")
                    val body = resp.body ?: throw IOException("Empty segment")
                    body.byteStream().use { input ->
                        tmp.outputStream().use { output ->
                            val buf = ByteArray(64 * 1024)
                            while (true) {
                                if (job.cancelled) throw CancelledException()
                                val n = input.read(buf)
                                if (n < 0) break
                                output.write(buf, 0, n)
                                got += n
                                bytes.addAndGet(n.toLong())
                            }
                        }
                    }
                }
                if (!tmp.renameTo(item.file)) throw IOException("Cannot finalize ${item.file.name}")
                return
            } catch (e: Exception) {
                bytes.addAndGet(-got)
                if (job.cancelled || e is CancelledException) throw CancelledException()
                last = e
                try {
                    Thread.sleep(400L * (attempt + 1))
                } catch (_: InterruptedException) {
                    throw CancelledException()
                }
            } finally {
                call?.let { job.calls.remove(it) }
            }
        }
        throw IOException(last?.message ?: "Segment download failed")
    }

    // ── HLS parsing / rewriting ───────────────────────────────────────────────

    /** Pick the highest-BANDWIDTH variant. Returns (attributes, uri). */
    private fun pickVariant(master: String): Pair<Map<String, String>, String>? {
        val lines = master.lines()
        var best: Pair<Map<String, String>, String>? = null
        var bestBw = -1L
        var i = 0
        while (i < lines.size) {
            val l = lines[i].trim()
            if (l.startsWith("#EXT-X-STREAM-INF:")) {
                val attrs = parseAttrs(l.substringAfter(':'))
                var j = i + 1
                while (j < lines.size && (lines[j].isBlank() || lines[j].startsWith("#"))) j++
                if (j < lines.size) {
                    val bw = attrs["AVERAGE-BANDWIDTH"]?.toLongOrNull()
                        ?: attrs["BANDWIDTH"]?.toLongOrNull() ?: 0L
                    if (bw > bestBw) {
                        bestBw = bw
                        best = attrs to lines[j].trim()
                    }
                    i = j
                }
            }
            i++
        }
        return best
    }

    private fun pickAudioMedia(master: String, group: String): Map<String, String>? {
        val candidates = master.lines().map { it.trim() }
            .filter { it.startsWith("#EXT-X-MEDIA:") }
            .map { parseAttrs(it.substringAfter(':')) }
            .filter { unq(it["TYPE"]) == "AUDIO" && unq(it["GROUP-ID"]) == group && it["URI"] != null }
        return candidates.firstOrNull { unq(it["DEFAULT"]) == "YES" } ?: candidates.firstOrNull()
    }

    /**
     * Rewrite a media playlist so every segment / key / init-map points at a local
     * file inside [dir], and force VOD semantics. Returns the new text and the files
     * that must be downloaded.
     */
    private fun rewritePlaylist(text: String, baseUrl: String, prefix: String, dir: File): Rewritten {
        val out = StringBuilder()
        val fetches = ArrayList<Fetch>()
        val sharedLocal = HashMap<String, String>() // resolved key/map URL -> local name
        var segIdx = 0
        var keyIdx = 0
        var mapIdx = 0
        var sawEnd = false

        fun uriAttr(line: String, kind: String, ext: String, counter: () -> Int): String {
            return URI_ATTR.replace(line) { m ->
                val raw = m.groupValues[1]
                if (raw.startsWith("data:") || raw.contains("://") && !raw.startsWith("http")) {
                    m.value // non-HTTP key schemes (skd:, data:) are left alone
                } else {
                    val abs = resolve(baseUrl, raw)
                    val local = sharedLocal.getOrPut(abs) {
                        val name = "$prefix$kind${counter()}.$ext"
                        fetches.add(Fetch(abs, File(dir, name)))
                        name
                    }
                    "URI=\"$local\""
                }
            }
        }

        for (rawLine in text.lines()) {
            val line = rawLine.trim()
            when {
                line.isEmpty() -> Unit
                line.startsWith("#EXT-X-BYTERANGE") ->
                    throw IOException("Unsupported HLS (byte-range segments)")
                line.startsWith("#EXT-X-PLAYLIST-TYPE") -> Unit // replaced with VOD below
                line.startsWith("#EXT-X-KEY") ->
                    out.append(uriAttr(line, "key", "bin") { keyIdx++ }).append('\n')
                line.startsWith("#EXT-X-MAP") -> {
                    if (line.contains("BYTERANGE")) throw IOException("Unsupported HLS (byte-range init)")
                    out.append(uriAttr(line, "init", "mp4") { mapIdx++ }).append('\n')
                }
                line.startsWith("#EXT-X-ENDLIST") -> {
                    sawEnd = true
                    out.append(line).append('\n')
                }
                line.startsWith("#") -> out.append(line).append('\n')
                else -> {
                    val abs = resolve(baseUrl, line)
                    val ext = extOf(abs, "ts")
                    val name = "$prefix${segIdx++.toString().padStart(6, '0')}.$ext"
                    fetches.add(Fetch(abs, File(dir, name)))
                    out.append(name).append('\n')
                }
            }
        }

        // Insert VOD type right after the #EXTM3U header; ensure ENDLIST.
        var result = out.toString()
        val header = "#EXTM3U\n"
        result = if (result.startsWith("#EXTM3U")) {
            header + "#EXT-X-PLAYLIST-TYPE:VOD\n" + result.removePrefix("#EXTM3U").trimStart('\n')
        } else {
            header + "#EXT-X-PLAYLIST-TYPE:VOD\n" + result
        }
        if (!sawEnd) result += "#EXT-X-ENDLIST\n"
        return Rewritten(result, fetches)
    }

    /** index.m3u8 for a download that has a separate audio rendition. */
    private fun buildLocalMaster(streamInf: Map<String, String>?, audio: Map<String, String>?): String {
        val sb = StringBuilder("#EXTM3U\n")
        val name = audio?.get("NAME")?.let { unq(it) } ?: "Audio"
        val lang = audio?.get("LANGUAGE")?.let { unq(it) }
        sb.append("#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aud\",NAME=\"").append(name.replace("\"", ""))
            .append("\",DEFAULT=YES,AUTOSELECT=YES")
        if (!lang.isNullOrEmpty()) sb.append(",LANGUAGE=\"").append(lang).append('"')
        sb.append(",URI=\"audio.m3u8\"\n")

        val attrs = LinkedHashMap<String, String>()
        streamInf?.forEach { (k, v) ->
            if (k != "AUDIO" && k != "SUBTITLES" && k != "CLOSED-CAPTIONS") attrs[k] = v
        }
        if (!attrs.containsKey("BANDWIDTH")) attrs["BANDWIDTH"] = "2000000"
        attrs["AUDIO"] = "\"aud\""
        sb.append("#EXT-X-STREAM-INF:").append(attrs.entries.joinToString(",") { "${it.key}=${it.value}" })
            .append("\nvideo.m3u8\n")
        return sb.toString()
    }

    private fun parseAttrs(s: String): LinkedHashMap<String, String> {
        val m = LinkedHashMap<String, String>()
        ATTR_RE.findAll(s).forEach { m[it.groupValues[1]] = it.groupValues[2] }
        return m
    }

    private fun unq(v: String?): String? = v?.trim()?.removeSurrounding("\"")

    private fun resolve(base: String, ref: String): String {
        val b = base.toHttpUrlOrNull() ?: throw IOException("Bad playlist URL: $base")
        return b.resolve(ref)?.toString() ?: throw IOException("Bad URL in playlist: $ref")
    }

    private fun extOf(url: String, default: String): String {
        val path = url.toHttpUrlOrNull()?.encodedPath ?: url.substringBefore('?')
        val e = path.substringAfterLast('.', "").lowercase()
        return if (e.matches(Regex("[a-z0-9]{1,5}"))) e else default
    }

    // ── Subtitles ─────────────────────────────────────────────────────────────

    private fun downloadSubtitle(job: Job, url: String, dir: File, base: String): File? {
        return try {
            val ext = if (url.substringBefore('?').endsWith(".srt")) "srt" else "vtt"
            val text = client.newBuilder().callTimeout(15, TimeUnit.SECONDS).build()
                .newCall(Request.Builder().url(url).header("User-Agent", "Mozilla/5.0").build())
                .execute().use { r ->
                    if (!r.isSuccessful) throw IOException("HTTP ${r.code}")
                    r.body?.string() ?: throw IOException("Empty subtitle")
                }
            if (job.cancelled) return null
            File(dir, "$base.$ext").also { it.writeText(text, Charsets.UTF_8) }
        } catch (e: Exception) {
            android.util.Log.w(TAG, "Subtitle download failed: ${e.message}")
            null
        }
    }

    // ── HTTP helpers ──────────────────────────────────────────────────────────

    private fun newCall(job: Job, url: String, referer: String): Call {
        val req = try {
            Request.Builder().url(url)
                .header("User-Agent", UA)
                .header("Referer", referer)
                .build()
        } catch (e: IllegalArgumentException) {
            throw IOException("Invalid URL: $url")
        }
        val call = client.newCall(req)
        job.calls.add(call)
        if (job.cancelled) call.cancel()
        return call
    }

    private fun fetchText(job: Job, url: String, referer: String): String {
        val call = newCall(job, url, referer)
        try {
            call.execute().use { resp ->
                if (!resp.isSuccessful) throw IOException("HTTP ${resp.code} loading playlist")
                return resp.body?.string() ?: throw IOException("Empty playlist")
            }
        } finally {
            job.calls.remove(call)
        }
    }

    private fun looksLikeHls(url: String) =
        url.contains(".m3u8") || url.contains("/playlist/") || url.contains("/hls/")

    /** For URLs without telltale HLS markers, check Content-Type once. */
    private fun sniffHls(job: Job, p: Params): Boolean {
        if (Regex("""\.(mp4|mkv|webm)(\?|$)""").containsMatchIn(p.streamUrl)) return false
        return try {
            val call = newCall(job, p.streamUrl, p.referer)
            try {
                call.execute().use { resp ->
                    val ct = resp.header("Content-Type")?.lowercase().orEmpty()
                    ct.contains("mpegurl")
                }
            } finally {
                job.calls.remove(call)
            }
        } catch (_: Exception) {
            false
        }
    }

    private fun ensureSpace(dir: File, needed: Long) {
        if (needed <= 0) return
        val free = try { StatFs(dir.absolutePath).availableBytes } catch (_: Exception) { return }
        if (needed + MIN_FREE_BYTES > free) throw IOException("Not enough storage space on this device")
    }

    // ── Events ────────────────────────────────────────────────────────────────

    private fun emitProgress(key: String, build: JSONObject.() -> Unit) {
        val o = JSONObject().put("key", key)
        o.build()
        emit("download:progress", o.toString())
    }

    private fun emitResult(key: String, success: Boolean, localPath: String?, error: String?) {
        val o = JSONObject().put("key", key).put("success", success)
        if (localPath != null) o.put("localPath", localPath)
        if (error != null) o.put("error", error)
        emit("download:result", o.toString())
    }

    private fun parseParams(json: String): Params {
        val o = JSONObject(json)
        // optString() turns JSON null into the string "null"; treat null/blank as absent.
        fun str(k: String): String? =
            if (!o.has(k) || o.isNull(k)) null else o.optString(k).trim().takeIf { it.isNotEmpty() }

        val key = str("key") ?: throw IllegalArgumentException("Missing download key")
        val url = str("streamUrl") ?: throw IllegalArgumentException("Missing stream URL")
        return Params(
            key = key,
            title = str("title") ?: "download",
            streamUrl = url,
            subtitleUrl = str("subtitleUrl"),
            referer = str("referer") ?: DEFAULT_REFERER,
            filename = str("filename"),
            providerName = str("providerName") ?: "Unknown"
        )
    }

    // ── Wake lock (keep CPU/network alive while a download runs) ──────────────

    @Synchronized
    private fun acquireWake() {
        if (activeCount.getAndIncrement() == 0) {
            try {
                val pm = context.getSystemService(Context.POWER_SERVICE) as PowerManager
                wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FantasyFlixTV:download").apply {
                    acquire(6 * 60 * 60 * 1000L)
                }
            } catch (_: Exception) { /* optional */ }
        }
    }

    @Synchronized
    private fun releaseWake() {
        if (activeCount.decrementAndGet() <= 0) {
            activeCount.set(0)
            try { wakeLock?.takeIf { it.isHeld }?.release() } catch (_: Exception) {}
            wakeLock = null
        }
    }

    /** Resolve [path] only if it lies inside the downloads dir (prevents JS touching other files). */
    private fun resolveInside(path: String): File? {
        if (path.isBlank()) return null
        return try {
            val root = downloadsDir(context).canonicalFile
            val f = File(path.removePrefix("file://")).canonicalFile
            if (f.path.startsWith(root.path + File.separator)) f else null
        } catch (_: Exception) {
            null
        }
    }

    /** Rolling-window average so the reported speed never flickers to 0 (port of the Electron smoother). */
    private class SpeedSmoother(private val windowMs: Long = 6000) {
        private val samples = ArrayDeque<Pair<Long, Long>>()
        private var last = 0.0

        fun update(bytes: Long): Double {
            val now = System.currentTimeMillis()
            samples.addLast(now to bytes)
            while (samples.size > 2 && now - samples.first().first > windowMs) samples.removeFirst()
            val first = samples.first()
            val dt = (now - first.first) / 1000.0
            val delta = bytes - first.second
            if (dt >= 0.5 && delta > 0) last = delta / dt
            return last
        }
    }

    // ── Serving downloads to the WebView ──────────────────────────────────────

    companion object {
        private const val TAG = "FlixDownload"
        private const val UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"
        private const val DEFAULT_REFERER = "https://nextgencloudfabric.com/"
        private const val HLS_PARALLEL = 6
        private const val RETRIES = 3
        private const val MIN_FREE_BYTES = 200L * 1024 * 1024
        private val ATTR_RE = Regex("""([A-Z0-9-]+)=("[^"]*"|[^,]*)""")
        private val URI_ATTR = Regex("""URI="([^"]*)"""")

        /** Path prefix under https://appassets.androidplatform.net/ that maps to the downloads dir. */
        const val URL_PREFIX = "/downloads/"

        fun downloadsDir(context: Context): File {
            val base = context.getExternalFilesDir("downloads") ?: File(context.filesDir, "downloads")
            if (!base.exists()) base.mkdirs()
            return base
        }

        private fun sanitize(name: String): String {
            var s = name.replace(Regex("""[/\\?%*:|"><]"""), "-")
                .replace(Regex("""\s+"""), "_")
                .take(120)
                .replace(Regex("""^\.+"""), "")
                .trim('_', '-', ' ')
            if (s.isEmpty()) s = "download"
            return s
        }

        private fun mimeFor(name: String): String = when (name.substringAfterLast('.', "").lowercase()) {
            "m3u8" -> "application/vnd.apple.mpegurl"
            "ts" -> "video/mp2t"
            "mp4", "m4s", "m4v" -> "video/mp4"
            "m4a" -> "audio/mp4"
            "aac" -> "audio/aac"
            "mp3" -> "audio/mpeg"
            "webm" -> "video/webm"
            "mkv" -> "video/x-matroska"
            "vtt" -> "text/vtt"
            "srt" -> "application/x-subrip"
            else -> "application/octet-stream"
        }

        private fun status(code: Int, phrase: String, mime: String, headers: Map<String, String>, body: InputStream) =
            WebResourceResponse(mime, null, code, phrase, headers, body)

        /**
         * Serve `https://appassets.androidplatform.net/downloads/<rel>` from the downloads dir,
         * honouring HTTP Range (needed for `<video>` seeking). Returns null when the request is
         * not for /downloads/ so the caller can fall through to its normal handling.
         */
        fun serve(context: Context, request: WebResourceRequest): WebResourceResponse? {
            val path = request.url.path ?: return null
            if (!path.startsWith(URL_PREFIX)) return null

            val cors = mutableMapOf(
                "Access-Control-Allow-Origin" to "*",
                "Accept-Ranges" to "bytes",
                "Cache-Control" to "no-cache"
            )
            fun notFound() = status(404, "Not Found", "text/plain", cors, ByteArrayInputStream(ByteArray(0)))

            val root = try { downloadsDir(context).canonicalFile } catch (_: Exception) { return notFound() }
            val file = try {
                File(root, path.removePrefix(URL_PREFIX)).canonicalFile
            } catch (_: Exception) {
                return notFound()
            }
            if (!file.path.startsWith(root.path + File.separator) || !file.isFile) return notFound()

            val mime = mimeFor(file.name)
            val len = file.length()
            val rangeHeader = request.requestHeaders?.entries
                ?.firstOrNull { it.key.equals("Range", ignoreCase = true) }?.value

            if (rangeHeader != null && rangeHeader.startsWith("bytes=")) {
                val spec = rangeHeader.removePrefix("bytes=").substringBefore(',').trim()
                val a = spec.substringBefore('-').trim()
                val b = spec.substringAfter('-', "").trim()
                val start: Long
                val end: Long
                if (a.isEmpty()) {
                    val n = b.toLongOrNull()
                    if (n == null || n <= 0) return unsatisfiable(cors, mime, len)
                    start = maxOf(0L, len - n)
                    end = len - 1
                } else {
                    start = a.toLongOrNull() ?: return unsatisfiable(cors, mime, len)
                    end = if (b.isEmpty()) len - 1 else minOf(b.toLongOrNull() ?: (len - 1), len - 1)
                }
                if (start >= len || start > end) return unsatisfiable(cors, mime, len)
                val count = end - start + 1
                cors["Content-Range"] = "bytes $start-$end/$len"
                cors["Content-Length"] = count.toString()
                return status(206, "Partial Content", mime, cors, RangeInputStream(file, start, count))
            }

            cors["Content-Length"] = len.toString()
            return status(200, "OK", mime, cors, FileInputStream(file))
        }

        private fun unsatisfiable(cors: MutableMap<String, String>, mime: String, len: Long): WebResourceResponse {
            cors["Content-Range"] = "bytes */$len"
            return status(416, "Range Not Satisfiable", mime, cors, ByteArrayInputStream(ByteArray(0)))
        }
    }

    /** InputStream over [count] bytes of [file] starting at [start]. */
    private class RangeInputStream(file: File, start: Long, private var remaining: Long) : InputStream() {
        private val raf = RandomAccessFile(file, "r").apply { seek(start) }

        override fun read(): Int {
            if (remaining <= 0) return -1
            val b = raf.read()
            if (b >= 0) remaining--
            return b
        }

        override fun read(b: ByteArray, off: Int, len: Int): Int {
            if (remaining <= 0) return -1
            val n = raf.read(b, off, minOf(len.toLong(), remaining).toInt())
            if (n > 0) remaining -= n
            return n
        }

        override fun available(): Int = minOf(remaining, Int.MAX_VALUE.toLong()).toInt()

        override fun close() {
            raf.close()
        }
    }
}
