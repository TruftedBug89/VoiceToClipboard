package com.voicetoclipboard.core.network

import com.voicetoclipboard.core.domain.DownloadState
import com.voicetoclipboard.core.domain.ErrorSanitizer
import com.voicetoclipboard.core.domain.LocalModelSpec
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import org.apache.commons.compress.archivers.tar.TarArchiveInputStream
import org.apache.commons.compress.compressors.bzip2.BZip2CompressorInputStream
import java.io.BufferedInputStream
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

/**
 * Downloads and verifies offline sherpa-onnx model archives safely:
 * - HTTPS-only URLs and HTTPS-only redirect enforcement (max 5 hops).
 * - SHA-256 verification of the archive and per-file hashes when present.
 * - Zip-Slip containment check on every extracted tar entry.
 * - Atomic temp-to-final directory swap and stale temp cleanup.
 */
class ModelDownloadManager(
    private val modelsRootDir: File,
    private val client: OkHttpClient = defaultClient()
) {
    private val _state = MutableStateFlow<DownloadState>(DownloadState.Idle)
    val state: StateFlow<DownloadState> = _state.asStateFlow()
    private val activeCall = AtomicReference<Call?>(null)
    private val downloadMutex = Mutex()

    fun cancelActive() {
        activeCall.getAndSet(null)?.cancel()
    }

    fun isInstalled(spec: LocalModelSpec): Boolean {
        val dir = modelDirFor(spec)
        return spec.expectedFiles.all { rel ->
            val file = safeChild(dir, rel) ?: return false
            file.isFile && file.length() > 0L
        }
    }

    fun modelDirFor(spec: LocalModelSpec): File {
        val candidate = File(modelsRootDir, spec.key).canonicalFile
        val root = modelsRootDir.canonicalFile
        require(candidate.path.startsWith(root.path + File.separator)) {
            "Model path escaped cache root: ${spec.key}"
        }
        return candidate
    }

    fun deleteModel(spec: LocalModelSpec): Boolean {
        val dir = modelDirFor(spec)
        return !dir.exists() || dir.deleteRecursively()
    }

    fun pruneStaleTempFiles() {
        if (!modelsRootDir.exists()) return
        modelsRootDir.listFiles()?.forEach { child ->
            if (child.name.endsWith(".bak")) {
                val target = File(modelsRootDir, child.name.removeSuffix(".bak"))
                if (!target.exists()) {
                    runCatching { child.renameTo(target) }
                } else {
                    runCatching { child.deleteRecursively() }
                }
            } else if (child.name.endsWith(".part") || child.name.endsWith(".tmp") || child.name.endsWith(".staging")) {
                runCatching { child.deleteRecursively() }
            }
        }
    }

    suspend fun downloadAndInstall(spec: LocalModelSpec): Result<File> = withContext(Dispatchers.IO) {
        if (!downloadMutex.tryLock()) {
            return@withContext Result.failure(IllegalStateException("Another model download is already in progress"))
        }
        try {
            if (!modelsRootDir.exists()) modelsRootDir.mkdirs()
            val archiveFile = File(modelsRootDir, "${spec.key}.tar.bz2.part")
            val stagingDir = File(modelsRootDir, "${spec.key}.staging")
            val finalDir = modelDirFor(spec)

            try {
                if (stagingDir.exists()) stagingDir.deleteRecursively()
                stagingDir.mkdirs()
                if (archiveFile.exists()) archiveFile.delete()

                downloadHttpsFile(spec.downloadUrl, spec.key, spec.downloadBytes, archiveFile)

                _state.value = DownloadState.Verifying(spec.key)
                val actualHash = sha256Of(archiveFile)
                if (!actualHash.equals(spec.sha256, ignoreCase = true)) {
                    throw SecurityException("SHA-256 mismatch for ${spec.key}")
                }

                _state.value = DownloadState.Extracting(spec.key)
                extractTarBz2Safely(archiveFile, stagingDir)
                val payloadDir = resolvePayloadDir(stagingDir, spec)

                for (rel in spec.expectedFiles) {
                    val target = safeChild(payloadDir, rel)
                        ?: throw SecurityException("Missing or unsafe model file: $rel")
                    if (!target.isFile || target.length() == 0L) {
                        throw IllegalStateException("Missing extracted model file: $rel")
                    }
                    val expectedFileHash = spec.fileHashes[rel]
                    if (expectedFileHash != null && !sha256Of(target).equals(expectedFileHash, ignoreCase = true)) {
                        throw SecurityException("File SHA-256 mismatch: $rel")
                    }
                }

                swapIntoPlace(payloadDir, finalDir)
                archiveFile.delete()
                stagingDir.deleteRecursively()
                _state.value = DownloadState.Completed(spec.key)
                Result.success(finalDir)
            } catch (e: Exception) {
                runCatching { archiveFile.delete() }
                runCatching { stagingDir.deleteRecursively() }
                val safeMsg = ErrorSanitizer.sanitize(e)
                _state.value = DownloadState.Failed(spec.key, safeMsg)
                Result.failure(e)
            } finally {
                activeCall.set(null)
            }
        } finally {
            downloadMutex.unlock()
        }
    }

    private fun downloadHttpsFile(url: String, modelKey: String, expectedBytes: Long, dest: File) {
        requireHttpsUrl(url)
        val request = Request.Builder().url(url).get().build()
        val call = client.newCall(request)
        activeCall.set(call)

        call.execute().use { response ->
            if (!response.isSuccessful) {
                throw IllegalStateException("Download failed with HTTP ${response.code}")
            }
            val finalUrl = response.request.url.toString()
            requireHttpsUrl(finalUrl)
            val body = response.body ?: throw IllegalStateException("Empty download response")
            val total = if (body.contentLength() > 0L) body.contentLength() else expectedBytes

            body.byteStream().use { input ->
                FileOutputStream(dest).use { output ->
                    val buffer = ByteArray(DEFAULT_BUFFER_SIZE)
                    var readTotal = 0L
                    while (true) {
                        val read = input.read(buffer)
                        if (read == -1) break
                        output.write(buffer, 0, read)
                        readTotal += read
                        _state.value = DownloadState.Downloading(modelKey, readTotal, total)
                    }
                    output.flush()
                }
            }
        }
    }

    private fun resolvePayloadDir(stagingDir: File, spec: LocalModelSpec): File {
        if (spec.expectedFiles.all { rel -> safeChild(stagingDir, rel)?.isFile == true }) {
            return stagingDir
        }
        val nested = stagingDir.listFiles { f -> f.isDirectory }.orEmpty()
        return nested.firstOrNull { dir ->
            spec.expectedFiles.all { rel -> safeChild(dir, rel)?.isFile == true }
        } ?: stagingDir
    }

    private fun swapIntoPlace(sourceDir: File, finalDir: File) {
        val backupDir = File(modelsRootDir, "${finalDir.name}.bak")
        if (backupDir.exists()) backupDir.deleteRecursively()
        if (finalDir.exists()) {
            if (!finalDir.renameTo(backupDir)) {
                throw IllegalStateException("Failed to move previous model directory")
            }
        }
        if (!sourceDir.renameTo(finalDir)) {
            if (backupDir.exists()) backupDir.renameTo(finalDir)
            throw IllegalStateException("Failed to promote verified model directory")
        }
        if (backupDir.exists()) backupDir.deleteRecursively()
    }

    companion object {
        const val MAX_REDIRECTS = 5
        private const val DEFAULT_BUFFER_SIZE = 64 * 1024

        fun defaultClient(): OkHttpClient = OkHttpClient.Builder()
            .connectTimeout(30, TimeUnit.SECONDS)
            .readTimeout(120, TimeUnit.SECONDS)
            .followRedirects(false)
            .addInterceptor { chain ->
                var request = chain.request()
                var response = chain.proceed(request)
                var hops = 0
                while (response.isRedirect && hops < MAX_REDIRECTS) {
                    val loc = response.header("Location") ?: break
                    val nextUrl = response.request.url.resolve(loc)
                        ?: throw SecurityException("Invalid redirect target")
                    if (!nextUrl.isHttps) {
                        response.close()
                        throw SecurityException("Blocked non-HTTPS redirect")
                    }
                    response.close()
                    request = request.newBuilder().url(nextUrl).build()
                    response = chain.proceed(request)
                    hops++
                }
                response
            }
            .build()

        fun requireHttpsUrl(rawUrl: String) {
            val uri = URI(rawUrl)
            if (!"https".equals(uri.scheme, ignoreCase = true)) {
                throw SecurityException("Model downloads require HTTPS URLs")
            }
        }

        fun safeChild(root: File, relativePath: String): File? {
            if (relativePath.isBlank() || relativePath.startsWith("/") || relativePath.contains("\\")) {
                return null
            }
            val canonicalRoot = root.canonicalFile
            val candidate = File(canonicalRoot, relativePath).canonicalFile
            return if (candidate.path.startsWith(canonicalRoot.path + File.separator)) candidate else null
        }

        fun extractTarBz2Safely(archive: File, destDir: File) {
            val canonicalDest = destDir.canonicalFile
            BufferedInputStream(FileInputStream(archive)).use { fis ->
                BZip2CompressorInputStream(fis).use { bzis ->
                    TarArchiveInputStream(bzis).use { tais ->
                        var entry = tais.nextEntry
                        while (entry != null) {
                            val name = entry.name.replace('\\', '/')
                            if (name.startsWith("/") || name.split('/').contains("..")) {
                                throw SecurityException("Blocked archive path traversal: $name")
                            }
                            val target = File(canonicalDest, name).canonicalFile
                            if (!target.path.startsWith(canonicalDest.path + File.separator) && target != canonicalDest) {
                                throw SecurityException("Archive entry escaped target directory: $name")
                            }
                            if (entry.isDirectory) {
                                target.mkdirs()
                            } else {
                                target.parentFile?.mkdirs()
                                FileOutputStream(target).use { out -> tais.copyTo(out) }
                            }
                            entry = tais.nextEntry
                        }
                    }
                }
            }
        }

        fun sha256Of(file: File): String {
            val digest = MessageDigest.getInstance("SHA-256")
            FileInputStream(file).use { input ->
                val buf = ByteArray(DEFAULT_BUFFER_SIZE)
                while (true) {
                    val read = input.read(buf)
                    if (read == -1) break
                    digest.update(buf, 0, read)
                }
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }
    }
}
