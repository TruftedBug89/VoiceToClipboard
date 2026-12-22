// Only explicit selection changes the active model. Search and filters are local.
window.VTC = window.VTC || {};
window.VTC.modelPicker = (() => {
    const byId = id => document.getElementById(id);
    const dialog = byId('model-picker');
    const list = byId('model-dropdown-panel');
    const query = byId('picker-query');
    const t = (key, vars, fallback) => window.VTC.i18n.t(key, vars, fallback);
    // Language filters mirror the three dictation languages offered by the app.
    const coverage = {
        moonshine: ['en'], tiny: ['en'],
        mini: ['en', 'es'], parakeet: ['en', 'es'], canary: ['en', 'es'],
        'zh-light': ['zh', 'en'], 'zh-big': ['zh', 'en'], 'x-asr': ['zh', 'en']
    };
    let catalog = [];
    let selected;
    let suggested;
    let filter = 'all';
    let selectModel;

    function element(tag, style, text) {
        const node = document.createElement(tag);
        node.className = style;
        node.textContent = text;
        return node;
    }

    function draw() {
        const needle = query.value.toLowerCase().trim();
        const focusTier = document.activeElement?.dataset.tier;
        const fragment = document.createDocumentFragment();
        for (const model of catalog) {
            const langs = coverage[model.tier] || ['en', 'es', 'zh'];
            if (filter === 'installed' && !model.installed) continue;
            if (!['all', 'installed'].includes(filter) && !langs.includes(filter)) continue;
            const name = t('models.tier.' + model.tier, null, model.name);
            const summary = t('picker.fit.' + model.tier);
            const fields = [name, summary, model.name, ...langs, ...langs.map(code => t('lang.' + code))];
            if (needle && !fields.join(' ').toLowerCase().includes(needle)) continue;
            const row = element('button', 'model-option', '');
            row.type = 'button';
            row.dataset.tier = model.tier;
            const active = model.tier === selected;
            row.setAttribute('aria-pressed', String(active));
            const main = element('span', 'picker-main', '');
            const title = element('span', 'picker-name', name);
            if (model.tier === suggested) title.append(element('span', 'mo-chip', t('models.recommended')));
            main.append(title, element('span', 'picker-fit', summary));
            const size = Math.round(model.downloadBytes / 1048576);
            const status = element('span', model.installed ? 'picker-ready' : 'picker-size',
                model.installed ? t('model.installed') : size + ' MiB');
            row.append(element('span', 'picker-mark', active ? '✓' : ''), main, status);
            row.addEventListener('click', () => selectModel(model.tier));
            fragment.append(row);
        }
        const count = fragment.childElementCount;
        byId('picker-count').textContent = count ? t('picker.count', { count }) : t('picker.empty');
        list.replaceChildren(fragment);
        for (const button of byId('picker-filters').children) {
            button.setAttribute('aria-pressed', String(button.dataset.filter === filter));
        }
        if (focusTier) [...list.children].find(row => row.dataset.tier === focusTier)?.focus();
    }

    function render(models, tier, recommendation) {
        if (!models.length) return;
        suggested = recommendation;
        selected = tier;
        const rank = model => model.tier === selected ? 0 : model.tier === suggested ? 1 : model.installed ? 2 : 3;
        catalog = [...models].sort((a, b) => rank(a) - rank(b) || a.downloadBytes - b.downloadBytes);
        byId('model-dropdown-current').textContent = t('models.tier.' + selected);
        byId('model-dropdown-chip').hidden = suggested !== selected;
        query.placeholder = t('picker.search');
        const filters = byId('picker-filters');
        if (!filters.childElementCount) {
            for (const id of ['all', 'en', 'es', 'zh', 'installed']) {
                const button = element('button', 'picker-filter', '');
                button.type = 'button';
                button.dataset.filter = id;
                button.addEventListener('click', () => {
                    filter = id;
                    draw();
                    list.scrollTop = 0;
                });
                filters.append(button);
            }
        }
        for (const button of filters.children) {
            const id = button.dataset.filter;
            button.textContent = t(id === 'all' ? 'picker.all' : id === 'installed' ? 'picker.installed' : 'lang.' + id);
        }
        draw();
    }

    function languages(tier, value = 'auto') {
        const canary = tier === 'canary';
        const show = canary || tier === 'light' || tier === 'big';
        byId('speech-language-row').hidden = !show;
        const select = byId('speech-language');
        select.replaceChildren();
        if (!show) return;
        const choices = canary ? ['en', 'es', 'de', 'fr'] : ['auto', 'en', 'es', 'zh'];
        for (const code of choices) {
            select.add(new Option(t(code === 'auto' ? 'picker.interface' : 'lang.' + code), code));
        }
        select.value = choices.includes(value) ? value : window.VTC.i18n.uiLang === 'es' ? 'es' : 'en';
    }

    function close() { if (dialog?.open) dialog.close(); }

    function bind(onSelect, reload) {
        selectModel = onSelect;
        byId('model-dropdown-btn').addEventListener('click', async () => {
            if (!catalog.length) await reload().catch(() => {});
            filter = 'all';
            query.value = '';
            draw();
            dialog.showModal();
            list.scrollTop = 0;
            query.focus();
        });
        byId('picker-close').addEventListener('click', close);
        query.addEventListener('input', () => { draw(); list.scrollTop = 0; });
        dialog.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                close();
                return;
            }
            if (event.target === query && event.key === 'Enter') {
                event.preventDefault();
                list.firstElementChild?.click();
                return;
            }
            const rows = [...list.children];
            const index = rows.indexOf(event.target);
            if (event.target !== query && index < 0) return;
            if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
            event.preventDefault();
            const next = index + (event.key === 'ArrowDown' ? 1 : -1);
            (next < 0 ? query : rows[next])?.focus();
        });
    }

    return { render, languages, close, bind, isOpen: () => dialog.open };
})();
