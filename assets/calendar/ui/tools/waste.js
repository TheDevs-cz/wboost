// Content tool „Odpady“ (handoff §4.6, map §8.11, architecture §B.6 `wasteKinds`, §E.11). Phase P6b.
//
// Contract: `ui/tools/index.js` opens the large modal (title, Hotovo, Esc), shows the "feature is
// off" notice with Zapnout when the step-1 feature is off, and otherwise calls
// `mountWasteTool(root, ctx)` with the modal body as `root`. Every edit is one
// `store.putItem('wasteKinds', id, kind)` (item-wise merge on save); removing a kind also removes
// its single collections (`wasteExtras`). View state (`ui.toolState.waste`): `{ kind, ym }`.
//
// „Nahrát z Excelu“ (K10b, both roles): the bar + review of `ui/tools/import.js`; the review takes
// the place of the tool until applied or cancelled, then the first imported kind is selected.
//
// DOM hooks: `[data-waste-tab="<id>"]`, `[data-waste-add]` (select), `[data-waste-on]`,
// `[data-waste-name]`, `[data-waste-place]`, `[data-waste-mode] button[data-value]`,
// `[data-weekday="0…6"]`, `[data-waste-interval]`, `[data-waste-from]`, `[data-waste-to]`,
// `[data-waste-total]`, `[data-date="<iso>"]` (month grid), `[data-month="1…12"][data-count]`,
// `[data-waste-count]`, `[data-waste-clear]`, `[data-waste-remove]`, `[data-waste-off]` (the chip's
// „vypnuto“), `[data-waste-off-hint]` (the panel of an off kind), `[data-waste-icon]` (the kind's
// icon in the card head: an upload tile `label.cal-icp` with a file input for the designer, a plain
// picture for the client), `[data-waste-icon-add]` (label of the same input), `[data-waste-icon-reset]`.
//
// „Ikona“ (K10a): the icon is LOOK, so it lives in the design — `layout.styles.waste.kinds[id].icon`
// (asset id, kind `icon` upload; the same key step 3 › Ikony › Odpady writes) — never in the
// client-writable `wasteKinds` item. Hence designer-only, like the server: a client may upload only
// `photo` and never touch the design, so he sees the icon and cannot change it. Every kind gets one,
// including an own kind added here. Writing it is a layout change (undoable). An uploaded SVG / PNG
// is printed as uploaded — the kind's colour does not tint it (day rows, legends, this dialog).

import { WEEKDAYS, WEEKDAYS_SHORT, WEEK_RULES } from '../../generate/czech.js';
import { addDays, iso } from '../../generate/dates.js';
import { wasteKindColor } from '../../generate/day.js';
import { wasteRuleOn } from '../../generate/waste.js';
import { dateLimits, newId, nextPos, sorted } from '../../model/content.js';
import { BUILTIN_WASTE } from '../../model/defaults.js';
import { binIcon } from '../../render/icons.js';
import { setStyle } from '../controls/bind.js';
import { h, icon, segmented, selectField, switchRow } from '../dom.js';
import { importBar, mountImportReview } from './import.js';
import { dateField, keyedList, mountDatePicker, plural, readToolState, textField, writeToolState, ymOf } from './datepicker.js';

const TERMS = ['termín', 'termíny', 'termínů'];
const COLLECTIONS = ['svoz', 'svozy', 'svozů'];

const ICON_ACCEPT = 'image/svg+xml,image/png,image/jpeg';

const binSvg = (color) => h('span', { class: 'cal-bin', 'aria-hidden': 'true', html: `<svg viewBox="0 0 14 18">${binIcon({ x: 0, y: 0, w: 14, h: 18 }, color, '')}</svg>` });

/** The kind's mark: its uploaded icon as is, else the built-in bin in its colour. */
const kindMark = (color, asset) => (asset ? h('span', { class: 'cal-bin own', 'aria-hidden': 'true' }, h('img', { src: asset.previewUrl || asset.url, alt: '' })) : binSvg(color));

