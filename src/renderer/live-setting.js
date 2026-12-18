// src/renderer/live-setting.js
// Settings switch for live dictation. It saves on its own channel because the tray menu and the
// settings window change the same value, and the settings form does not carry this field.
(function () {
    const checkbox = document.getElementById('live-dictation-checkbox');
    if (!checkbox) return;

    function apply(snapshot) {
        if (snapshot && typeof snapshot.liveDictation === 'boolean') checkbox.checked = snapshot.liveDictation;
    }

    checkbox.addEventListener('change', async () => {
        const wanted = checkbox.checked;
        const result = await window.api?.setLiveDictation?.(wanted).catch(() => null);
        // An unchanged config must leave the switch showing the real value.
        if (!result?.success) checkbox.checked = !wanted;
    });

    window.api?.on?.('settings-changed', apply);
    window.api?.getSttConfig?.().then(apply).catch(() => {});
})();
