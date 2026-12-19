package com.voicetoclipboard.core.data

import android.content.Context
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

class RecordingsStore(context: Context) {
    private val dir: File = File(context.getExternalFilesDir(null) ?: context.filesDir, "recordings")

    suspend fun saveWav(wavBytes: ByteArray): String? = withContext(Dispatchers.IO) {
        if (wavBytes.isEmpty()) return@withContext null
        runCatching {
            if (!dir.exists()) dir.mkdirs()
            val stamp = SimpleDateFormat("yyyyMMdd_HHmmss_SSS", Locale.US).format(Date())
            val outFile = File(dir, "vtc_$stamp.wav")
            outFile.writeBytes(wavBytes)
            outFile.absolutePath
        }.getOrNull()
    }

    suspend fun listRecordings(): List<File> = withContext(Dispatchers.IO) {
        dir.listFiles { f -> f.isFile && f.extension.lowercase() == "wav" }
            ?.sortedByDescending { it.lastModified() }
            ?: emptyList()
    }

    suspend fun pruneOlderThan(maxAgeDays: Int = 30, maxCount: Int = 200) = withContext(Dispatchers.IO) {
        val cutoff = System.currentTimeMillis() - maxAgeDays.toLong() * 24L * 60L * 60L * 1000L
        val files = listRecordings()
        files.forEachIndexed { index, file ->
            if (index >= maxCount || file.lastModified() < cutoff) {
                runCatching { file.delete() }
            }
        }
    }

    fun directoryPath(): String = dir.absolutePath
}
