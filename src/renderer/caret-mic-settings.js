// src/renderer/caret-mic-settings.js
// Dedicated Settings panel controller for the experimental input mic pill. It owns its controls,
// live preview and auto-save channel so the experiment stays isolated from the main settings form.

window.VTC = window.VTC || {};

(function () {
    const panel = document.getElementById('panel-caret');
    if (!panel) return;

    const byId = (id) => document.getElementById(id);
    const t = (key, fallback) => (window.VTC?.i18n?.t ? window.VTC.i18n.t(key, null, fallback) : fallback);
    const indicator = () => document.querySelector('.autosave-status');
    const FALLBACK_DEFAULTS = Object.freeze({
        palette: 'match', scale: 1, opacity: 1, offsetX: 0, offsetY: 0, placement: 'auto',
        showCount: true, showCancel: true, strictFields: true, autoHideMs: 2000, fadeMs: 120, pollMs: 250,
        animations: true, ripple: true, breathing: true, recordingPulse: true, animationSpeed: 'normal'
    });

    const controls = {
        enabled: byId('caret-enabled-checkbox'),
        strictFields: byId('caret-strict-checkbox'),
        showCount: byId('caret-count-checkbox'),
        showCancel: byId('caret-cancel-checkbox'),
        autoHideMs: byId('caret-autohide-slider'),
        fadeMs: byId('caret-fade-slider'),
        pollMs: byId('caret-poll-slider'),
        placement: byId('caret-placement-select'),
        offsetX: byId('caret-offset-x-slider'),
        offsetY: byId('caret-offset-y-slider'),
        scale: byId('caret-scale-slider'),
        opacity: byId('caret-opacity-slider'),
        palette: byId('caret-palette-select'),
        animations: byId('caret-animations-checkbox'),
        ripple: byId('caret-ripple-checkbox'),
        breathing: byId('caret-breathing-checkbox'),
        recordingPulse: byId('caret-pulse-checkbox'),
        animationSpeed: byId('caret-speed-select')
    };
    const labels = {
        autoHideMs: byId('caret-autohide-value'),
        fadeMs: byId('caret-fade-value'),
        pollMs: byId('caret-poll-value'),
        offsetX: byId('caret-offset-x-value'),
        offsetY: byId('caret-offset-y-value'),
        scale: byId('caret-scale-value'),
        opacity: byId('caret-opacity-value')
    };
    const preview = byId('caret-preview');
    const previewButtons = Array.from(document.querySelectorAll('[data-caret-preview]'));
    const resetBtn = byId('caret-reset-btn');
    const optionEls = Array.from(panel.querySelectorAll('[data-caret-option]'));

    let defaults = { ...FALLBACK_DEFAULTS };
    let widgetStyle = 'crimson';
    let previewMode = 'idle';
    let dirty = false;
    let saveTimer = null;
    let saveQueue = Promise.resolve();

    function setCheck(el, value) {
        if (el) el.checked = value === true;
    }

    function setValue(el, value) {
        if (!el) return;
        const next = String(value);
        if (el.value !== next) el.value = next;
    }

    function setText(el, text) {
        if (el && el.textContent !== text) el.textContent = text;
    }

    function readPayload() {
        return {
            enabled: controls.enabled.checked,
            settings: {
                palette: controls.palette.value,
                scale: Number(controls.scale.value),
                opacity: Number(controls.opacity.value),
                offsetX: Number(controls.offsetX.value),
                offsetY: Number(controls.offsetY.value),
                placement: controls.placement.value,
                showCount: controls.showCount.checked,
                showCancel: controls.showCancel.checked,
                strictFields: controls.strictFields.checked,
                autoHideMs: Number(controls.autoHideMs.value),
                fadeMs: Number(controls.fadeMs.value),
                pollMs: Number(controls.pollMs.value),
                animations: controls.animations.checked,
                ripple: controls.ripple.checked,
                breathing: controls.breathing.checked,
                recordingPulse: controls.recordingPulse.checked,
                animationSpeed: controls.animationSpeed.value
            }
        };
    }

    function resolvedPalette(settings) {
        return settings.palette === 'match' ? widgetStyle : settings.palette;
    }

    function applyPreview() {
        const { enabled, settings } = readPayload();
        if (preview) {
            const palette = resolvedPalette(settings);
            preview.dataset.palette = ['crimson', 'ocean', 'aurora', 'terminal'].includes(palette) ? palette : 'crimson';
            preview.classList.toggle('recording', previewMode === 'recording');
            preview.classList.toggle('no-motion', settings.animations === false);
            preview.classList.toggle('no-ripple', settings.ripple === false);
            preview.classList.toggle('no-breathing', settings.breathing === false);
            preview.classList.toggle('no-rec-pulse', settings.recordingPulse === false);
            preview.classList.toggle('no-count', settings.showCount === false);
            preview.classList.toggle('no-cancel', settings.showCancel === false);
            preview.style.setProperty('--pill-scale', String(settings.scale));
            preview.style.setProperty('--pill-opacity', String(settings.opacity));
            const speed = settings.animationSpeed === 'fast' ? 1.5 : settings.animationSpeed === 'slow' ? 0.65 : 1;
            preview.style.setProperty('--speed', String(speed));
            preview.style.setProperty('--fade-ms', `${settings.fadeMs}ms`);
        }
        setText(
            labels.autoHideMs,
            settings.autoHideMs > 0
                ? `${Number((settings.autoHideMs / 1000).toFixed(1))} s`
                : t('caret.autoHideOff', 'Off')
        );
        setText(labels.fadeMs, `${settings.fadeMs} ms`);
        setText(labels.pollMs, `${settings.pollMs} ms`);
        setText(labels.offsetX, `${settings.offsetX} px`);
        setText(labels.offsetY, `${settings.offsetY} px`);
        setText(labels.scale, `${Math.round(settings.scale * 100)}%`);
        setText(labels.opacity, `${Math.round(settings.opacity * 100)}%`);
        panel.classList.toggle('caret-disabled', !enabled);
        for (const el of optionEls) el.disabled = !enabled;
    }

    function applyValues(enabled, settings = {}) {
        if (typeof enabled === 'boolean') setCheck(controls.enabled, enabled);
        setCheck(controls.strictFields, settings.strictFields !== false);
        setCheck(controls.showCount, settings.showCount !== false);
        setCheck(controls.showCancel, settings.showCancel !== false);
        setValue(controls.autoHideMs, settings.autoHideMs ?? FALLBACK_DEFAULTS.autoHideMs);
        setValue(controls.fadeMs, settings.fadeMs ?? FALLBACK_DEFAULTS.fadeMs);
        setValue(controls.pollMs, settings.pollMs ?? FALLBACK_DEFAULTS.pollMs);
        setValue(controls.placement, settings.placement ?? FALLBACK_DEFAULTS.placement);
        setValue(controls.offsetX, settings.offsetX ?? FALLBACK_DEFAULTS.offsetX);
        setValue(controls.offsetY, settings.offsetY ?? FALLBACK_DEFAULTS.offsetY);
        setValue(controls.scale, settings.scale ?? FALLBACK_DEFAULTS.scale);
        setValue(controls.opacity, settings.opacity ?? FALLBACK_DEFAULTS.opacity);
        setValue(controls.palette, settings.palette ?? FALLBACK_DEFAULTS.palette);
        setCheck(controls.animations, settings.animations !== false);
        setCheck(controls.ripple, settings.ripple !== false);
        setCheck(controls.breathing, settings.breathing !== false);
        setCheck(controls.recordingPulse, settings.recordingPulse !== false);
        setValue(controls.animationSpeed, settings.animationSpeed ?? FALLBACK_DEFAULTS.animationSpeed);
    }

    function rememberSnapshot(snapshot) {
        if (!snapshot || typeof snapshot !== 'object') return;
        if (snapshot.caretMicDefaults && typeof snapshot.caretMicDefaults === 'object') {
            defaults = { ...FALLBACK_DEFAULTS, ...snapshot.caretMicDefaults };
        }
        if (['crimson', 'ocean', 'aurora', 'terminal'].includes(snapshot.widgetStyle)) {
            widgetStyle = snapshot.widgetStyle;
        }
    }

    function applySnapshot(snapshot) {
        if (!snapshot || typeof snapshot !== 'object') return;
        rememberSnapshot(snapshot);
        if (snapshot.caretMic !== undefined || snapshot.caretMicSettings !== undefined) {
            applyValues(snapshot.caretMic === true, snapshot.caretMicSettings || {});
        } else if (snapshot.settings && typeof snapshot.settings === 'object') {
            applyValues(snapshot.enabled, snapshot.settings);
        }
        applyPreview();
    }

    function setPreviewMode(mode) {
        previewMode = mode === 'recording' ? 'recording' : 'idle';
        for (const button of previewButtons) {
            const active = button.dataset.caretPreview === previewMode;
            button.classList.toggle('active', active);
            button.setAttribute('aria-pressed', String(active));
        }
        applyPreview();
    }

    function scheduleSave() {
        dirty = true;
        applyPreview();
        const status = indicator();
        if (status) status.textContent = t('footer.saving', 'Saving…');
        clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
            saveTimer = null;
            const payload = readPayload();
            saveQueue = saveQueue.then(async () => {
                try {
                    const result = await window.api?.saveCaretMicSettings?.(payload);
                    if (!result?.success) throw new Error('Save failed');
                    if (JSON.stringify(readPayload()) === JSON.stringify(payload) && !saveTimer) {
                        dirty = false;
                        if (status) status.textContent = t('footer.autosaved', 'Settings saved');
                        applySnapshot(result);
                    }
                } catch {
                    if (status) status.textContent = t('footer.failed', 'Save failed');
                }
            }).catch(() => {});
        }, 120);
    }

    for (const el of Object.values(controls)) {
        if (!el) continue;
        el.addEventListener(el.type === 'range' ? 'input' : 'change', scheduleSave);
    }
    for (const button of previewButtons) {
        button.addEventListener('click', () => {
            if (button.dataset.caretPreview === previewMode) return;
            setPreviewMode(button.dataset.caretPreview);
        });
    }
    if (resetBtn) {
        resetBtn.addEventListener('click', () => {
            applyValues(false, defaults);
            scheduleSave();
        });
    }

    window.api?.on?.('settings-changed', (snapshot) => {
        if (!snapshot || typeof snapshot !== 'object') return;
        rememberSnapshot(snapshot);
        if (!dirty && !saveTimer) applySnapshot(snapshot);
        else if (snapshot.widgetStyle) applyPreview();
    });

    window.api?.getSttConfig?.().then((snapshot) => {
        applySnapshot(snapshot);
    }).catch(() => {
        applyPreview();
    });

    applyPreview();
    window.VTC.caretSettings = { applyPreview, applySnapshot, setPreviewMode };
})();
