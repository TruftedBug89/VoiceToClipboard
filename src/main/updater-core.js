// src/main/updater-core.js
// Pure helpers for the opt-in GitHub Releases updater: semver parsing, desktop-release
// filtering (skipping android-* tags), host allowlisting, and checksum extraction.

const ALLOWED_UPDATE_HOSTS = Object.freeze([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com'
]);

const SHA256_HEX = /^[a-f0-9]{64}$/i;
const DESKTOP_TAG = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Checks that a URL uses HTTPS and points at an allowlisted GitHub host.
 * @param {string} rawUrl
 * @returns {boolean}
 */
function isAllowedUpdateUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl));
    return parsed.protocol === 'https:' && ALLOWED_UPDATE_HOSTS.includes(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

/**
 * Parses a desktop semver tag (rejects android-* and malformed strings).
 * @param {string} tag
 * @returns {{major: number, minor: number, patch: number, prerelease: string[], raw: string}|null}
 */
function parseSemver(tag) {
  const match = DESKTOP_TAG.exec(String(tag || '').trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ? match[4].split('.') : [],
    raw: `${match[1]}.${match[2]}.${match[3]}${match[4] ? `-${match[4]}` : ''}`
  };
}

/**
 * Compares two semver strings. Returns -1, 0, or 1.
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1;
  }
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const max = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < max; i++) {
    const ia = pa.prerelease[i];
    const ib = pb.prerelease[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    if (ia === ib) continue;
    const na = /^\d+$/.test(ia);
    const nb = /^\d+$/.test(ib);
    if (na && nb) return Number(ia) > Number(ib) ? 1 : -1;
    if (na !== nb) return na ? -1 : 1;
    return ia > ib ? 1 : -1;
  }
  return 0;
}

/**
 * Extracts a lowercase 64-hex SHA-256 digest from a GitHub asset digest string.
 * @param {string} digest
 * @returns {string|null}
 */
function parseAssetDigest(digest) {
  if (typeof digest !== 'string') return null;
  const match = /^sha256:([a-f0-9]{64})$/i.exec(digest.trim());
  return match ? match[1].toLowerCase() : null;
}

/**
 * Finds a matching SHA-256 checksum inside a SHA256SUMS.txt body.
 * @param {string} text
 * @param {string} fileName
 * @returns {string|null}
 */
function parseSha256Sums(text, fileName) {
  if (typeof text !== 'string' || !fileName) return null;
  const target = fileName.toLowerCase();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([a-f0-9]{64})\s+\*?(.+?)\s*$/i.exec(line);
    if (!match) continue;
    const name = match[2].replace(/^.*[/\\]/, '').toLowerCase();
    if (name === target && SHA256_HEX.test(match[1])) return match[1].toLowerCase();
  }
  return null;
}

/**
 * Picks the highest stable Windows desktop release containing an NSIS setup executable.
 * @param {Array<object>} releases
 * @param {string} currentVersion
 * @param {string} [skippedVersion]
 * @returns {object|null}
 */
function selectDesktopRelease(releases, currentVersion, skippedVersion = '') {
  if (!Array.isArray(releases)) return null;
  let best = null;
  for (const release of releases) {
    if (!release || release.draft || release.prerelease) continue;
    const parsed = parseSemver(release.tag_name);
    if (!parsed) continue;
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const installer = assets.find((a) => a && /^VoiceToClipboard-.+-Setup\.exe$/i.test(String(a.name || '')))
      || assets.find((a) => a && /\.exe$/i.test(String(a.name || '')) && !/portable/i.test(String(a.name || '')));
    if (!installer || !isAllowedUpdateUrl(installer.browser_download_url)) continue;
    if (!best || compareSemver(parsed.raw, best.version) > 0) {
      const sumsAsset = assets.find((a) => a && /^SHA256SUMS\.txt$/i.test(String(a.name || '')));
      const sumsUrl = sumsAsset && isAllowedUpdateUrl(sumsAsset.browser_download_url)
        ? sumsAsset.browser_download_url : null;
      const htmlUrl = typeof release.html_url === 'string' && isAllowedUpdateUrl(release.html_url)
        ? release.html_url : '';
      best = {
        version: parsed.raw,
        tagName: String(release.tag_name),
        name: String(release.name || release.tag_name),
        publishedAt: typeof release.published_at === 'string' ? release.published_at : '',
        notes: truncateNotes(release.body),
        htmlUrl,
        assetName: String(installer.name),
        downloadUrl: String(installer.browser_download_url),
        size: Number.isFinite(installer.size) ? installer.size : 0,
        sha256: parseAssetDigest(installer.digest),
        sha256SumsUrl: sumsUrl
      };
    }
  }
  if (!best) return null;
  const isNewer = compareSemver(best.version, currentVersion) > 0;
  const isSkipped = !!skippedVersion && compareSemver(best.version, skippedVersion) === 0;
  return { ...best, isNewer, isSkipped };
}

/**
 * Strips excessive length from release notes for safe plain-text display.
 * @param {string} body
 * @param {number} [maxLen]
 * @returns {string}
 */
function truncateNotes(body, maxLen = 1200) {
  if (typeof body !== 'string') return '';
  const cleaned = body.trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen).trimEnd()}...`;
}

/**
 * Parses `owner/repo` from a GitHub repository URL.
 * @param {string} repoUrl
 * @returns {{owner: string, repo: string}|null}
 */
function parseRepoSlug(repoUrl) {
  const match = /github\.com[:/]([^/\s]+)\/([^/\s#?]+?)(?:\.git)?$/i.exec(String(repoUrl || '').trim());
  if (!match) return null;
  return { owner: match[1], repo: match[2] };
}

/**
 * Arguments for launching an electron-builder one-click NSIS installer silently with relaunch.
 * @returns {string[]}
 */
function buildInstallerArgs() {
  return ['/S', '--updated', '--force-run'];
}

module.exports = {
  ALLOWED_UPDATE_HOSTS,
  isAllowedUpdateUrl,
  parseSemver,
  compareSemver,
  parseAssetDigest,
  parseSha256Sums,
  selectDesktopRelease,
  truncateNotes,
  parseRepoSlug,
  buildInstallerArgs
};
