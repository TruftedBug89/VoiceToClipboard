package com.voicetoclipboard.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.History
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.core.content.ContextCompat
import androidx.lifecycle.lifecycleScope
import com.voicetoclipboard.app.service.FloatingOverlayService
import com.voicetoclipboard.app.theme.VtcTheme
import com.voicetoclipboard.app.ui.DictationViewModel
import com.voicetoclipboard.app.ui.HistoryScreen
import com.voicetoclipboard.app.ui.MainScreen
import com.voicetoclipboard.app.ui.ModelPickerSheet
import com.voicetoclipboard.app.ui.SettingsScreen
import com.voicetoclipboard.core.domain.ExportFormat
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

class MainActivity : ComponentActivity() {
    private val viewModel: DictationViewModel by viewModels()
    private var pendingExportFormat: ExportFormat = ExportFormat.JSON

    private val exportLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("*/*")
    ) { uri: Uri? ->
        if (uri == null) return@registerForActivityResult
        lifecycleScope.launch {
            val content = viewModel.buildExportContent(pendingExportFormat)
            withContext(Dispatchers.IO) {
                runCatching {
                    contentResolver.openOutputStream(uri)?.use { out ->
                        out.write(content.toByteArray(Charsets.UTF_8))
                    }
                }
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        setContent {
            val state by viewModel.uiState.collectAsState()
            val history by viewModel.historyItems.collectAsState()
            val app = application as VoiceApp
            val overlayRunning by app.container.overlayRunning.collectAsState()
            val scope = androidx.compose.runtime.rememberCoroutineScope()
            var tab by rememberSaveable { mutableIntStateOf(0) }

            val audioPermLauncher = rememberLauncherForActivityResult(
                ActivityResultContracts.RequestPermission()
            ) { granted ->
                if (granted) viewModel.toggleRecording()
            }
            val notifPermLauncher = rememberLauncherForActivityResult(
                ActivityResultContracts.RequestPermission()
            ) { }

            fun startOrToggleMic() {
                val granted = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.RECORD_AUDIO
                ) == PackageManager.PERMISSION_GRANTED
                if (!granted) {
                    audioPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
                    return
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                ) {
                    notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                }
                viewModel.toggleRecording()
            }

            fun toggleOverlay() {
                val hasMic = ContextCompat.checkSelfPermission(
                    this@MainActivity,
                    Manifest.permission.RECORD_AUDIO
                ) == PackageManager.PERMISSION_GRANTED
                if (!hasMic) {
                    audioPermLauncher.launch(Manifest.permission.RECORD_AUDIO)
                    return
                }
                if (!Settings.canDrawOverlays(this@MainActivity)) {
                    openOverlaySettings()
                    return
                }
                val intent = Intent(this@MainActivity, FloatingOverlayService::class.java).apply {
                    action = if (overlayRunning) {
                        FloatingOverlayService.ACTION_STOP_SERVICE
                    } else {
                        FloatingOverlayService.ACTION_START_OVERLAY
                    }
                }
                if (overlayRunning) {
                    startService(intent)
                } else {
                    runCatching { ContextCompat.startForegroundService(this@MainActivity, intent) }
                }
            }

            VtcTheme(widgetStyle = state.settings.widgetStyle) {
                Scaffold(
                    bottomBar = {
                        NavigationBar {
                            NavigationBarItem(
                                selected = tab == 0,
                                onClick = { tab = 0 },
                                icon = { Icon(Icons.Filled.Mic, contentDescription = null) },
                                label = { Text("Dictate") }
                            )
                            NavigationBarItem(
                                selected = tab == 1,
                                onClick = { tab = 1 },
                                icon = { Icon(Icons.Filled.History, contentDescription = null) },
                                label = { Text("History") }
                            )
                            NavigationBarItem(
                                selected = tab == 2,
                                onClick = { tab = 2 },
                                icon = { Icon(Icons.Filled.Settings, contentDescription = null) },
                                label = { Text("Settings") }
                            )
                        }
                    }
                ) { innerPadding ->
                    Box(modifier = Modifier.padding(innerPadding)) {
                        when (tab) {
                            0 -> MainScreen(
                                state = state,
                                onMicClick = ::startOrToggleMic,
                                onCancelClick = { viewModel.cancelRecording() },
                                onRetryClick = { viewModel.retryLastRecording() },
                                onCopyClick = { viewModel.copyTranscript() },
                                onEngineChange = { engine -> viewModel.updateSettings { it.copy(sttEngine = engine) } },
                                onOpenModels = { viewModel.openModelPicker(true) },
                                onToggleOverlay = ::toggleOverlay,
                                onDismissTour = { viewModel.updateSettings { it.copy(firstRunDone = true) } }
                            )
                            1 -> HistoryScreen(
                                query = state.historyQuery,
                                items = history,
                                historyEnabled = state.settings.historyEnabled,
                                onQueryChange = viewModel::setHistoryQuery,
                                onCopy = viewModel::copyText,
                                onDelete = viewModel::deleteHistoryItem,
                                onClearAll = viewModel::clearHistory,
                                onExport = { fmt ->
                                    pendingExportFormat = fmt
                                    exportLauncher.launch("vtc_history_${System.currentTimeMillis()}.${fmt.extension}")
                                }
                            )
                            2 -> SettingsScreen(
                                state = state,
                                onUpdateSettings = viewModel::updateSettings,
                                onSaveApiKey = viewModel::saveApiKey,
                                onClearApiKeys = viewModel::clearApiKeys,
                                onOpenModels = { viewModel.openModelPicker(true) },
                                onCalibrate = { viewModel.calibrateNoiseFloor() },
                                onOpenOverlaySettings = ::openOverlaySettings,
                                onOpenAccessibilitySettings = ::openAccessibilitySettings,
                                accessibilitySupported = BuildConfig.ACCESSIBILITY_AUTOTYPE_AVAILABLE,
                                onCopyDiagnostics = {
                                    scope.launch { viewModel.copyDiagnosticsReport() }
                                }
                            )
                        }
                    }
                }

                if (state.showModelPicker) {
                    ModelPickerSheet(
                        selectedKey = state.settings.localModelKey,
                        installedKeys = state.installedModelKeys,
                        downloadState = state.downloadState,
                        onSelect = { spec ->
                            viewModel.updateSettings { it.copy(localTier = spec.tier) }
                            viewModel.openModelPicker(false)
                        },
                        onDownload = viewModel::downloadModel,
                        onCancelDownload = viewModel::cancelDownload,
                        onDelete = viewModel::deleteModel,
                        onDismiss = { viewModel.openModelPicker(false) }
                    )
                }
            }
        }
    }

    private fun openOverlaySettings() {
        val intent = Intent(
            Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
            Uri.parse("package:$packageName")
        )
        runCatching { startActivity(intent) }
    }

    private fun openAccessibilitySettings() {
        runCatching { startActivity(Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)) }
    }
}
