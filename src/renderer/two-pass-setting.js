// src/renderer/two-pass-setting.js
// Settings controls for hybrid two-pass refinement (Pass 1 preview -> Pass 2 refine on stop).
(function () {
    const byId = (id) => document.getElementById(id);
    const enabledEl = byId('two-pass-checkbox');
    const optionsEl = byId('two-pass-options');
    const modelEl = byId('refine-model-select');
    const langEl = byId('refine-language-select');
    const polishEl = byId('refine-polish-checkbox');
    const statusEl = byId('two-pass-status');
    if (!enabledEl || !optionsEl || !modelEl || !langEl || !polishEl || !statusEl) return;

    const t = (key, vars, fallback) => window.VTC?.i18n?.t(key, vars, fallback) || fallback || key;
    let lastSnapshot = null;
    let lastStatus = null;

    function modelLabel(key) {
        if (key === 'gemini') return t('engine.gemini', null, 'Gemini cloud');
        return t('model.' + key + '.name', null, key);
    }

    function renderModelOptions() {
        const current = lastSnapshot?.refineModelKey || modelEl.value || 'auto';
        const installed = Array.isArray(lastStatus?.installedKeys) ? lastStatus.installedKeys : [];
        const hasGemini = lastStatus?.hasGeminiKey === true;
        modelEl.replaceChildren();
        modelEl.add(new Option(t('twoPass.model.auto', null, 'Auto (best installed)'), 'auto'));
        for (const key of installed) {
            modelEl.add(new Option(modelLabel(key), key));
        }
        if (hasGemini) {
            modelEl.add(new Option(t('twoPass.model.gemini', null, 'Gemini cloud (audio)'), 'gemini'));
        }
        const exists = [...modelEl.options].some((o) => o.value === current);
        modelEl.value = exists ? current : 'auto';
    }

    function renderStatus() {
        if (!enabledEl.checked) {
            statusEl.textContent = '';
            return;
        }
        const effective = lastStatus?.effectiveModelKey;
        const hasGemini = lastStatus?.hasGeminiKey === true;
        if (effective) {
            statusEl.textContent = t('twoPass.status.active', { model: modelLabel(effective) }, `Refines with: ${modelLabel(effective)}`);
        } else if (polishEl.checked && hasGemini) {
            statusEl.textContent = t('twoPass.status.polishOnly', null, 'Polishes text with Gemini on stop.');
        } else {
            statusEl.textContent = t('twoPass.status.none', null, 'Install a stronger model (Parakeet v3, Canary 180M, or Whisper Small) or add a Gemini key for text polish.');
        }
        polishEl.disabled = !hasGemini && !polishEl.checked;
    }

    function apply(snapshot) {
        if (!snapshot) return;
        lastSnapshot = snapshot;
        enabledEl.checked = snapshot.twoPassEnabled === true;
        optionsEl.hidden = !enabledEl.checked;
        langEl.value = snapshot.refineLanguage || 'auto';
        polishEl.checked = snapshot.refinePolishGemini === true;
        renderModelOptions();
        renderStatus();
    }

    async function refreshStatus() {
        const status = await window.api?.getRefineStatus?.().catch(() => null);
        if (!status) return;
        lastStatus = status;
        renderModelOptions();
        renderStatus();
    }

    async function save() {
        optionsEl.hidden = !enabledEl.checked;
        const result = await window.api?.setTwoPassSettings?.({
            twoPassEnabled: enabledEl.checked,
            refineModelKey: modelEl.value || 'auto',
            refineLanguage: langEl.value || 'auto',
            refinePolishGemini: polishEl.checked
        }).catch(() => null);
        if (result?.success) {
            lastStatus = {
                effectiveModelKey: result.effectiveModelKey,
                installedKeys: result.installedKeys,
                hasGeminiKey: result.hasGeminiKey
            };
            renderModelOptions();
            renderStatus();
        }
    }

    enabledEl.addEventListener('change', save);
    modelEl.addEventListener('change', save);
    langEl.addEventListener('change', save);
    polishEl.addEventListener('change', save);

    window.api?.on?.('settings-changed', (snapshot) => {
        apply(snapshot);
        refreshStatus();
    });
    window.api?.on?.('models-changed', () => refreshStatus());
    Promise.all([
        window.api?.getSttConfig?.().catch(() => null),
        window.api?.getRefineStatus?.().catch(() => null)
    ]).then(([snapshot, status]) => {
        if (status) lastStatus = status;
        if (snapshot) apply(snapshot);
    });
})();
