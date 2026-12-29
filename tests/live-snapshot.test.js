const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createRequire } = require('node:module');
const vm = require('node:vm');
const { getModelKey } = require('../stt/model-registry');

// Keep the real migration and snapshot logic but never load or write a user profile.
function isolatedStore() {
    const filename = require.resolve('../src/main/config-store');
    const load = createRequire(filename);
    const module = { exports: {} };
    vm.runInNewContext(fs.readFileSync(filename, 'utf8'), {
        module, process: { env: { APPDATA: 'unused' } },
        require(name) {
            if (name === 'electron') return {};
            if (name === 'fs') return { existsSync: () => false };
            return load(name);
        },
        setTimeout() {}, clearTimeout() {}
    }, { filename });
    return module.exports;
}

for (const enabled of [false, true]) {
    test(`late model check cannot undo Live switching to ${enabled}`, async () => {
        const store = isolatedStore();
        store.saveConfig({ liveDictation: !enabled });
        let finish;
        const pending = store.getSettingsSnapshot({
            getStatus: () => new Promise(resolve => { finish = resolve; })
        });
        store.saveConfig({ liveDictation: enabled });
        const latest = await store.getSettingsSnapshot({ getStatus: async () => ({ installed: true }) });
        assert.equal(latest.liveDictation, enabled);
        finish({ installed: true });
        assert.equal((await pending).liveDictation, enabled);
    });
}

test('switching models and Live together reports availability for the new model', async () => {
    const store = isolatedStore();
    store.saveConfig({ localTier: 'tiny', liveDictation: true });
    const checked = [];
    const pending = store.getSettingsSnapshot({
        async getStatus(key) {
            checked.push(key);
            return { installed: key === getModelKey('mini') };
        }
    });
    store.saveConfig({ localTier: 'mini', liveDictation: false });
    const snapshot = await pending;
    assert.deepEqual(checked, [getModelKey('tiny'), getModelKey('mini')]);
    assert.equal(snapshot.localModelKey, getModelKey('mini'));
    assert.equal(snapshot.isDownloaded, true);
    assert.equal(snapshot.liveDictation, false);
});
