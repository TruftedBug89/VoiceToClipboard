// src/main/update-guard.js
// Always-available single-version backup and crash-loop rollback guard for updates.
// Pure filesystem + state logic (Electron hooks are injected) so every path is unit-testable.

const fs = require('fs');
const path = require('path');

// Electron patches `fs` to treat `.asar` files as virtual directories, which causes
// recursive copies of the install folder to fail with "Invalid package ... app.asar".
// Use `original-fs` inside Electron so archives are measured and copied as plain files.
let rawFs = fs;
if (process.versions && process.versions.electron) {
  try { rawFs = require('original-fs'); } catch { rawFs = fs; }
}

const UPDATE_STATE_FILE = 'update-state.json';
const CONFIG_BACKUP_SUFFIX = '.pre-update.bak';
const MIN_FREE_SPACE_BUFFER_BYTES = 250 * 1024 * 1024;
const MAX_BOOT_ATTEMPTS = 2;

function statePathIn(userDataPath) {
  return path.join(userDataPath, UPDATE_STATE_FILE);
}

function readUpdateState(userDataPath) {
  try {
    const file = statePathIn(userDataPath);
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeUpdateState(userDataPath, state) {
  const file = statePathIn(userDataPath);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(userDataPath, { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return state;
}

/**
 * Computes approximate byte size of a directory recursively.
 * @param {string} dirPath
 * @returns {number}
 */
function directoryBytesSync(dirPath, fsImpl = rawFs) {
  let total = 0;
  try {
    for (const entry of fsImpl.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory()) total += directoryBytesSync(full, fsImpl);
      else total += fsImpl.lstatSync(full).size;
    }
  } catch {}
  return total;
}

/**
 * Checks whether the volume containing `targetDir` has enough free space.
 * Returns `{ ok: true, freeBytes }` or `{ ok: false, freeBytes, requiredBytes }`.
 */
function checkDiskSpace(targetDir, requiredBytes) {
  try {
    fs.mkdirSync(targetDir, { recursive: true });
    if (typeof fs.statfsSync !== 'function') return { ok: true, freeBytes: null };
    const stat = fs.statfsSync(targetDir);
    const freeBytes = Number(stat.bavail) * Number(stat.bsize);
    const needed = Math.max(0, Number(requiredBytes) || 0) + MIN_FREE_SPACE_BUFFER_BYTES;
    return { ok: freeBytes >= needed, freeBytes, requiredBytes: needed };
  } catch {
    return { ok: true, freeBytes: null };
  }
}

async function copyTree(src, dst, fsImpl = rawFs) {
  await fsImpl.promises.mkdir(dst, { recursive: true });
  const entries = await fsImpl.promises.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      await copyTree(srcPath, dstPath, fsImpl);
    } else if (entry.isSymbolicLink()) {
      const target = await fsImpl.promises.readlink(srcPath);
      await fsImpl.promises.symlink(target, dstPath);
    } else {
      await fsImpl.promises.copyFile(srcPath, dstPath);
    }
  }
}

/**
 * Atomically backs up `installDir` to `backupDir` via a sibling staging folder so
 * an interrupted copy never destroys the previous backup or leaves stale staging files.
 */
async function backupInstallDir(installDir, backupDir, exeName, fsImpl = rawFs) {
  const parent = path.dirname(backupDir);
  const stageDir = `${backupDir}.staging-${process.pid}`;
  const oldDir = `${backupDir}.old-${process.pid}`;
  let movedOld = false;
  await fsImpl.promises.mkdir(parent, { recursive: true });
  await fsImpl.promises.rm(stageDir, { recursive: true, force: true });
  await fsImpl.promises.rm(oldDir, { recursive: true, force: true });

  try {
    await copyTree(installDir, stageDir, fsImpl);
    const stagedExe = path.join(stageDir, exeName);
    if (!fsImpl.existsSync(stagedExe)) {
      throw new Error('Backup verification failed: executable missing in snapshot.');
    }

    if (fsImpl.existsSync(backupDir)) {
      await fsImpl.promises.rename(backupDir, oldDir);
      movedOld = true;
    }
    await fsImpl.promises.rename(stageDir, backupDir);
    if (movedOld) {
      await fsImpl.promises.rm(oldDir, { recursive: true, force: true }).catch(() => {});
    }
    return path.join(backupDir, exeName);
  } catch (error) {
    if (movedOld && !fsImpl.existsSync(backupDir) && fsImpl.existsSync(oldDir)) {
      await fsImpl.promises.rename(oldDir, backupDir).catch(() => {});
    }
    await fsImpl.promises.rm(stageDir, { recursive: true, force: true }).catch(() => {});
    throw error;
  }
}

function hasPreviousBackup(userDataPath) {
  const state = readUpdateState(userDataPath);
  if (!state || !state.previousExe) return null;
  if (!fs.existsSync(state.previousExe)) return null;
  return {
    previousVersion: state.previousVersion || '',
    previousExe: state.previousExe,
    previousDir: state.previousDir || path.dirname(state.previousExe),
    rolledBackFrom: state.rolledBackFrom || ''
  };
}

/**
 * Restores `config.json.pre-update.bak` ONLY if `config.json` is missing or unreadable JSON,
 * so valid user settings are never overwritten.
 */
function restoreConfigIfBroken(configPath) {
  const backupPath = `${configPath}${CONFIG_BACKUP_SUFFIX}`;
  if (!fs.existsSync(backupPath)) return false;
  let valid = false;
  if (fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      valid = !!parsed && typeof parsed === 'object';
    } catch {
      valid = false;
    }
  }
  if (valid) return false;
  try {
    fs.copyFileSync(backupPath, configPath);
    return true;
  } catch {
    return false;
  }
}

