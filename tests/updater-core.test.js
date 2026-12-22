// tests/updater-core.test.js
// Unit tests for pure GitHub Releases updater helpers.
const assert = require('node:assert/strict');
const test = require('node:test');
const {
    isAllowedUpdateUrl,
    parseSemver,
    compareSemver,
    parseAssetDigest,
    parseSha256Sums,
    selectDesktopRelease,
    parseRepoSlug,
    buildInstallerArgs
} = require('../src/main/updater-core');

const HASH = 'a'.repeat(64);
const HASH2 = 'b'.repeat(64);

test('semver parser rejects android tags and orders releases cleanly', () => {
    assert.equal(parseSemver('android-v5.3.2'), null);
    assert.equal(parseSemver('latest'), null);
    assert.deepEqual(parseSemver('v5.3.0'), { major: 5, minor: 3, patch: 0, prerelease: [], raw: '5.3.0' });
    assert.equal(compareSemver('5.3.1', '5.3.0'), 1);
    assert.equal(compareSemver('v5.2.0', '5.3.0'), -1);
    assert.equal(compareSemver('5.3.0', '5.3.0'), 0);
    assert.equal(compareSemver('5.3.0', '5.3.0-beta.1'), 1);
});

test('host allowlist enforces HTTPS on GitHub hosts only', () => {
    assert.equal(isAllowedUpdateUrl('https://api.github.com/repos/a/b/releases'), true);
    assert.equal(isAllowedUpdateUrl('https://github.com/TruftedBug89/VoiceToClipboard/releases/download/v5.4.0/app.exe'), true);
    assert.equal(isAllowedUpdateUrl('http://github.com/a/b'), false);
    assert.equal(isAllowedUpdateUrl('https://evil.example/app.exe'), false);
    assert.equal(isAllowedUpdateUrl('file:///C:/temp/app.exe'), false);
});

test('selectDesktopRelease ignores android, drafts, prereleases and picks highest desktop Setup.exe', () => {
    const releases = [
        {
            tag_name: 'android-v9.9.9',
            draft: false,
            prerelease: false,
            assets: [{ name: 'VoiceToClipboard-full-release.apk', browser_download_url: 'https://github.com/x/y/a.apk' }]
        },
        {
            tag_name: 'v6.0.0',
            draft: true,
            prerelease: false,
            assets: [{ name: 'VoiceToClipboard-6.0.0-Setup.exe', browser_download_url: 'https://github.com/x/y/6.exe' }]
        },
        {
            tag_name: 'v5.5.0-rc.1',
            draft: false,
            prerelease: true,
            assets: [{ name: 'VoiceToClipboard-5.5.0-Setup.exe', browser_download_url: 'https://github.com/x/y/55.exe' }]
        },
        {
            tag_name: 'v5.4.0',
            draft: false,
            prerelease: false,
            name: 'Desktop 5.4.0',
            body: 'Faster warm start',
            html_url: 'https://github.com/TruftedBug89/VoiceToClipboard/releases/tag/v5.4.0',
            assets: [
                { name: 'VoiceToClipboard-5.4.0-portable.exe', browser_download_url: 'https://github.com/TruftedBug89/VoiceToClipboard/releases/download/v5.4.0/portable.exe' },
                { name: 'VoiceToClipboard-5.4.0-Setup.exe', browser_download_url: 'https://github.com/TruftedBug89/VoiceToClipboard/releases/download/v5.4.0/setup.exe', size: 12345, digest: `sha256:${HASH}` },
                { name: 'SHA256SUMS.txt', browser_download_url: 'https://github.com/TruftedBug89/VoiceToClipboard/releases/download/v5.4.0/SHA256SUMS.txt' }
            ]
        },
        {
            tag_name: 'v5.2.0',
            draft: false,
            prerelease: false,
            assets: [{ name: 'VoiceToClipboard-5.2.0-Setup.exe', browser_download_url: 'https://github.com/TruftedBug89/VoiceToClipboard/releases/download/v5.2.0/setup.exe' }]
        }
    ];
    const picked = selectDesktopRelease(releases, '5.3.0', '5.4.0');
    assert.equal(picked.version, '5.4.0');
    assert.equal(picked.assetName, 'VoiceToClipboard-5.4.0-Setup.exe');
    assert.equal(picked.sha256, HASH);
    assert.equal(picked.isNewer, true);
    assert.equal(picked.isSkipped, true);
});

test('checksum and repo helpers handle standard GitHub formats', () => {
    assert.equal(parseAssetDigest(`sha256:${HASH.toUpperCase()}`), HASH);
    assert.equal(parseAssetDigest('md5:1234'), null);
    const sums = `${HASH}  VoiceToClipboard-5.4.0-Setup.exe\n${HASH2} *other.exe\n`;
    assert.equal(parseSha256Sums(sums, 'VoiceToClipboard-5.4.0-Setup.exe'), HASH);
    assert.equal(parseSha256Sums(sums, 'missing.exe'), null);
    assert.deepEqual(parseRepoSlug('https://github.com/TruftedBug89/VoiceToClipboard.git'), { owner: 'TruftedBug89', repo: 'VoiceToClipboard' });
    assert.deepEqual(buildInstallerArgs(), ['/S', '--updated', '--force-run']);
});
