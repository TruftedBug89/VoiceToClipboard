// Only the main process can resolve a source. An explicit override must
// never silently send audio to a different account if decryption fails.
function selectSource({ override, environment, legacy }) {
    if (override) return 'override';
    if (environment) return 'env';
    return legacy ? 'config' : 'none';
}

function sourceStatus(config, environment) {
    const legacyEntries = Array.isArray(config.apiKeys) ? config.apiKeys : [];
    const legacyKeys = [...new Set([config.apiKey, ...legacyEntries].filter(v => typeof v === 'string' && v.trim()).map(v => v.trim()))];
    const legacy = legacyKeys.length > 0;
    const override = Boolean(config.encryptedApiKeys);
    const source = selectSource({ override, environment, legacy });
    return {
        source, hasKey: source !== 'none', hasSaved: override || legacy,
        hasEnvironment: Boolean(environment),
        count: source === 'none' ? 0 : source === 'config' ? legacyKeys.length : 1
    };
}

function protectOverride(value, storage) {
    if (typeof value !== 'string' || !value.trim() || value.length > 512 || /\s/.test(value.trim())) return null;
    try {
        if (!storage.isEncryptionAvailable()) return null;
        return storage.encryptString(value.trim()).toString('base64');
    } catch {
        return null;
    }
}

function resolveAccess(config, environment, storage) {
    switch (sourceStatus(config, environment).source) {
        case 'override':
            try {
                const saved = storage.decryptString(Buffer.from(config.encryptedApiKeys, 'base64'));
                return saved ? [saved] : [];
            } catch {
                return [];
            }
        case 'env': return [environment];
        case 'config': {
            const entries = Array.isArray(config.apiKeys) ? config.apiKeys : [];
            return [...new Set([config.apiKey, ...entries].filter(v => typeof v === 'string' && v.trim()).map(v => v.trim()))];
        }
        default: return [];
    }
}

module.exports = { selectSource, sourceStatus, protectOverride, resolveAccess };
