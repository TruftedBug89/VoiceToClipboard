package com.voicetoclipboard.core.data

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import com.voicetoclipboard.core.domain.HistoryEntry
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.map

@Entity(tableName = "transcription_history")
data class HistoryEntity(
    @PrimaryKey val id: String,
    val text: String,
    val timestampMs: Long,
    val engine: String,
    val model: String,
    val lang: String,
    val chars: Int,
    val durationMs: Long,
    val recordingFile: String?
) {
    fun toDomain(): HistoryEntry = HistoryEntry(
        id = id,
        text = text,
        timestampMs = timestampMs,
        engine = engine,
        model = model,
        lang = lang,
        chars = chars,
        durationMs = durationMs,
        recordingFile = recordingFile
    )

    companion object {
        fun fromDomain(entry: HistoryEntry): HistoryEntity = HistoryEntity(
            id = entry.id,
            text = entry.text,
            timestampMs = entry.timestampMs,
            engine = entry.engine,
            model = entry.model,
            lang = entry.lang,
            chars = entry.chars,
            durationMs = entry.durationMs,
            recordingFile = entry.recordingFile
        )
    }
}

@Dao
interface HistoryDao {
    @Query("SELECT * FROM transcription_history ORDER BY timestampMs DESC")
    fun observeAll(): Flow<List<HistoryEntity>>

    @Query(
        "SELECT * FROM transcription_history " +
            "WHERE LOWER(text) LIKE '%' || LOWER(:query) || '%' " +
            "OR LOWER(engine) LIKE '%' || LOWER(:query) || '%' " +
            "OR LOWER(model) LIKE '%' || LOWER(:query) || '%' " +
            "ORDER BY timestampMs DESC"
    )
    fun search(query: String): Flow<List<HistoryEntity>>

    @Query("SELECT * FROM transcription_history ORDER BY timestampMs DESC")
    suspend fun getAll(): List<HistoryEntity>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: HistoryEntity)

    @Query("DELETE FROM transcription_history WHERE id = :id")
    suspend fun deleteById(id: String)

    @Query("DELETE FROM transcription_history")
    suspend fun clearAll()

    @Query(
        "DELETE FROM transcription_history WHERE id NOT IN (" +
            "SELECT id FROM transcription_history ORDER BY timestampMs DESC LIMIT :limit)"
    )
    suspend fun trimToLimit(limit: Int)
}

@Database(entities = [HistoryEntity::class], version = 1, exportSchema = false)
abstract class HistoryDatabase : RoomDatabase() {
    abstract fun historyDao(): HistoryDao

    companion object {
        fun create(context: Context): HistoryDatabase =
            Room.databaseBuilder(context.applicationContext, HistoryDatabase::class.java, "vtc_history.db")
                .fallbackToDestructiveMigration()
                .build()
    }
}

class HistoryRepository(private val dao: HistoryDao) {
    fun observe(query: String = ""): Flow<List<HistoryEntry>> {
        val trimmed = query.trim()
        val source = if (trimmed.isEmpty()) dao.observeAll() else dao.search(trimmed)
        return source.map { rows -> rows.map(HistoryEntity::toDomain) }
    }

    suspend fun getAll(): List<HistoryEntry> = dao.getAll().map(HistoryEntity::toDomain)

    suspend fun add(entry: HistoryEntry, limit: Int) {
        dao.upsert(HistoryEntity.fromDomain(entry))
        dao.trimToLimit(limit.coerceIn(10, 500))
    }

    suspend fun delete(id: String) {
        dao.deleteById(id)
    }

    suspend fun clear() {
        dao.clearAll()
    }
}
