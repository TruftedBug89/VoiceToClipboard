// Draws the input mic pill: center stage, smooth rise and fade, live stop/cancel controls.
(function () {
    const pill = document.getElementById('pill');
    const mic = document.getElementById('mic');
    const cancel = document.getElementById('cancel');
    const count = document.getElementById('count');
    let mode = 'hidden';
    let lastCount = '';
    let burstTimer = null;
    let hovered = false;
    let styleOpts = { animations: true, ripple: true, showCount: true, showCancel: true };

    let labels = {
        group: 'Voice dictation',
        start: 'Start voice dictation',
        startTitle: 'Click to dictate',
        stop: 'Stop voice dictation',
        stopTitle: 'Stop dictation',
        cancel: 'Cancel voice dictation',
        cancelTitle: 'Cancel dictation'
    };

    function applyLabels() {
        pill.setAttribute('aria-label', labels.group);
        const recording = mode === 'recording';
        mic.setAttribute('aria-label', recording ? labels.stop : labels.start);
        mic.title = recording ? labels.stopTitle : labels.startTitle;
        cancel.setAttribute('aria-label', labels.cancel);
        cancel.title = labels.cancelTitle;
    }

    function applyStyle(config) {
        if (!config || typeof config !== 'object') return;
        styleOpts = { ...styleOpts, ...config };
        if (config.labels && typeof config.labels === 'object') {
            labels = { ...labels, ...config.labels };
            applyLabels();
        }
        const palette = ['crimson', 'ocean', 'aurora', 'terminal'].includes(styleOpts.palette)
            ? styleOpts.palette : 'crimson';
        pill.dataset.palette = palette;
        pill.classList.toggle('no-motion', styleOpts.animations === false);
        pill.classList.toggle('no-ripple', styleOpts.ripple === false);
        pill.classList.toggle('no-breathing', styleOpts.breathing === false);
        pill.classList.toggle('no-rec-pulse', styleOpts.recordingPulse === false);
        pill.classList.toggle('no-count', styleOpts.showCount === false);
        pill.classList.toggle('no-cancel', styleOpts.showCancel === false);
        pill.style.setProperty('--pill-scale', String(styleOpts.scale ?? 1));
        pill.style.setProperty('--pill-opacity', String(styleOpts.opacity ?? 1));
        const speed = styleOpts.animationSpeed === 'fast' ? 1.5 : styleOpts.animationSpeed === 'slow' ? 0.65 : 1;
        pill.style.setProperty('--speed', String(speed));
        pill.style.setProperty('--fade-ms', `${Number(styleOpts.fadeMs) || 190}ms`);
    }

    function burst() {
        if (styleOpts.animations === false || styleOpts.ripple === false) return;
        pill.classList.remove('burst');
        void pill.offsetWidth;
        pill.classList.add('burst');
        clearTimeout(burstTimer);
        burstTimer = setTimeout(() => pill.classList.remove('burst'), 700);
    }

    function apply(payload) {
        const next = payload?.mode || 'hidden';
        if (next === 'hidden') {
            pill.classList.remove('show', 'recording', 'burst');
            count.textContent = '';
            lastCount = '';
            mode = 'hidden';
            return;
        }
        const wasHidden = mode === 'hidden' || !pill.classList.contains('show');
        const recording = next === 'recording';
        pill.classList.toggle('recording', recording);
        mode = recording ? 'recording' : 'idle';
        applyLabels();
        const chars = recording && payload.chars > 0 ? String(payload.chars) : '';
        if (chars !== lastCount) {
            count.textContent = chars;
            lastCount = chars;
            if (chars) {
                count.classList.remove('pop');
                void count.offsetWidth;
                count.classList.add('pop');
            }
        }
        if (wasHidden) {
            pill.classList.remove('show');
            requestAnimationFrame(() => requestAnimationFrame(() => {
                if (mode === 'hidden') return;
                pill.classList.add('show');
                burst();
            }));
        }
    }

    function setHovered(next) {
        if (next === hovered) return;
        hovered = next;
        mic.classList.toggle('attached', hovered);
        window.micApi.hover(hovered);
    }

    function hitPill(event) {
        const el = document.elementFromPoint(event.clientX, event.clientY);
        return !!(el && el.closest('#pill'));
    }

    document.addEventListener('mousemove', (event) => setHovered(hitPill(event)));
    document.addEventListener('mouseleave', () => setHovered(false));
    window.addEventListener('blur', () => setHovered(false));

    mic.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        window.micApi.action(mode === 'recording' ? 'stop' : 'start');
    });
    cancel.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        window.micApi.action('cancel');
    });

    window.micApi.onState(apply);
    if (window.micApi.onStyle) window.micApi.onStyle(applyStyle);
})();
