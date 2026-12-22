// src/renderer/updater-ui.js
// Opt-in GitHub Releases updater UI inside Settings > Appearance.
// All external release metadata is rendered via textContent only.

window.VTC = window.VTC || {};

(function () {
    const section = document.getElementById('updates-section');
    if (!section) return;

    const byId = (id) => document.getElementById(id);
    const t = (key, fallback, vars) => {
        if (!window.VTC?.i18n?.t) return fallback;
        let out = window.VTC.i18n.t(key, null, fallback);
        if (vars && typeof out === 'string') {
            for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v));
        }
        return out;
    };

    const versionEl = byId('update-current-version');
    const statusEl = byId('update-status-text');
    const autoCheckEl = byId('update-autocheck-checkbox');
    const progressWrap = byId('update-progress-wrap');
    const progressBar = byId('update-progress-bar');
    const progressLabel = byId('update-progress-label');
    const notesEl = byId('update-release-notes');
    const errorEl = byId('update-error-text');
    const checkBtn = byId('update-check-btn');
    const downloadBtn = byId('update-download-btn');
    const cancelBtn = byId('update-cancel-btn');
    const installBtn = byId('update-install-btn');
    const revertBtn = byId('update-revert-btn');
    const skipBtn = byId('update-skip-btn');
    const openBtn = byId('update-open-btn');
    const navBtn = document.querySelector('[aria-controls="panel-updates"]');

    let currentState = null;

    function formatBytes(bytes) {
        if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }

    function setHidden(el, hidden) {
        if (el) el.hidden = hidden;
    }

    function render(state) {
        if (!state || typeof state !== 'object') return;
        currentState = state;
        const release = state.release;
        const status = state.status || 'idle';

        if (versionEl) versionEl.textContent = `v${state.currentVersion || '?'}`;
        if (autoCheckEl && autoCheckEl.checked !== (state.autoCheck !== false)) {
            autoCheckEl.checked = state.autoCheck !== false;
        }
        if (navBtn) {
            navBtn.classList.toggle('has-update', status === 'available' || status === 'ready');
        }

        let summary = t('updates.statusIdle', 'Manual or startup check ready.');
        if (status === 'checking') summary = t('updates.statusChecking', 'Checking GitHub releases...');
        else if (status === 'up-to-date') summary = t('updates.statusUpToDate', 'You are up to date.');
        else if (status === 'available' && release) {
            summary = t('updates.statusAvailable', 'Version v{version} is available.', { version: release.version });
        } else if (status === 'downloading') {
            summary = t('updates.statusDownloading', 'Downloading update...');
        } else if (status === 'verifying') {
            summary = t('updates.statusVerifying', 'Verifying SHA-256 checksum...');
        } else if (status === 'ready' && release) {
            summary = t('updates.statusReady', 'Version v{version} is verified and ready to install.', { version: release.version });
        } else if (status === 'installing') {
            summary = t('updates.statusInstalling', 'Launching installer and restarting...');
        } else if (status === 'error') {
            summary = t('updates.statusError', 'Update check or download failed.');
        }
        if (statusEl) statusEl.textContent = summary;

        const showProgress = status === 'downloading' || status === 'verifying';
        setHidden(progressWrap, !showProgress);
        if (showProgress) {
            const pct = Math.max(0, Math.min(100, Number(state.percent) || 0));
            if (progressBar) progressBar.style.width = `${pct}%`;
            if (progressLabel) {
                progressLabel.textContent = state.totalBytes > 0
                    ? `${pct}% (${formatBytes(state.receivedBytes)} / ${formatBytes(state.totalBytes)})`
                    : `${pct}%`;
            }
        }

        const showNotes = !!release && (status === 'available' || status === 'downloading' || status === 'verifying' || status === 'ready') && !!release.notes;
        setHidden(notesEl, !showNotes);
        if (showNotes) notesEl.textContent = release.notes;

        const showError = status === 'error' && !!state.error;
        setHidden(errorEl, !showError);
        if (showError) errorEl.textContent = state.error;

        const busy = status === 'checking' || status === 'downloading' || status === 'verifying' || status === 'installing';
        if (checkBtn) checkBtn.disabled = busy;
        setHidden(downloadBtn, status !== 'available');
        if (downloadBtn) downloadBtn.disabled = busy || !release?.hasDigest;
        setHidden(cancelBtn, status !== 'downloading');
        setHidden(installBtn, status !== 'ready');
        if (installBtn) installBtn.disabled = status !== 'ready' || !state.packaged;
        const canRevert = !busy && !!state.hasPreviousBackup && status !== 'installing';
        setHidden(revertBtn, !canRevert);
        if (revertBtn && state.previousVersion) {
            revertBtn.textContent = t('updates.revert', 'Restore previous (v{version})', { version: state.previousVersion });
        }
        if (state.rolledBackFrom && status === 'up-to-date' && statusEl) {
            statusEl.textContent = t('updates.rolledBack', 'Automatically restored after v{version} failed to start.', { version: state.rolledBackFrom });
        }
        setHidden(skipBtn, status !== 'available' || !release?.isNewer);
        setHidden(openBtn, !release?.htmlUrl);
    }

    checkBtn?.addEventListener('click', () => {
        window.api?.checkForUpdates?.(true)?.then(render).catch(() => {});
    });
    downloadBtn?.addEventListener('click', () => {
        window.api?.downloadUpdate?.()?.catch(() => {});
    });
    cancelBtn?.addEventListener('click', () => {
        window.api?.cancelUpdateDownload?.()?.then(render).catch(() => {});
    });
    installBtn?.addEventListener('click', async () => {
        const res = await window.api?.installUpdate?.().catch(() => null);
        if (res && !res.success && res.error && errorEl) {
            errorEl.hidden = false;
            errorEl.textContent = res.error;
        }
    });
    revertBtn?.addEventListener('click', async () => {
        const res = await window.api?.revertToPreviousUpdate?.().catch(() => null);
        if (res && !res.success && res.error && errorEl) {
            errorEl.hidden = false;
            errorEl.textContent = res.error;
        }
    });
    skipBtn?.addEventListener('click', () => {
        const ver = currentState?.release?.version || '';
        window.api?.skipUpdateVersion?.(ver)?.then(render).catch(() => {});
    });
    openBtn?.addEventListener('click', () => {
        window.api?.openUpdateRelease?.();
    });
    autoCheckEl?.addEventListener('change', () => {
        window.api?.setAutoCheckUpdates?.(autoCheckEl.checked)?.then(render).catch(() => {});
    });

    window.api?.on?.('update-status', render);
    window.api?.getUpdateState?.().then(render).catch(() => {});
    window.VTC.updater = { render, openTab: () => navBtn?.click() };
})();
