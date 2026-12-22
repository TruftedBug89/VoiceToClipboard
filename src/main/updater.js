// src/main/updater.js
// Opt-in GitHub Releases self-updater for Windows desktop builds. Never installs automatically,
// enforces HTTPS host allowlisting + SHA-256 verification before executing the NSIS installer,
// and backs up config.json raw bytes before launching so user settings always survive upgrades.

const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { app, shell } = require('electron');
const {
  isAllowedUpdateUrl,
  selectDesktopRelease,
  parseSha256Sums,
  parseRepoSlug,
  buildInstallerArgs
} = require('./updater-core');
const {
  directoryBytesSync,
  checkDiskSpace,
  backupInstallDir,
  hasPreviousBackup,
  recordPendingUpdate
} = require('./update-guard');
const {
  canonicalUserDataPath,
  configPath,
  loadConfig,
  saveConfig,
  flushConfigImmediately
} = require('./config-store');
const { logger } = require('../../logger');
const { sanitizeErrorMessage } = require('../../stt/error-sanitizer');
const pkg = require('../../package.json');

const MAX_API_BYTES = 2 * 1024 * 1024;
const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

function requestWithRedirects(url, { headers = {}, timeoutMs = REQUEST_TIMEOUT_MS, signal = null, maxRedirects = 5 } = {}) {
  return new Promise((resolve, reject) => {
    if (!isAllowedUpdateUrl(url)) return reject(new Error('Blocked disallowed update URL host.'));
    if (signal?.aborted) return reject(Object.assign(new Error('Cancelled'), { code: 'CANCELLED' }));

    const req = https.get(url, { headers, timeout: timeoutMs }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (maxRedirects <= 0) return reject(new Error('Too many redirects.'));
        const nextUrl = new URL(res.headers.location, url).toString();
        if (!isAllowedUpdateUrl(nextUrl)) return reject(new Error('Redirect target host is not allowed.'));
        resolve(requestWithRedirects(nextUrl, { headers, timeoutMs, signal, maxRedirects: maxRedirects - 1 }));
        return;
      }
      if (code < 200 || code >= 300) {
        res.resume();
        return reject(new Error(`HTTP ${code}`));
      }
      resolve(res);
    });

    const onAbort = () => {
      req.destroy(Object.assign(new Error('Cancelled'), { code: 'CANCELLED' }));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
      req.on('close', () => signal.removeEventListener('abort', onAbort));
    }
    req.on('timeout', () => req.destroy(new Error('Request timed out.')));
    req.on('error', reject);
  });
}

async function fetchText(url, userAgent) {
  const res = await requestWithRedirects(url, {
    headers: { 'User-Agent': userAgent, Accept: 'application/vnd.github+json' }
  });
  return new Promise((resolve, reject) => {
    const chunks = [];
    let bytes = 0;
    res.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > MAX_API_BYTES) {
        res.destroy(new Error('Response too large.'));
        return;
      }
      chunks.push(chunk);
    });
    res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    res.on('error', reject);
  });
}

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex').toLowerCase()));
    stream.on('error', reject);
  });
}

