// The checkbox stays optimistic while its latest save is pending. A delayed initial read,
// older reply or failed save must not overwrite a newer click or tray change.
(function () {
    const checkbox = document.getElementById('live-dictation-checkbox');
    if (!checkbox) return;
    let confirmed = checkbox.checked;
    let revision = 0;
    let pending = null;

    function apply(snapshot) {
        if (typeof snapshot?.liveDictation !== 'boolean') return;
        ++revision;
        confirmed = snapshot.liveDictation;
        if (!pending) checkbox.checked = confirmed;
    }

    async function refresh() {
        const version = revision;
        try {
            const snapshot = await window.api?.getSttConfig?.();
            if (version === revision) apply(snapshot);
        } catch { /* Keep the last confirmed state. */ }
    }

    checkbox.addEventListener('change', async () => {
        const wanted = checkbox.checked;
        const request = pending = ++revision;
        let result;
        try { result = await window.api?.setLiveDictation?.(wanted); }
        catch { /* Reconcile a rejected IPC call against the saved configuration. */ }
        if (pending !== request) return;
        pending = null;
        if (result?.success && revision === request) confirmed = result.liveDictation ?? wanted;
        checkbox.checked = confirmed;
        if (!result?.success) await refresh();
    });

    window.api?.on?.('settings-changed', apply);
    refresh();
})();