export function mountWasteTool(root, ctx) {
    const { store } = ctx;
    const year = () => store.getState().doc.design.year;
    const limits = () => dateLimits(year());
    const kinds = () => sorted(store.getState().doc.content.wasteKinds || {}, 'pos');
    const kindOf = (id) => (store.getState().doc.content.wasteKinds || {})[id] || null;
    const colorOf = (id, kind) => {
        const layout = store.getState().doc.design.layout;
        return wasteKindColor(layout ? layout.styles : null, id, kind);
    };
    const designer = ctx.env.mode === 'designer';
    /** The uploaded icon of a kind (asset id) — design, `styles.waste.kinds[id].icon`. */
    const iconOf = (id) => {
        const layout = store.getState().doc.design.layout;
        const own = layout && layout.styles.waste && layout.styles.waste.kinds ? layout.styles.waste.kinds[id] : null;
        return (own && own.icon) || null;
    };
    const iconAsset = (id) => {
        const asset = iconOf(id);
        return asset ? (ctx.env.assets || {})[asset] || null : null;
    };
    /** Identity of what the mark shows — the DOM is rebuilt only when it changes. */
    const markKey = (id, kind) => `${colorOf(id, kind)}|${iconAsset(id) ? iconOf(id) : ''}`;

    function setIcon(id, asset) {
        store.change((layout) => {
            const kinds = layout.styles.waste.kinds || {};
            return setStyle(layout, 'waste.kinds', { ...kinds, [id]: { color: null, icon: null, ...(kinds[id] || {}), icon: asset } });
        });
    }

    let selected = readToolState(ctx, 'waste').kind || null;
    let panel = null; // { signature, update(kind) }

    const tabsEl = h('div', { class: 'cal-wtab-list' });
    const tabs = keyedList(tabsEl, (id) => {
        let bin = h('span', { class: 'cal-bin', 'aria-hidden': 'true' });
        const name = h('span', { class: 'cal-wtab-n' });
        // „vypnuto“ (K10c): an off kind is not in the calendar — the chip says so, not only by dimming
        const off = h('small', { class: 'cal-wtab-off', 'data-waste-off': '' }, 'vypnuto');
        const button = h('button', { type: 'button', role: 'tab', class: 'cal-wtab', 'data-waste-tab': id, onClick: () => select(id) }, bin, name, off);
        button.update = (kind) => {
            const key = markKey(id, kind);
            if (button.dataset.mark !== key) {
                button.dataset.mark = key;
                const next = kindMark(colorOf(id, kind), iconAsset(id));
                bin.replaceWith(next);
                bin = next;
            }
            name.textContent = kind.name || 'Bez názvu';
            button.classList.toggle('on', id === selected);
            button.classList.toggle('off', !kind.on);
            off.hidden = Boolean(kind.on);
            button.setAttribute('aria-selected', String(id === selected));
            button.tabIndex = id === selected ? 0 : -1;
        };
        return button;
    });
    const addSelect = selectField({ options: [{ value: '', label: '+ Přidat druh' }], value: '', label: 'Přidat druh odpadu', attrs: { 'data-waste-add': '' }, onChange: (value) => addKind(value) });
    addSelect.classList.add('cal-wadd');
    const panelEl = h('div', { class: 'cal-wpanel', role: 'tabpanel' });
    // „Nahrát z Excelu“ (K10b): the review replaces the tool until it is applied or cancelled
    let review = null;
    const bar = importBar(ctx, 'waste', (table) => {
        if (review) review.destroy();
        el.hidden = true;
        review = mountImportReview(root, ctx, {
            kind: 'waste',
            table,
            selected,
            onClose(result) {
                review.destroy();
                review = null;
                el.hidden = false;
                if (result && result.imported.length) {
                    selected = result.imported[0];
                    writeToolState(ctx, 'waste', { kind: selected });
                }
                render();
            },
        });
    });
    const el = h('div', { class: 'cal-wt' }, bar, h('div', { class: 'cal-wtabs', role: 'tablist', 'aria-label': 'Druhy odpadu' }, tabsEl, addSelect), panelEl);
    root.replaceChildren(el);

    tabsEl.addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
        const ids = kinds().map(([id]) => id);
        const at = ids.indexOf(selected);
        const next = ids[at + (event.key === 'ArrowRight' ? 1 : -1)];
        if (!next) return;
        event.preventDefault();
        select(next);
        tabs.get(next).focus();
    });

    function put(id, patch) {
        const kind = kindOf(id);
        if (kind) store.putItem('wasteKinds', id, { ...kind, ...patch });
    }

    function select(id) {
        if (id === selected) return;
        selected = id;
        writeToolState(ctx, 'waste', { kind: id });
        render();
    }

    function addKind(value) {
        addSelect.setValue('');
        if (!value) return;
        const all = store.getState().doc.content.wasteKinds || {};
        const builtin = value === 'own' ? null : value;
        const id = builtin && !all[builtin] ? builtin : newId();
        store.putItem('wasteKinds', id, {
            builtin,
            name: builtin ? BUILTIN_WASTE[builtin].name : 'Nový druh odpadu',
            on: true,
            place: '',
            mode: 'rule',
            weekdays: [1],
            interval: '2e',
            from: null,
            to: null,
            dates: [],
            pos: nextPos(all),
        });
        selected = id;
        writeToolState(ctx, 'waste', { kind: id });
        render();
        const name = panelEl.querySelector('[data-waste-name]');
        if (name) {
            name.focus();
            name.select();
        } else {
            tabs.get(id).focus();
        }
    }

    async function removeKind(id) {
        const kind = kindOf(id);
        if (!kind) return;
        const ok = await ctx.confirm({ title: `Odebrat druh odpadu „${kind.name}“?`, text: 'Termíny a nastavení se smažou.', confirmLabel: 'Odebrat', danger: true });
        if (!ok || !kindOf(id)) return;
        const extras = Object.entries(store.getState().doc.content.wasteExtras || {}).filter(([, extra]) => extra.kind === id);
        store.applyOps([{ c: 'wasteKinds', id, v: null }, ...extras.map(([extraId]) => ({ c: 'wasteExtras', id: extraId, v: null }))]);
    }

    /** Collections the rule gives inside the reachable date range. */
    function ruleTotal(kind) {
        const { min, max } = limits();
        let n = 0;
        for (let date = min; date <= max; date = addDays(date, 1)) if (wasteRuleOn(kind, date, year())) n++;
        return n;
    }

    function buildRule(id) {
        const days = WEEKDAYS_SHORT.map((label, k) =>
            h(
                'button',
                {
                    type: 'button',
                    class: 'cal-wd',
                    'data-weekday': String(k),
                    title: WEEKDAYS[k],
                    'aria-label': WEEKDAYS[k],
                    onClick: () => {
                        const current = kindOf(id).weekdays || [];
                        const next = current.includes(k) ? current.filter((x) => x !== k) : [...current, k].sort((a, b) => a - b);
                        if (!next.length) {
                            ctx.toast('Vyberte aspoň jeden den', true);
                            return;
                        }
                        put(id, { weekdays: next });
                    },
                },
                label,
            ),
        );
        const interval = selectField({
            options: WEEK_RULES.map((rule) => ({ value: rule.key, label: rule.label })),
            value: kindOf(id).interval,
            label: 'Interval',
            attrs: { 'data-waste-interval': '' },
            onChange: (value) => put(id, { interval: value }),
        });
        const from = () => kindOf(id).from || iso(year(), 1, 1);
        const to = () => kindOf(id).to || iso(year(), 12, 31);
        const refuse = () => {
            ctx.toast('Konec svozu je před začátkem', true);
            return false;
        };
        const fromField = dateField({
            value: from(),
            ...limits(),
            label: 'První svoz od',
            attrs: { 'data-waste-from': '' },
            onChange: (value) => (value > to() ? refuse() : put(id, { from: value, to: to() })),
        });
        const toField = dateField({
            value: to(),
            ...limits(),
            label: 'Poslední svoz do',
            attrs: { 'data-waste-to': '' },
            onChange: (value) => (value < from() ? refuse() : put(id, { from: from(), to: value })),
        });
        const total = h('p', { class: 'cap cal-wtotal', 'data-waste-total': '' });
        const node = h(
            'div',
            { class: 'cal-wrule' },
            h('div', { class: 'cal-wfield' }, h('span', { class: 'lbl' }, 'Každé'), h('div', { class: 'cal-wds', role: 'group', 'aria-label': 'Dny svozu (lze vybrat více)' }, days)),
            h('div', { class: 'cal-wfield' }, h('span', { class: 'lbl' }, 'V týdnech'), interval),
            h('div', { class: 'cal-wfield' }, h('span', { class: 'lbl' }, 'Od – do'), h('div', { class: 'cal-wm' }, fromField, h('span', { class: 'cap', 'aria-hidden': 'true' }, '–'), toField)),
            total,
        );
        return {
            node,
            update(kind) {
                days.forEach((button, k) => {
                    const on = (kind.weekdays || []).includes(k);
                    button.classList.toggle('on', on);
                    button.setAttribute('aria-pressed', String(on));
                });
                interval.setValue(kind.interval);
                fromField.setValue(from());
                toField.setValue(to());
                const n = ruleTotal(kind);
                total.textContent = `Vychází ${n} ${plural(n, ...COLLECTIONS)}`;
                total.dataset.wasteTotal = String(n);
            },
        };
    }

    function buildDates(id) {
        const host = h('div');
        const state = readToolState(ctx, 'waste');
        const picker = mountDatePicker(host, {
            year: year(),
            ym: state.ym !== undefined ? state.ym : ymOf(iso(year(), 1, 1)),
            ...limits(),
            color: colorOf(id, kindOf(id)),
            isMarked: (date) => (kindOf(id).dates || []).includes(date),
            counts: (y, m) => {
                const prefix = iso(y, m, 1).slice(0, 7);
                return (kindOf(id).dates || []).filter((date) => date.startsWith(prefix)).length;
            },
            onPick: (date) => {
                const current = kindOf(id).dates || [];
                put(id, { dates: current.includes(date) ? current.filter((x) => x !== date) : [...current, date].sort() });
            },
            onMonth: (ym) => writeToolState(ctx, 'waste', { ym }),
        });
        const count = h('span', { class: 'cap', 'data-waste-count': '' });
        const clear = h(
            'button',
            {
                type: 'button',
                class: 'btn xs ghost',
                'data-waste-clear': '',
                onClick: async () => {
                    const n = (kindOf(id).dates || []).length;
                    const ok = await ctx.confirm({ title: 'Vymazat všechny termíny?', text: `${kindOf(id).name}: ${n} ${plural(n, ...TERMS)} se odebere.`, confirmLabel: 'Vymazat vše', danger: true });
                    if (ok && kindOf(id)) put(id, { dates: [] });
                },
            },
            'Vymazat vše',
        );
        const node = h('div', { class: 'cal-wdates' }, host, h('div', { class: 'cal-dpf' }, count, clear));
        return {
            node,
            update(kind) {
                picker.setColor(colorOf(id, kind));
                picker.refresh();
                const n = (kind.dates || []).length;
                count.textContent = n ? `Vybráno ${n} ${plural(n, ...TERMS)}` : 'Klikněte na dny svozu';
                count.dataset.wasteCount = String(n);
                clear.hidden = n === 0;
            },
        };
    }

    /**
     * „Ikona“ of the card head. Designer: an upload tile (click = pick an SVG / PNG) + „Původní“
     * while an own icon is set. Client: the icon, read-only.
     */
    function buildIcon(id) {
        const view = h('span', { class: 'cal-bin-host' });
        let shown = null;
        if (!designer) {
            const node = h('span', { class: 'cal-wico', 'data-waste-icon': '' }, view);
            return {
                node,
                update(kind) {
                    const key = markKey(id, kind);
                    if (key === shown) return;
                    shown = key;
                    view.replaceChildren(kindMark(colorOf(id, kind), iconAsset(id)));
                    node.title = iconAsset(id) ? 'Vlastní ikona (mění grafik)' : '';
                },
            };
        }
        let busy = false;
        const inputId = `cal-wico-${id}`;
        const input = h('input', { type: 'file', id: inputId, class: 'sr', accept: ICON_ACCEPT, 'aria-label': 'Nahrát vlastní ikonu druhu (SVG, PNG)', 'data-upload': 'icon' });
        const tile = h('label', { class: 'cal-icp cal-wicp', 'data-waste-icon': '' }, input, view);
        // the visible way in while the built-in bin shows (the tile alone does not say it takes a file)
        const add = h('label', { class: 'btn xs ghost', for: inputId, 'data-waste-icon-add': '' }, icon('upload', 's14'), 'Nahrát ikonu');
        const reset = h('button', { type: 'button', class: 'btn xs ghost', 'data-waste-icon-reset': '', title: 'Vrátit vestavěnou ikonu', hidden: true, onClick: () => setIcon(id, null) }, icon('undo', 's14'), 'Původní');
        input.addEventListener('change', async () => {
            const file = input.files && input.files[0];
            input.value = '';
            if (!file || busy) return;
            const limit = Number(ctx.env.maxFileSize) || 0;
            if (limit > 0 && file.size > limit) {
                ctx.toast('Soubor je větší než 10 MB.', true);
                return;
            }
            busy = true;
            tile.dataset.busy = '1';
            try {
                const info = await ctx.api.upload(file, 'icon');
                store.addAsset(info);
                if (kindOf(id)) setIcon(id, info.id);
                ctx.toast('Vlastní ikona nahrána');
            } catch (error) {
                ctx.toast((error && error.message) || 'Soubor se nepodařilo nahrát', true);
            } finally {
                busy = false;
                delete tile.dataset.busy;
            }
        });
        return {
            node: h('span', { class: 'cal-wico' }, tile, add, reset),
            update(kind) {
                const key = markKey(id, kind);
                if (key === shown) return;
                shown = key;
                const own = iconAsset(id);
                view.replaceChildren(kindMark(colorOf(id, kind), own));
                tile.title = own ? 'Vyměnit vlastní ikonu (SVG, PNG)' : 'Nahrát vlastní ikonu (SVG, PNG)';
                if (own) tile.dataset.asset = iconOf(id);
                else delete tile.dataset.asset;
                reset.hidden = !own;
                add.hidden = Boolean(own);
            },
        };
    }

    /**
     * The panel of the selected kind. A kind that is off (the seeded built-ins start off) keeps its
     * card head — icon („Nahrát ikonu“ / „Původní“), name, place — so it can be prepared before it is
     * switched on (K10c: the panel used to show only the switch, so a built-in kind's icon could not
     * be changed). Only the collection days wait for the switch; a hint under it says so. Selecting a
     * chip never switches a kind on: the switch is right there.
     */
    function buildPanel(id, kind) {
        const on = switchRow({ label: 'Zobrazovat v kalendáři', checked: kind.on, attrs: { 'data-waste-on': '' }, onChange: (checked) => put(id, { on: checked }) });
        const remove = h('button', { type: 'button', class: 'btn sm ghost danger', 'data-waste-remove': '', onClick: () => removeKind(id) }, icon('trash', 's16'), 'Odebrat druh');
        const head = h('div', { class: 'cal-wph' }, on, remove);
        const iconField = buildIcon(id);
        const title = kind.builtin ? h('b') : null;
        const name = kind.builtin
            ? null
            : textField({ value: kind.name, label: 'Název druhu odpadu', maxLength: 30, cls: 'cal-wnm', attrs: { 'data-waste-name': '' }, onInput: (value) => put(id, { name: value }) });
        const place = textField({ value: kind.place, placeholder: 'Místo svozu (nepovinné)', label: 'Místo svozu', maxLength: 40, cls: 'cal-wpl', attrs: { 'data-waste-place': '' }, onInput: (value) => put(id, { place: value }) });
        const cardHead = h('div', { class: 'cal-wch' }, iconField.node, title, name, place);
        const updateHead = (next) => {
            on.setChecked(next.on);
            iconField.update(next);
            if (title) title.textContent = next.name;
            if (name) name.setValue(next.name);
            place.setValue(next.place);
        };
        if (!kind.on) {
            const hint = h('p', { class: 'cap cal-woff', 'data-waste-off-hint': '' }, 'Druh se v kalendáři nezobrazuje — zapněte ho, aby šlo vybrat dny svozu.');
            panelEl.replaceChildren(head, hint, h('div', { class: 'cal-wcard' }, cardHead));
            return { update: updateHead };
        }
        const mode = segmented({
            options: [
                { value: 'rule', label: 'Pravidelně' },
                { value: 'dates', label: 'Konkrétní data' },
            ],
            value: kind.mode,
            label: 'Způsob zadání svozu',
            attrs: { 'data-waste-mode': '' },
            onChange: (value) => put(id, { mode: value }),
        });
        const body = kind.mode === 'dates' ? buildDates(id) : buildRule(id);
        panelEl.replaceChildren(head, h('div', { class: 'cal-wcard' }, cardHead, mode, body.node));
        return {
            update(next) {
                updateHead(next);
                mode.setValue(next.mode);
                body.update(next);
            },
        };
    }

    function render() {
        const list = kinds();
        if (!list.some(([id]) => id === selected)) selected = list.length ? list[0][0] : null;
        tabs.sync(list);
        const used = new Set(list.map(([, kind]) => kind.builtin).filter(Boolean));
        addSelect.setOptions(
            [
                { value: '', label: '+ Přidat druh' },
                ...Object.entries(BUILTIN_WASTE)
                    .filter(([key]) => !used.has(key))
                    .map(([key, def]) => ({ value: key, label: def.name })),
                { value: 'own', label: 'Vlastní druh…' },
            ],
            '',
        );
        const kind = selected ? kindOf(selected) : null;
        if (!kind) {
            panel = null;
            panelEl.replaceChildren(h('p', { class: 'cal-empty-note' }, 'Přidejte druh odpadu.'));
            return;
        }
        const signature = `${selected}|${kind.on}|${kind.mode}|${kind.builtin || ''}`;
        if (!panel || panel.signature !== signature) {
            panel = buildPanel(selected, kind);
            panel.signature = signature;
        }
        panelEl.setAttribute('aria-label', kind.name);
        panel.update(kind);
    }

    render();
    const unsubscribe = store.subscribe((event) => {
        if (event.type === 'replace' || (event.type === 'layout' && !event.live) || (event.type === 'content' && event.collection === 'wasteKinds')) render();
    });

    return {
        destroy() {
            unsubscribe();
            if (review) review.destroy();
            root.replaceChildren();
        },
    };
}