/**
 * Records a pending update right before launching the NSIS installer.
 */
function recordPendingUpdate(userDataPath, { previousVersion, previousDir, previousExe, targetVersion }) {
  return writeUpdateState(userDataPath, {
    previousVersion: String(previousVersion || ''),
    previousDir: String(previousDir || ''),
    previousExe: String(previousExe || ''),
    targetVersion: String(targetVersion || ''),
    pending: true,
    bootAttempts: 0,
    rolledBackFrom: '',
    startedAt: new Date().toISOString(),
    healthyAt: ''
  });
}

/**
 * Evaluates startup health for a newly updated version.
 * Returns `{ action: 'none' | 'monitor' | 'rollback', state }`.
 */
function evaluateBootGuard(userDataPath, currentVersion) {
  const state = readUpdateState(userDataPath);
  if (!state || !state.pending) return { action: 'none', state };
  if (String(state.targetVersion || '') !== String(currentVersion || '')) {
    return { action: 'none', state };
  }
  const hasBackup = !!state.previousExe && fs.existsSync(state.previousExe);
  const attempts = (Number(state.bootAttempts) || 0) + 1;
  if (attempts >= MAX_BOOT_ATTEMPTS && hasBackup) {
    const next = writeUpdateState(userDataPath, {
      ...state,
      pending: false,
      bootAttempts: attempts,
      rolledBackFrom: String(currentVersion || ''),
      rolledBackAt: new Date().toISOString()
    });
    return { action: 'rollback', state: next };
  }
  const next = writeUpdateState(userDataPath, { ...state, bootAttempts: attempts });
  return { action: 'monitor', state: next };
}

/**
 * Marks the current version healthy so future startups skip the crash-loop counter.
 * Keeps `previousVersion` / `previousExe` intact for manual 1-click revert.
 */
function markBootHealthy(userDataPath, currentVersion) {
  const state = readUpdateState(userDataPath);
  if (!state || !state.pending) return state;
  if (String(state.targetVersion || '') !== String(currentVersion || '')) return state;
  return writeUpdateState(userDataPath, {
    ...state,
    pending: false,
    bootAttempts: 0,
    healthyAt: new Date().toISOString()
  });
}

/**
 * Marks rollback immediately (e.g. on an uncaught fatal exception on first boot).
 * Returns the backup exe path to launch, or null if no backup exists.
 */
function consumeRollbackTarget(userDataPath, currentVersion) {
  const state = readUpdateState(userDataPath);
  if (!state || !state.previousExe || !fs.existsSync(state.previousExe)) return null;
  if (!state.pending) return null;
  writeUpdateState(userDataPath, {
    ...state,
    pending: false,
    rolledBackFrom: String(currentVersion || state.targetVersion || ''),
    rolledBackAt: new Date().toISOString()
  });
  return state.previousExe;
}

module.exports = {
  UPDATE_STATE_FILE,
  CONFIG_BACKUP_SUFFIX,
  MAX_BOOT_ATTEMPTS,
  statePathIn,
  readUpdateState,
  writeUpdateState,
  directoryBytesSync,
  checkDiskSpace,
  backupInstallDir,
  hasPreviousBackup,
  restoreConfigIfBroken,
  recordPendingUpdate,
  evaluateBootGuard,
  markBootHealthy,
  consumeRollbackTarget
};
