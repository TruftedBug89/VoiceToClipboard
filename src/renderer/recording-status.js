// One badge and one expiry timer shared by the widget, classic recording and Live captions.
window.VTC = window.VTC || {};

(function () {
    const MAX_CAPTION_CHARS = 78;
    const statusBadge = document.getElementById('status-badge');
    const statusText = document.getElementById('status-text');
    const statusNew = document.getElementById('status-new');
    const statusDraft = document.getElementById('status-draft');
    let lastRenderedCommitted = '';
    let hideTimer = null;
    const label = (key, fallback) => window.VTC?.i18n?.t(key, null, fallback) || fallback;

    function hideStatus() {
        clearTimeout(hideTimer);
        statusBadge?.classList.remove('visible');
    }

    function scheduleHide(delay) {
        clearTimeout(hideTimer);
        hideTimer = setTimeout(hideStatus, delay);
    }

    function setStatus(mode, text) {
        showBadge(mode, window.VTC?.i18n?.tr(text) || text);
    }

    // Dictated words must reach the badge verbatim, so this bypasses the status translator.
    function showBadge(mode, text) {
        clearTimeout(hideTimer);
        lastRenderedCommitted = '';
        if (statusNew) { statusNew.textContent = ''; statusNew.classList.remove('pop'); }
        if (statusDraft) statusDraft.textContent = '';
        if (statusText && statusText.textContent !== text) statusText.textContent = text;
        if (!statusBadge) return;
        statusBadge.style.setProperty('--mic-level', '0');
        statusBadge.classList.remove('busy', 'done', 'dim', 'err', 'caption');
        if (mode) statusBadge.classList.add(mode);
        statusBadge.classList.add('visible');
    }

    function splitFreshTail(prev, next) {
        if (!prev || !next.startsWith(prev) || next.length <= prev.length) {
            return { stable: next, fresh: '' };
        }
        return { stable: prev.trimEnd(), fresh: next.slice(prev.length).trimStart() };
    }

    function showCaption(mode, committed, draft) {
        clearTimeout(hideTimer);
        const parts = formatCaptionParts(committed, draft, MAX_CAPTION_CHARS);
        if (!parts.committed && !parts.draft) return;
        const { stable, fresh } = splitFreshTail(lastRenderedCommitted, parts.committed);
        lastRenderedCommitted = parts.committed;
        if (statusText && statusText.textContent !== stable) statusText.textContent = stable;
        if (statusNew) {
            if (fresh) {
                statusNew.textContent = fresh;
                statusNew.classList.remove('pop');
                void statusNew.offsetWidth;
                statusNew.classList.add('pop');
            } else if (statusNew.textContent) {
                statusNew.textContent = '';
                statusNew.classList.remove('pop');
            }
        }
        if (statusDraft && statusDraft.textContent !== parts.draft) statusDraft.textContent = parts.draft;
        if (!statusBadge) return;
        statusBadge.classList.remove('busy', 'done', 'dim', 'err');
        if (mode) statusBadge.classList.add(mode);
        statusBadge.classList.add('caption', 'visible');
    }

    // Trims from the left on a word boundary so the newest words always fit cleanly inside the pill.
    function wordTail(text, maxChars) {
        const clean = String(text || '').replace(/\s+/g, ' ').trim();
        if (clean.length <= maxChars) return clean;
        const raw = clean.slice(-maxChars);
        // Only drop a partial leading word if plenty of readable words remain after the space.
        const firstSpace = raw.indexOf(' ');
        const trimmed = (firstSpace !== -1 && raw.length - firstSpace - 1 >= Math.min(12, maxChars * 0.45))
            ? raw.slice(firstSpace + 1)
            : raw;
        return '…' + trimmed;
    }

    function formatCaptionParts(committed, draft, maxChars = MAX_CAPTION_CHARS) {
        const c = String(committed || '').replace(/\s+/g, ' ').trim();
        const d = String(draft || '').replace(/\s+/g, ' ').trim();
        if (!c && !d) return { committed: '', draft: '' };
        const total = c.length + (c && d ? 1 : 0) + d.length;
        if (total <= maxChars) return { committed: c, draft: d };
        if (d.length >= maxChars) return { committed: '', draft: wordTail(d, maxChars) };
        const budget = maxChars - d.length - (d ? 1 : 0);
        if (budget < 8) return { committed: '', draft: d };
        return { committed: wordTail(c, budget), draft: d };
    }

    function waitingLabel(target) {
        return target === 'field' ? label('status.LIVE_CLICK_FIELD', 'CLICK YOUR TEXT FIELD')
            : label('status.LIVE_NO_FIELD', 'NO TEXT FIELD');
    }

    function showLive(target) {
        showBadge('', target === 'field' ? label('status.LIVE', 'LIVE') : waitingLabel(target));
    }

    function updateLive(payload, target) {
        const mode = payload.focused === false ? 'busy' : 'done';
        if (payload.kind === 'preview') {
            if (payload.text || payload.draft) showCaption(mode, payload.text || '', payload.draft || '');
        } else if (payload.kind === 'typed') {
            if (payload.text || payload.draft) showCaption('done', payload.text || '', payload.draft || '');
            else showBadge('done', '✓');
        } else if (payload.kind === 'held') {
            if (payload.text || payload.draft) showCaption('busy', payload.text || '', payload.draft || '');
            else showBadge('busy', waitingLabel(target));
        } else if (payload.kind === 'refining') {
            showBadge('busy', label('status.REFINING', 'REFINING…'));
        } else if (payload.kind === 'degraded') {
            showBadge('err', label('status.LIVE_PAUSED', 'WILL WRITE AT THE END'));
        }
    }

    function updateLevel(level) {
        if (statusBadge?.classList.contains('caption')) {
            const norm = Math.min(1, Math.max(0, (level - 6) / 56));
            statusBadge.style.setProperty('--mic-level', norm.toFixed(2));
        }
    }

    window.VTC.recordingStatus = {
        setStatus, hideStatus, scheduleHide, showLive, updateLive, updateLevel, formatCaptionParts,
        clearTimer: () => clearTimeout(hideTimer)
    };
})();
