// Settings navigation and write-only Gemini controls.
(function () {
    const byId = id => document.getElementById(id);
    const buttons = document.querySelectorAll('.settings-nav button');
    for (const button of buttons) {
        button.addEventListener('click', () => {
            for (const item of buttons) {
                const panel = byId(item.getAttribute('aria-controls'));
                panel.hidden = item !== button;
                if (panel.hidden) item.removeAttribute('aria-current');
                else item.setAttribute('aria-current', 'page');
            }
            document.querySelector('.modal-body').scrollTop = 0;
            if (byId('panel-record').hidden) window.VTC.audio.stopMicTest();
            else window.VTC.audio.populateMicDevices();
            if (!byId('panel-history').hidden) {
                window.VTC.settings.renderHistoryList(byId('history-search-input').value);
            }
            if (byId('panel-speech').hidden) clearInput();
        });
    }

    const input = byId('api-key-input');
    const save = byId('save-key-btn');
    const remove = byId('remove-key-btn');
    const error = byId('access-error');
    const t = (...args) => window.VTC.i18n.t(...args);
    let busy = false;

    function clearInput() {
        input.value = '';
        save.disabled = true;
        error.textContent = '';
    }

    function showAccess(status) {
        const source = status?.source || 'none';
        const message = {
            env: 'gemini.envKeyNote', override: 'gemini.keySaved',
            config: 'gemini.legacy', none: 'gemini.noKey'
        }[source];
        byId('api-key-note').textContent = t(message);
        remove.hidden = !status?.hasSaved;
        remove.textContent = t(status?.hasEnvironment && source === 'override'
            ? 'gemini.restore' : 'footer.removeKey');
    }

    async function updateAccess(removing) {
        if (busy || (!removing && save.disabled)) return;
        busy = true;
        input.disabled = save.disabled = remove.disabled = true;
        error.textContent = '';
        try {
            const result = await (removing ? window.api.removeApiKey() : window.api.saveApiKey(input.value));
            if (!result?.success) throw new Error();
            clearInput();
            showAccess(await window.api.getApiKeyStatus());
        } catch {
            error.textContent = t('gemini.saveFailed');
        } finally {
            busy = false;
            input.disabled = remove.disabled = false;
            save.disabled = !input.value.trim();
        }
    }

    input.addEventListener('input', () => { save.disabled = busy || !input.value.trim(); });
    input.addEventListener('keydown', event => {
        if (event.key === 'Enter' && !event.isComposing) updateAccess(false);
    });
    save.addEventListener('click', () => updateAccess(false));
    remove.addEventListener('click', () => updateAccess(true));
    byId('gemini-model').addEventListener('change', () => window.VTC.settings.autoSaveSettings());
    window.VTC.panels = { showAccess, clearInput };
})();