function createUpdater({ onStatus = () => {} } = {}) {
  const repo = parseRepoSlug(pkg.repository?.url || pkg.homepage || '');
  const currentVersion = String(pkg.version || (app && app.getVersion ? app.getVersion() : '0.0.0'));
  const userAgent = `VoiceToClipboard/${currentVersion}`;
  const updatesDir = path.join(canonicalUserDataPath, 'updates');

  let state = {
    status: 'idle',
    currentVersion,
    packaged: app ? app.isPackaged === true : false,
    autoCheck: loadConfig().autoCheckUpdates !== false,
    skippedVersion: loadConfig().skippedUpdateVersion || '',
    checkedAt: null,
    release: null,
    percent: 0,
    receivedBytes: 0,
    totalBytes: 0,
    downloadedPath: null,
    verifiedSha256: null,
    error: ''
  };

  let downloadController = null;
  let lastProgressEmit = 0;

  function emit(patch = {}) {
    const cfg = loadConfig();
    state = {
      ...state,
      autoCheck: cfg.autoCheckUpdates !== false,
      skippedVersion: typeof cfg.skippedUpdateVersion === 'string' ? cfg.skippedUpdateVersion : '',
      ...patch
    };
    const safe = getState();
    try { onStatus(safe); } catch {}
    return safe;
  }

  function getState() {
    const backup = hasPreviousBackup(canonicalUserDataPath);
    return {
      status: state.status,
      currentVersion: state.currentVersion,
      packaged: state.packaged,
      autoCheck: state.autoCheck,
      skippedVersion: state.skippedVersion,
      checkedAt: state.checkedAt,
      release: state.release ? {
        version: state.release.version,
        tagName: state.release.tagName,
        name: state.release.name,
        publishedAt: state.release.publishedAt,
        notes: state.release.notes,
        htmlUrl: state.release.htmlUrl,
        assetName: state.release.assetName,
        size: state.release.size,
        hasDigest: !!state.release.sha256 || !!state.release.sha256SumsUrl,
        isNewer: state.release.isNewer,
        isSkipped: state.release.isSkipped
      } : null,
      percent: state.percent,
      receivedBytes: state.receivedBytes,
      totalBytes: state.totalBytes,
      readyToInstall: state.status === 'ready' && !!state.downloadedPath && !!state.verifiedSha256,
      hasPreviousBackup: !!backup,
      previousVersion: backup ? backup.previousVersion : '',
      rolledBackFrom: backup ? backup.rolledBackFrom : '',
      error: state.error
    };
  }

  async function cleanupOldDownloads() {
    try {
      const entries = await fs.promises.readdir(updatesDir);
      for (const name of entries) {
        if (/\.(exe|part)$/i.test(name)) {
          await fs.promises.unlink(path.join(updatesDir, name)).catch(() => {});
        }
      }
    } catch {}
  }

  async function checkForUpdates({ manual = false } = {}) {
    if (state.status === 'checking' || state.status === 'downloading' || state.status === 'verifying' || state.status === 'installing') {
      return getState();
    }
    if (!repo) {
      return emit({ status: 'error', error: 'Repository URL is missing.' });
    }
    emit({ status: 'checking', error: '' });
    try {
      const apiUrl = `https://api.github.com/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.repo)}/releases?per_page=20`;
      const raw = await fetchText(apiUrl, userAgent);
      const releases = JSON.parse(raw);
      const cfg = loadConfig();
      const selected = selectDesktopRelease(releases, currentVersion, cfg.skippedUpdateVersion || '');
      const checkedAt = new Date().toISOString();
      if (!selected || !selected.isNewer) {
        logger.info(`[updater] up-to-date | current: ${currentVersion} | latest: ${selected?.version || 'none'}`);
        return emit({ status: 'up-to-date', release: selected, checkedAt, error: '', downloadedPath: null, verifiedSha256: null });
      }
      if (!manual && selected.isSkipped) {
        logger.info(`[updater] skipped version ${selected.version} during background check`);
        return emit({ status: 'up-to-date', release: selected, checkedAt, error: '' });
      }
      logger.info(`[updater] update available | current: ${currentVersion} | latest: ${selected.version}`);
      return emit({ status: 'available', release: selected, checkedAt, error: '' });
    } catch (error) {
      const message = sanitizeErrorMessage(error);
      logger.warn(`[updater] check failed | ${message}`);
      return emit({ status: 'error', error: message, checkedAt: new Date().toISOString() });
    }
  }

  async function resolveExpectedSha256(release) {
    if (release.sha256) return release.sha256;
    if (!release.sha256SumsUrl) return null;
    const text = await fetchText(release.sha256SumsUrl, userAgent);
    return parseSha256Sums(text, release.assetName);
  }

  async function downloadUpdate() {
    if (state.status === 'downloading' || state.status === 'verifying' || state.status === 'installing') {
      return { success: false, code: 'BUSY' };
    }
    const release = state.release;
    if (!release || !release.isNewer || !isAllowedUpdateUrl(release.downloadUrl)) {
      return { success: false, code: 'NO_UPDATE' };
    }
    const safeFileName = path.basename(release.assetName).replace(/[^a-zA-Z0-9._-]/g, '_');
    const finalPath = path.join(updatesDir, safeFileName);
    const partPath = `${finalPath}.part`;

    await fs.promises.mkdir(updatesDir, { recursive: true });
    const space = checkDiskSpace(updatesDir, release.size || 0);
    if (!space.ok) {
      const message = 'Not enough free disk space to download this update safely.';
      emit({ status: 'error', error: message });
      return { success: false, code: 'NO_SPACE', error: message };
    }
    await fs.promises.unlink(partPath).catch(() => {});

    const controller = new AbortController();
    downloadController = controller;
    lastProgressEmit = 0;
    emit({ status: 'downloading', percent: 0, receivedBytes: 0, totalBytes: release.size || 0, error: '', downloadedPath: null, verifiedSha256: null });

    try {
      const expectedSha256 = await resolveExpectedSha256(release);
      if (!expectedSha256) {
        throw new Error('Release is missing a SHA-256 checksum; refusing unverified download.');
      }
      const res = await requestWithRedirects(release.downloadUrl, {
        headers: { 'User-Agent': userAgent, Accept: 'application/octet-stream' },
        timeoutMs: DOWNLOAD_TIMEOUT_MS,
        signal: controller.signal
      });
      const contentLength = Number(res.headers['content-length']) || release.size || 0;
      let received = 0;
      const hash = crypto.createHash('sha256');
      const out = fs.createWriteStream(partPath);

      await new Promise((resolve, reject) => {
        const fail = (err) => {
          out.destroy();
          res.destroy();
          reject(err);
        };
        res.on('data', (chunk) => {
          received += chunk.length;
          if (received > MAX_INSTALLER_BYTES) {
            fail(new Error('Installer exceeded maximum allowed size.'));
            return;
          }
          hash.update(chunk);
          const now = Date.now();
          if (now - lastProgressEmit >= 120 || (contentLength && received >= contentLength)) {
            lastProgressEmit = now;
            const percent = contentLength > 0 ? Math.min(100, Math.round((received / contentLength) * 100)) : 0;
            emit({ status: 'downloading', percent, receivedBytes: received, totalBytes: contentLength });
          }
        });
        res.on('error', fail);
        out.on('error', fail);
        out.on('finish', resolve);
        res.pipe(out);
      });

      emit({ status: 'verifying', percent: 100, receivedBytes: received, totalBytes: contentLength || received });
      const actualSha256 = hash.digest('hex').toLowerCase();
      const match = Buffer.byteLength(actualSha256) === Buffer.byteLength(expectedSha256) &&
        crypto.timingSafeEqual(Buffer.from(actualSha256), Buffer.from(expectedSha256));
      if (!match) {
        throw new Error('SHA-256 verification failed. The download was discarded.');
      }
      await fs.promises.rename(partPath, finalPath);
      logger.info(`[updater] download verified | version: ${release.version} | bytes: ${received}`);
      emit({ status: 'ready', percent: 100, receivedBytes: received, totalBytes: contentLength || received, downloadedPath: finalPath, verifiedSha256: actualSha256, error: '' });
      return { success: true, state: getState() };
    } catch (error) {
      await fs.promises.unlink(partPath).catch(() => {});
      await fs.promises.unlink(finalPath).catch(() => {});
      if (error?.code === 'CANCELLED') {
        logger.info('[updater] download cancelled');
        emit({ status: 'available', percent: 0, receivedBytes: 0, error: '' });
        return { success: false, code: 'CANCELLED' };
      }
      const message = sanitizeErrorMessage(error);
      logger.warn(`[updater] download failed | ${message}`);
      emit({ status: 'error', error: message, percent: 0, receivedBytes: 0 });
      return { success: false, error: message };
    } finally {
      if (downloadController === controller) downloadController = null;
    }
  }

  function cancelDownload() {
    if (downloadController) {
      downloadController.abort();
      downloadController = null;
    }
    return getState();
  }

  function backupConfigRaw() {
    try {
      if (fs.existsSync(configPath)) {
        const backupPath = `${configPath}.pre-update.bak`;
        fs.copyFileSync(configPath, backupPath);
      }
      return true;
    } catch (error) {
      logger.warn(`[updater] config backup failed | ${sanitizeErrorMessage(error)}`);
      return false;
    }
  }

  async function installUpdate() {
    if (!app.isPackaged) {
      return { success: false, code: 'DEV_MODE', error: 'Running from source. Download the release from GitHub to install.' };
    }
    if (state.status !== 'ready' || !state.downloadedPath || !state.verifiedSha256) {
      return { success: false, code: 'NOT_READY' };
    }
    const installerPath = state.downloadedPath;
    if (!fs.existsSync(installerPath)) {
      emit({ status: 'available', downloadedPath: null, verifiedSha256: null, error: 'Downloaded installer is missing.' });
      return { success: false, code: 'MISSING_FILE' };
    }
    // Re-verify immediately before executing.
    const actualSha256 = await sha256File(installerPath).catch(() => '');
    const match = actualSha256.length === state.verifiedSha256.length &&
      crypto.timingSafeEqual(Buffer.from(actualSha256), Buffer.from(state.verifiedSha256));
    if (!match) {
      await fs.promises.unlink(installerPath).catch(() => {});
      emit({ status: 'error', downloadedPath: null, verifiedSha256: null, error: 'Installer integrity check failed before launch.' });
      return { success: false, code: 'BAD_CHECKSUM' };
    }

    flushConfigImmediately();
    backupConfigRaw();
    emit({ status: 'installing', error: '' });
    try {
      const currentExe = app.getPath('exe');
      const installDir = path.dirname(currentExe);
      const exeName = path.basename(currentExe);
      const backupDir = path.join(path.dirname(installDir), 'VoiceToClipboard-previous');
      const backupSpace = checkDiskSpace(path.dirname(backupDir), directoryBytesSync(installDir));
      if (!backupSpace.ok) {
        throw new Error('Not enough free disk space to back up the previous version before updating.');
      }
      const previousExe = await backupInstallDir(installDir, backupDir, exeName);
      recordPendingUpdate(canonicalUserDataPath, {
        previousVersion: currentVersion,
        previousDir: backupDir,
        previousExe,
        targetVersion: state.release?.version || ''
      });
      const child = spawn(installerPath, buildInstallerArgs(), {
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      });
      child.unref();
      logger.info(`[updater] launching installer with rollback backup | from: ${currentVersion} | to: ${state.release?.version || '?'}`);
      setTimeout(() => app.quit(), 250);
      return { success: true };
    } catch (error) {
      const message = sanitizeErrorMessage(error);
      logger.error(`[updater] failed to launch installer | ${message}`);
      emit({ status: 'error', error: message });
      return { success: false, error: message };
    }
  }

  function revertToPrevious() {
    const backup = hasPreviousBackup(canonicalUserDataPath);
    if (!backup) return { success: false, code: 'NO_BACKUP', error: 'No previous version backup is available.' };
    flushConfigImmediately();
    try {
      if (typeof app.releaseSingleInstanceLock === 'function') app.releaseSingleInstanceLock();
      const child = spawn(backup.previousExe, ['--rolled-back'], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      });
      child.unref();
      logger.info(`[updater] manually reverting to previous version | version: ${backup.previousVersion}`);
      setTimeout(() => app.exit(0), 150);
      return { success: true };
    } catch (error) {
      const message = sanitizeErrorMessage(error);
      logger.error(`[updater] manual revert failed | ${message}`);
      return { success: false, error: message };
    }
  }

  function skipVersion(version) {
    const clean = typeof version === 'string' ? version.trim() : '';
    saveConfig({ skippedUpdateVersion: clean });
    return emit({ status: clean ? 'up-to-date' : state.status, skippedVersion: clean });
  }

  function setAutoCheck(enabled) {
    const value = enabled !== false;
    saveConfig({ autoCheckUpdates: value });
    return emit({ autoCheck: value });
  }

  function openReleasePage() {
    const url = state.release?.htmlUrl || (repo ? `https://github.com/${repo.owner}/${repo.repo}/releases` : '');
    if (url && isAllowedUpdateUrl(url)) {
      shell.openExternal(url).catch(() => {});
      return true;
    }
    return false;
  }

  return {
    getState,
    checkForUpdates,
    downloadUpdate,
    cancelDownload,
    installUpdate,
    revertToPrevious,
    skipVersion,
    setAutoCheck,
    openReleasePage,
    cleanupOldDownloads
  };
}

module.exports = { createUpdater };
