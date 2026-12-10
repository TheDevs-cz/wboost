// The editable content of the cover, the back and the generated special pages — one set of field
// sections for two surfaces: the right panel of step 4 (`ui/pagepanel.js`) and the „Upravit obsah
// stránky“ popover of step 5 (`ui/step5.js`), for the designer AND the client.
//
// Three content collections (model/content.js, `CalendarContentRules`):
//   `pageContent[<page key>]`  texts + the photo with its crop          client may edit
//   `pageGroups[<id>]`         groups of lines (contacts, waste plan)    client may edit
//   `pageSetup[<page key>]`    layout of the cover, logo, alignment,     designer only — the
//                              legends, the notes column                 sections are not built for
//                                                                        a client
// Every keystroke is a `putItem` (never undoable, saved item-wise, listed in Historie); the page in
// the middle redraws from the store. A field never rebuilds for a value — the sections are rebuilt
// only when their STRUCTURE changes (another layout, a group or a line added / removed / moved).
//
// Contract:
//   `hasPageContent(page): boolean`          the page has fields here (not a week, not an uploaded page)
//   `mountPageContent(root, ctx, opts): { destroy() }`
//       opts.page()   the page (of `store.pages()`) whose content is edited
//
// DOM hooks: `[data-content-field="<name>"]` on every input / textarea (`title subtitle note heading
// salutation body signName signRole notesHeading footer name address phone email web imprint`),
// `[data-counter]`, `[data-format="bold|italic"]`, `[data-content-photo]` (file input),
// `[data-photo-crop]` (drag surface), `[data-photo-zoom]`, `[data-photo-remove]`,
// `[data-cover-layout="<n>"]`, `[data-setup="logo|logoSize|align"] [data-value]`,
// `[data-setup-check="clubLegend|wasteLegend|notes|logo"]`, `[data-group="<id>"]`,
// `[data-group-heading]`, `[data-group-toggle]`, `[data-group-highlight]`, `[data-group-remove]`,
// `[data-group-add]`, `[data-line="<n>"]`, `[data-line-label]`, `[data-line-value]`,
// `[data-line-remove]`, `[data-line-add]`, `.cal-grip` (drag handles of groups and lines),
// `[data-import-file="contacts"]` / `[data-import-template="contacts"]` („Nahrát z Excelu“ of the
// contacts, K35 — the review `[data-import-review="contacts"]` replaces the sections until it closes).
// Scope them with `.cal-pc` (or `[data-page-content="<page key>"]`, the root of the sections): the
// page SVG beside the panel carries `data-group` / `data-field` of its own.

import Sortable from 'sortablejs';
import { CONTENT_LIMITS, newId, nextPos, pageContentOf, pageGroupsOf, pageSetupOf, reorder } from '../model/content.js';
import { ZOOM_MAX, ZOOM_MIN, cropItem, normalizeCrop, panBy, photoPlacement, zoomTo } from '../model/photo-crop.js';
import { COVER_LAYOUTS, specialPhotoBox } from '../render/special.js';
import { checkRow, h, icon, segmented } from './dom.js';
import { styleBinding } from './controls/bind.js';
import { colorPalette } from './controls/color.js';
import { effectsEditor } from './controls/effects.js';
import { renderThumb } from './thumb.js';
import { hasGallery, pickGalleryAsset } from './gallery-pick.js';
import { mountPhotoEditor } from './photo-editor.js';
import { PHOTO_ACCEPT } from './photo-files.js';
import { fileTile, uploadAsset } from './tools/photos.js';
import { importBar, mountImportReview } from './tools/import.js';

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The content key of a page, `null` for pages without editable content (also `ui/photo-add.js`). */
export function contentKey(page) {
    if (!page) return null;
    if (page.kind === 'cover' || page.kind === 'back') return page.kind;
    if (page.kind !== 'special' || !page.special) return null;
    const { id, item } = page.special;
    return item && item.kind === id && pageContentOf({}, `sp:${id}`) ? `sp:${id}` : null;
}

export const hasPageContent = (page) => contentKey(page) !== null;

export function mountPageContent(root, ctx, opts) {
    const { store, env } = ctx;
    const designer = env.mode === 'designer';
    const body = h('div', { class: 'cal-pc' });
    // „Nahrát z Excelu“ of the contacts (K35): the review lives beside the sections, which rebuild
    // on every structure change, and hides them while it is open (as in Odpady)
    const reviewHost = h('div', { class: 'cal-pc-imp', hidden: true });
    root.replaceChildren(body, reviewHost);
    let review = null;
    let destroyed = false;

    let signature = null;
    let syncs = [];
    let sortables = [];
    let pendingFocus = null;
    /** Groups whose lines are shown; a new group opens, the first one is open from the start. */
    const open = new Set();
    let openSeeded = false;

    const content = () => store.getState().doc.content;
    const page = () => opts.page();
    const key = () => contentKey(page());
    const item = () => pageContentOf(content(), key());
    const setup = () => pageSetupOf(content(), key());
    const layoutOf = (p) => (p.kind === 'cover' ? setup().layout : p.special ? Number(p.special.item.layout) || 0 : 0);

    // ---- writes ------------------------------------------------------------------------------

    function writeContent(patch) {
        const k = key();
        if (!k) return;
        const next = { ...item(), ...patch };
        const stored = content().pageContent[k];
        if (same(next, pageContentOf({}, k))) {
            if (stored) store.removeItem('pageContent', k, page().title);
        } else store.putItem('pageContent', k, next, page().title);
    }

    function writeSetup(patch) {
        const k = key();
        if (!k || !designer) return;
        const next = { ...setup(), ...patch };
        if (same(next, pageSetupOf({}, k))) {
            if (content().pageSetup[k]) store.removeItem('pageSetup', k, page().title);
        } else store.putItem('pageSetup', k, next, page().title);
    }

    const groupOf = (id) => content().pageGroups[id] || null;
    function writeGroup(id, patch) {
        const group = groupOf(id);
        if (!group) return;
        store.putItem('pageGroups', id, { page: group.page, heading: group.heading, lines: group.lines, highlight: group.highlight === true, pos: group.pos, ...patch }, page().title);
    }

    // ---- field kit ----------------------------------------------------------------------------

    /** Label row with a live counter (`n / max`). */
    function labelRow(label, max) {
        const counter = max ? h('span', { class: 'cal-cnt', 'data-counter': '' }) : null;
        return { el: h('span', { class: 'cal-pcl' }, h('span', { class: 'lbl' }, label), counter), count: (n) => counter && (counter.textContent = `${n} / ${max}`) };
    }

    /** One text field bound to a key of the page's content. */
    function textField(name, label, max, o = {}) {
        const head = labelRow(label, max);
        const input = h(o.rows ? 'textarea' : 'input', {
            ...(o.rows ? { rows: String(o.rows) } : { type: 'text' }),
            maxlength: String(max),
            autocomplete: 'off',
            spellcheck: o.rows ? 'true' : 'false',
            placeholder: o.placeholder || '',
            'aria-label': label,
            'data-content-field': name,
        });
        input.addEventListener('input', () => {
            // an address has a fixed number of lines
            if (o.maxLines) {
                const rows = input.value.split('\n');
                if (rows.length > o.maxLines) input.value = rows.slice(0, o.maxLines).join('\n');
            }
            head.count(input.value.length);
            writeContent({ [name]: input.value });
        });
        if (!o.rows) {
            input.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') {
                    // Enter belongs to the field (handoff §8), not to a popover around it
                    event.stopPropagation();
                    input.blur();
                }
            });
        }
        const sync = () => {
            const value = item()[name] || '';
            if (document.activeElement !== input && input.value !== value) input.value = value;
            head.count(input.value.length);
        };
        syncs.push(sync);
        const field = h('span', { class: `inp sm${o.rows ? ' area' : ''}` }, input);
        return { el: h('div', { class: 'cal-p4s' }, head.el, o.before || null, field, o.hint ? h('span', { class: 'cap' }, o.hint) : null), input };
    }

    /** The body of the intro: a textarea with „tučně“ / „kurzíva“ that wrap the selection in marks. */
    function bodyField() {
        const wrap = (mark) => {
            const input = field.input;
            const { selectionStart: a, selectionEnd: b, value } = input;
            const picked = value.slice(a, b) || 'text';
            const next = `${value.slice(0, a)}${mark}${picked}${mark}${value.slice(b)}`;
            if (next.length > CONTENT_LIMITS.body) return;
            input.value = next;
            input.focus();
            input.setSelectionRange(a + mark.length, a + mark.length + picked.length);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        };
        const tools = h(
            'span',
            { class: 'cal-pcf', role: 'group', 'aria-label': 'Formát textu' },
            h('button', { type: 'button', class: 'btn xs btn-ghost', 'data-format': 'bold', title: 'Tučně — označený text obalí **hvězdičkami**', onClick: () => wrap('**') }, h('b', null, 'B'), 'Tučně'),
            h('button', { type: 'button', class: 'btn xs btn-ghost', 'data-format': 'italic', title: 'Kurzíva — označený text obalí *hvězdičkami*', onClick: () => wrap('*') }, h('i', null, 'I'), 'Kurzíva'),
        );
        const field = textField('body', 'Text', CONTENT_LIMITS.body, { rows: 12, before: tools, hint: 'Odstavce oddělte prázdným řádkem. **tučně**, *kurzíva*.' });
        return field.el;
    }

    /**
     * Photo with its crop: upload tile, a preview to drag the crop in, the quick zoom, „Upravit
     * výřez“ (the photo editor of `ui/photo-editor.js`, inline under the field — zoom, pan, quarter
     * turns, straightening, mirror; written once on „Hotovo“), remove. The preview places the
     * picture with `model/photo-crop.js`, the renderer's own maths.
     */
    function photoField(label, slotLabel) {
        const p = page();
        const box = specialPhotoBox(store.getState().doc, p);
        if (!box) return null;
        const ratio = box.w / box.h;
        const assetOf = (photo) => (photo && env.assets[photo.asset]) || null;
        const sized = (asset) => Boolean(asset && asset.width > 0 && asset.height > 0);
        const tile = fileTile({
            asset: null,
            label,
            tip: (has) => (has ? 'Vyměnit fotku' : 'Nahrát fotku'),
            accept: PHOTO_ACCEPT,
            attrs: { 'data-content-photo': '' },
            onFiles: async ([file]) => {
                const info = await uploadAsset(ctx, file, 'photo');
                if (info) {
                    closeEditor();
                    writeContent({ photo: cropItem(info.id, null) });
                }
            },
        });
        const image = h('img', { alt: '', draggable: 'false' });
        const surface = h('div', { class: 'cal-crop', 'data-photo-crop': '', title: 'Výřez posunete tažením', style: `aspect-ratio: ${ratio}; width: min(100%, ${Math.round(150 * ratio)}px)` }, image);
        const zoom = h('input', { type: 'range', min: String(ZOOM_MIN * 100), max: String(ZOOM_MAX * 100), step: '1', value: '100', 'aria-label': 'Zvětšení fotky', 'data-photo-zoom': '' });
        const zoomValue = h('output', { class: 'cal-5zv' }, '100 %');
        const edit = h('button', { type: 'button', class: 'btn xs btn-ghost', 'data-photo-edit': '', 'aria-expanded': 'false', title: 'Výřez, otočení a zrcadlení fotky', onClick: () => toggleEditor() }, icon('image-edit', 's14'), 'Upravit výřez');
        const remove = h('button', { type: 'button', class: 'btn xs btn-ghost', 'data-photo-remove': '', onClick: () => { closeEditor(); writeContent({ photo: null }); } }, icon('trash', 's14'), 'Odebrat');
        // „Z galerie“ (feedback K14 P2) under the hint — the designer's workspace only (`ui/gallery-pick.js`)
        const hintText = h('span', { class: 'cap' });
        const gallery = hasGallery()
            ? h('button', { type: 'button', class: 'btn xs btn-ghost', 'data-content-gallery': '', title: 'Vybrat z galerie projektu', onClick: () => pickFromGallery() }, icon('image-search', 's14'), 'Z galerie')
            : null;
        const hint = gallery ? h('span', { class: 'cal-ftbg' }, hintText, gallery) : hintText;
        async function pickFromGallery() {
            const info = await pickGalleryAsset(ctx, 'photo');
            if (info) {
                closeEditor();
                writeContent({ photo: cropItem(info.id, null) });
            }
        }
        const controls = h('div', { class: 'cal-cropc' }, h('span', { class: 'cal-5z' }, icon('minus', 's14'), zoom, icon('plus', 's14'), zoomValue), edit, remove);

        // „Upravit výřez“ — one inline editor under the controls
        let editing = null;
        function closeEditor() {
            if (!editing) return;
            const { editor, host } = editing;
            editing = null;
            editor.destroy();
            host.remove();
            edit.setAttribute('aria-expanded', 'false');
        }
        function toggleEditor() {
            if (editing) {
                closeEditor();
                return;
            }
            const photo = item().photo;
            const asset = assetOf(photo);
            if (!photo || !sized(asset)) return;
            const host = h('div', { class: 'cal-pe-inline', 'data-photo-editing': key() });
            controls.after(host);
            const back = () => edit.focus({ preventScroll: true });
            const editor = mountPhotoEditor(host, {
                frame: box,
                trim: { x0: 0, y0: 0, x1: store.getState().doc.design.page.width, y1: store.getState().doc.design.page.height },
                asset: { ...asset, id: photo.asset },
                crop: photo,
                onDone: (next) => {
                    closeEditor();
                    const now = item().photo;
                    if (next && now && now.asset === next.asset) writeContent({ photo: next });
                    back();
                },
                onCancel: () => {
                    closeEditor();
                    back();
                },
            });
            editing = { editor, host, asset: photo.asset };
            edit.setAttribute('aria-expanded', 'true');
            editor.focus();
        }

        const paint = (photo) => {
            const asset = assetOf(photo);
            tile.setAsset(asset);
            surface.hidden = !asset;
            controls.hidden = !asset;
            hintText.textContent = asset ? 'Výřez posunete tažením v náhledu.' : slotLabel;
            // the photo went away or was replaced under an open editor
            if (editing && (!photo || photo.asset !== editing.asset)) closeEditor();
            if (!asset) return;
            edit.hidden = !sized(asset);
            const url = asset.previewUrl || asset.url;
            if (image.getAttribute('src') !== url) image.src = url;
            const placed = sized(asset) ? photoPlacement(box, asset, photo) : null;
            if (placed) {
                // in % of the frame: the centre, the size, then the turn and the mirror
                const cx = placed.transform ? placed.transform.cx : placed.x + placed.w / 2;
                const cy = placed.transform ? placed.transform.cy : placed.y + placed.h / 2;
                image.style.width = `${(placed.w / box.w) * 100}%`;
                image.style.height = `${(placed.h / box.h) * 100}%`;
                image.style.left = `${((cx - placed.w / 2 - box.x) / box.w) * 100}%`;
                image.style.top = `${((cy - placed.h / 2 - box.y) / box.h) * 100}%`;
                image.style.transform = placed.transform ? `rotate(${placed.transform.rotate}deg)${placed.transform.flip ? ' scaleX(-1)' : ''}` : '';
            }
            const z = Math.round(normalizeCrop(photo).zoom * 100);
            if (document.activeElement !== zoom) zoom.value = String(z);
            zoomValue.textContent = `${z} %`;
        };
        zoom.addEventListener('input', () => {
            const photo = item().photo;
            const asset = assetOf(photo);
            if (!photo) return;
            const next = sized(asset) ? zoomTo(box, asset, photo, Number(zoom.value) / 100) : { ...photo, zoom: Number(zoom.value) / 100 };
            writeContent({ photo: cropItem(photo.asset, next) });
        });
        surface.addEventListener('pointerdown', (event) => {
            const photo = item().photo;
            const asset = assetOf(photo);
            if (!sized(asset) || event.button > 0) return;
            event.preventDefault();
            surface.setPointerCapture(event.pointerId);
            const mmPerPx = box.w / surface.getBoundingClientRect().width;
            const start = { x: event.clientX, y: event.clientY };
            const move = (e) => {
                const next = panBy(box, asset, photo, (e.clientX - start.x) * mmPerPx, (e.clientY - start.y) * mmPerPx);
                writeContent({ photo: cropItem(photo.asset, next) });
            };
            const up = () => {
                surface.removeEventListener('pointermove', move);
                surface.removeEventListener('pointerup', up);
                surface.removeEventListener('pointercancel', up);
            };
            surface.addEventListener('pointermove', move);
            surface.addEventListener('pointerup', up);
            surface.addEventListener('pointercancel', up);
        });
        syncs.push(() => paint(item().photo));
        return h('div', { class: 'cal-p4s' }, h('span', { class: 'lbl' }, label), h('div', { class: 'cal-ftr' }, tile, h('div', { class: 'cal-ftb' }, hint)), surface, controls, designer ? photoEffects() : null);
    }

    /**
     * „Efekty fotky“ — the layer effects of the photos of the cover, the intro and the contacts page:
     * one list in the style (`styles.specialPhoto.effects`), designer only, undoable like every style.
     */
    function photoEffects() {
        if (!store.getState().doc.design.layout) return null;
        const binding = styleBinding(store, 'specialPhoto.effects');
        const editor = effectsEditor({ value: binding.get(), palette: colorPalette(env), path: 'specialPhoto.effects', onStart: binding.onStart, onChange: binding.onChange, onCommit: binding.onCommit });
        syncs.push(() => editor.setValue(binding.get()));
        return h('div', { class: 'cal-pcfx' }, h('span', { class: 'lbl' }, 'Efekty fotky'), h('span', { class: 'cap' }, 'Platí pro fotky titulní strany, úvodu a kontaktů.'), editor);
    }

    function setupSegment(name, label, options) {
        const control = segmented({ options, value: setup()[name], label, full: true, attrs: { 'data-setup': name }, onChange: (value) => writeSetup({ [name]: value }) });
        syncs.push(() => control.setValue(setup()[name]));
        return h('div', { class: 'cal-p4s' }, h('span', { class: 'lbl' }, label), control);
    }

    function setupCheck(name, label) {
        const control = checkRow({ label, checked: setup()[name] === true, attrs: { 'data-setup-check': name }, onChange: (on) => writeSetup({ [name]: on }) });
        syncs.push(() => control.setChecked(setup()[name] === true));
        return control;
    }

    /** Layout thumbnails of the cover — drawn with the real content. */
    function coverLayouts() {
        const p = page();
        const cards = COVER_LAYOUTS.map((name, layout) => {
            const picture = h('span', { class: 'cal-splp' });
            const button = h('button', { type: 'button', role: 'radio', class: 'cal-splc', 'aria-checked': 'false', 'data-cover-layout': String(layout), onClick: () => writeSetup({ layout }) }, picture, h('span', { class: 'cap' }, name));
            return { layout, button, picture };
        });
        let painted = null;
        syncs.push(() => {
            const state = store.getState();
            const current = setup().layout;
            for (const card of cards) {
                card.button.classList.toggle('on', card.layout === current);
                card.button.setAttribute('aria-checked', String(card.layout === current));
            }
            // the thumbnails follow the content, but not every keystroke repaints four pages at once
            const stamp = state.doc;
            if (painted === stamp) return;
            painted = stamp;
            clearTimeout(coverLayouts.timer);
            coverLayouts.timer = setTimeout(() => {
                const { doc } = store.getState();
                for (const card of cards) {
                    const variant = { ...doc, content: { ...doc.content, pageSetup: { ...doc.content.pageSetup, cover: { ...pageSetupOf(doc.content, 'cover'), layout: card.layout } } } };
                    try {
                        card.picture.innerHTML = renderThumb(variant, p, ctx, { holes: false });
                    } catch (error) {
                        console.error('[calendar] cover thumbnail failed', error);
                    }
                }
            }, cards[0].picture.firstChild ? 250 : 0);
        });
        const { width, height } = store.getState().doc.design.page;
        return h('div', { class: 'cal-p4s', style: `--cal-page-ratio: ${width / height}` }, h('span', { class: 'lbl' }, 'Rozvržení'), h('div', { class: 'cal-spl', role: 'radiogroup', 'aria-label': 'Rozvržení titulní strany' }, ...cards.map((card) => card.button)));
    }

    // ---- groups of lines -----------------------------------------------------------------------

    function groupsEditor(groupPage, label, addLabel) {
        const groups = pageGroupsOf(content(), groupPage);
        if (!openSeeded) {
            openSeeded = true;
            if (groups.length) open.add(groups[0][0]);
        }
        const cards = groups.map(([id, group]) => {
            const isOpen = open.has(id);
            const heading = h('input', { type: 'text', maxlength: String(CONTENT_LIMITS.groupHeading), autocomplete: 'off', placeholder: 'Nadpis skupiny', 'aria-label': 'Nadpis skupiny', 'data-group-heading': '' });
            heading.value = group.heading;
            heading.addEventListener('input', () => writeGroup(id, { heading: heading.value }));
            heading.addEventListener('keydown', (event) => {
                if (event.key === 'Enter') {
                    event.stopPropagation();
                    heading.blur();
                }
            });
            syncs.push(() => {
                const current = groupOf(id);
                if (current && document.activeElement !== heading && heading.value !== current.heading) heading.value = current.heading;
            });
            const toggle = h(
                'button',
                {
                    type: 'button',
                    class: 'btn icon xs btn-ghost',
                    'aria-expanded': String(isOpen),
                    'aria-label': isOpen ? 'Sbalit řádky' : 'Rozbalit řádky',
                    title: isOpen ? 'Sbalit řádky' : `Rozbalit řádky (${group.lines.length})`,
                    'data-group-toggle': '',
                    onClick: () => {
                        if (open.has(id)) open.delete(id);
                        else open.add(id);
                        refresh();
                    },
                },
                icon(isOpen ? 'chev-down' : 'chev-right', 's16'),
            );
            const remove = h(
                'button',
                {
                    type: 'button',
                    class: 'btn icon xs btn-ghost',
                    'aria-label': 'Smazat skupinu',
                    title: 'Smazat skupinu',
                    'data-group-remove': '',
                    onClick: () => {
                        open.delete(id);
                        store.removeItem('pageGroups', id, page().title);
                    },
                },
                icon('trash', 's16'),
            );
            const head = h('div', { class: 'cal-gh' }, h('span', { class: 'cal-grip', title: 'Přetáhněte pro změnu pořadí', 'aria-hidden': 'true' }, icon('grip', 's14')), h('span', { class: 'inp sm' }, heading), toggle, remove);
            const children = [head];
            if (isOpen) {
                const rows = group.lines.map((line, index) => {
                    const write = (patch) => {
                        const current = groupOf(id);
                        if (!current) return;
                        writeGroup(id, { lines: current.lines.map((l, i) => (i === index ? { label: l.label, value: l.value, ...patch } : l)) });
                    };
                    const labelInput = h('input', { type: 'text', maxlength: String(CONTENT_LIMITS.lineLabel), autocomplete: 'off', placeholder: 'Popisek', 'aria-label': 'Popisek řádku', 'data-line-label': '' });
                    const valueInput = h('input', { type: 'text', maxlength: String(CONTENT_LIMITS.lineValue), autocomplete: 'off', placeholder: 'Text řádku', 'aria-label': 'Text řádku', 'data-line-value': '' });
                    labelInput.value = line.label;
                    valueInput.value = line.value;
                    labelInput.addEventListener('input', () => write({ label: labelInput.value }));
                    valueInput.addEventListener('input', () => write({ value: valueInput.value }));
                    for (const input of [labelInput, valueInput]) {
                        input.addEventListener('keydown', (event) => {
                            if (event.key !== 'Enter') return;
                            event.stopPropagation();
                            event.preventDefault();
                            // Enter in the last line continues with a new one, like a list
                            if (index === group.lines.length - 1 && group.lines.length < CONTENT_LIMITS.lines) addLine(id);
                            else input.blur();
                        });
                    }
                    syncs.push(() => {
                        const current = groupOf(id);
                        const now = current && current.lines[index];
                        if (!now) return;
                        if (document.activeElement !== labelInput && labelInput.value !== now.label) labelInput.value = now.label;
                        if (document.activeElement !== valueInput && valueInput.value !== now.value) valueInput.value = now.value;
                    });
                    return h(
                        'div',
                        { class: 'cal-gl', 'data-line': String(index) },
                        h('span', { class: 'cal-grip', title: 'Přetáhněte pro změnu pořadí', 'aria-hidden': 'true' }, icon('grip', 's14')),
                        h('span', { class: 'inp sm cal-gll' }, labelInput),
                        h('span', { class: 'inp sm cal-glv' }, valueInput),
                        h(
                            'button',
                            {
                                type: 'button',
                                class: 'btn icon xs btn-ghost',
                                'aria-label': 'Odebrat řádek',
                                title: 'Odebrat řádek',
                                'data-line-remove': '',
                                onClick: () => {
                                    const current = groupOf(id);
                                    if (current) writeGroup(id, { lines: current.lines.filter((_, i) => i !== index) });
                                },
                            },
                            icon('x', 's14'),
                        ),
                    );
                });
                const list = h('div', { class: 'cal-gls' }, ...rows);
                const highlight = checkRow({ label: 'Zvýraznit (tísňová čísla)', checked: group.highlight === true, attrs: { 'data-group-highlight': '' }, onChange: (on) => writeGroup(id, { highlight: on }) });
                const full = group.lines.length >= CONTENT_LIMITS.lines;
                children.push(
                    list,
                    h(
                        'div',
                        { class: 'cal-gf' },
                        h('button', { type: 'button', class: 'btn xs btn-ghost', 'data-line-add': '', disabled: full, title: full ? `Skupina může mít nejvýše ${CONTENT_LIMITS.lines} řádků` : null, onClick: () => addLine(id) }, icon('plus', 's14'), 'Řádek'),
                        highlight,
                    ),
                );
                if (rows.length > 1) {
                    sortables.push(
                        Sortable.create(list, {
                            handle: '.cal-grip',
                            draggable: '.cal-gl',
                            animation: 120,
                            forceFallback: true,
                            fallbackClass: 'cal-sp-ghost',
                            chosenClass: 'drag',
                            onEnd: () => {
                                const current = groupOf(id);
                                if (!current) return;
                                const order = [...list.querySelectorAll('[data-line]')].map((el) => Number(el.dataset.line));
                                const lines = order.map((i) => current.lines[i]).filter(Boolean);
                                if (lines.length === current.lines.length && order.some((i, k) => i !== k)) writeGroup(id, { lines });
                                // the rows are bound to their index: always rebuild them in the stored order
                                build();
                            },
                        }),
                    );
                }
            }
            return h('section', { class: `cal-g${isOpen ? ' open' : ''}${group.highlight ? ' hl' : ''}`, 'data-group': id }, ...children);
        });

        const list = h('div', { class: 'cal-gs' }, ...cards);
        if (cards.length > 1) {
            sortables.push(
                Sortable.create(list, {
                    handle: '.cal-gh > .cal-grip',
                    draggable: '.cal-g',
                    animation: 120,
                    forceFallback: true,
                    fallbackClass: 'cal-sp-ghost',
                    chosenClass: 'drag',
                    onEnd: () => {
                        const ids = [...list.querySelectorAll(':scope > [data-group]')].map((el) => el.dataset.group);
                        // the other page's groups keep their place relative to each other
                        const scoped = Object.fromEntries(pageGroupsOf(content(), groupPage));
                        const changed = reorder(scoped, ids);
                        const ops = Object.entries(changed).map(([id, group]) => ({ c: 'pageGroups', id, v: group, label: page().title }));
                        if (ops.length) store.applyOps(ops);
                        build();
                    },
                }),
            );
        }
        const total = Object.keys(content().pageGroups).length;
        const full = total >= CONTENT_LIMITS.groups;
        const add = h(
            'button',
            {
                type: 'button',
                class: 'btn sm btn-tertiary cal-gadd',
                'data-group-add': '',
                disabled: full,
                title: full ? `Skupin může být nejvýše ${CONTENT_LIMITS.groups}` : null,
                onClick: () => {
                    const id = newId();
                    open.add(id);
                    pendingFocus = `[data-group="${id}"] [data-group-heading]`;
                    store.putItem('pageGroups', id, { page: groupPage, heading: '', lines: [{ label: '', value: '' }], highlight: false, pos: nextPos(content().pageGroups) }, page().title);
                },
            },
            icon('plus', 's16'),
            addLabel,
        );
        return h('div', { class: 'cal-p4s' }, h('span', { class: 'lbl' }, label), cards.length ? null : h('span', { class: 'cap' }, 'Zatím tu nic není. Skupina má nadpis a řádky — volný text, nebo popisek a hodnotu (Telefon · 558 733 131).'), list, add);
    }

    function addLine(id) {
        const current = groupOf(id);
        if (!current || current.lines.length >= CONTENT_LIMITS.lines) return;
        pendingFocus = `[data-group="${id}"] [data-line="${current.lines.length}"] [data-line-label]`;
        writeGroup(id, { lines: [...current.lines, { label: '', value: '' }] });
    }

    // ---- the sections of each page ---------------------------------------------------------------

    function sections() {
        const p = page();
        const k = key();
        if (!k) return [];
        const year = store.getState().doc.design.year;
        const layout = layoutOf(p);
        const L = CONTENT_LIMITS;
        const out = [];
        const note = (text) => h('p', { class: 'cap cal-pcn' }, text);

        if (k === 'cover') {
            if (designer) out.push(coverLayouts());
            if (layout !== 3) {
                out.push(textField('title', 'Titulek', L.title, { placeholder: `Kalendář ${year}` }).el);
                out.push(textField('subtitle', 'Podtitul', L.subtitle, { placeholder: 'např. název obce' }).el);
                out.push(textField('note', 'Doplňkový řádek', L.coverNote, { placeholder: 'např. www.obec.cz' }).el);
            } else out.push(note('Rozvržení „Jen fotografie“ je pro hotovou grafiku titulní strany — texty se na ni netisknou.'));
            if (layout !== 2) out.push(photoField('Titulní fotografie', 'JPG, PNG, WebP nebo HEIC. Fotka pokryje celou plochu.'));
            if (designer) {
                out.push(
                    setupSegment('logo', 'Logo', [
                        { value: 'none', label: 'Bez loga' },
                        { value: 'tl', label: 'Vlevo' },
                        { value: 'tc', label: 'Uprostřed' },
                        { value: 'tr', label: 'Vpravo' },
                        { value: 'title', label: 'U titulku' },
                    ]),
                );
                out.push(
                    setupSegment('logoSize', 'Velikost loga', [
                        { value: 's', label: 'Malé' },
                        { value: 'm', label: 'Střední' },
                        { value: 'l', label: 'Velké' },
                    ]),
                );
                const styles = store.getState().doc.design.layout ? store.getState().doc.design.layout.styles : null;
                if (!styles || !styles.logo.asset) out.push(note('Logo se bere ze stylu kalendáře — nahrajete ho u prvku Logo ve Stylu stránek. Leží nad fotografií.'));
            }
        } else if (k === 'sp:intro') {
            out.push(textField('heading', 'Nadpis', L.heading, { placeholder: p.title }).el);
            out.push(textField('salutation', 'Oslovení', L.salutation, { placeholder: 'např. Milí občané,' }).el);
            out.push(bodyField());
            out.push(textField('signName', 'Podpis — jméno', L.signName, { placeholder: 'např. Ing. Jana Nováková' }).el);
            out.push(textField('signRole', 'Podpis — funkce', L.signRole, { placeholder: 'např. starostka obce' }).el);
            if (layout !== 1) out.push(photoField(layout === 2 ? 'Portrét' : 'Fotografie', 'JPG, PNG, WebP nebo HEIC. Průhledné PNG zůstane bez pozadí.'));
            if (designer) {
                out.push(
                    setupSegment('align', 'Zarovnání textu', [
                        { value: 'left', label: 'Vlevo' },
                        { value: 'justify', label: 'Do bloku' },
                    ]),
                );
            }
        } else if (k === 'sp:contacts') {
            out.push(textField('heading', 'Nadpis', L.heading, { placeholder: p.title }).el);
            out.push(h('div', { class: 'cal-p4s' }, contactsBar));
            out.push(groupsEditor('sp:contacts', 'Kontakty', 'Přidat skupinu'));
            if (layout === 3) out.push(photoField('Fotografie', 'JPG, PNG, WebP nebo HEIC.'));
            if (designer) out.push(h('div', { class: 'cal-p4s' }, h('span', { class: 'lbl' }, 'Na stránce dále'), setupCheck('notes', 'Místo na poznámky (linky)'), setupCheck('clubLegend', 'Vysvětlivky spolků'), setupCheck('wasteLegend', 'Legenda svozu odpadů')));
            if (setup().notes) out.push(textField('notesHeading', 'Nadpis poznámek', L.notesHeading, { placeholder: 'Poznámky' }).el);
        } else if (k === 'sp:year') {
            out.push(textField('heading', 'Nadpis', L.heading, { placeholder: `${p.title} ${year + (p.special.item.nextYear ? 1 : 0)}` }).el);
            out.push(textField('note', 'Poznámka pod mřížkou', L.note, { placeholder: 'např. Státní svátky jsou vyznačeny červeně.' }).el);
        } else if (k === 'sp:waste') {
            out.push(textField('heading', 'Nadpis', L.heading, { placeholder: `${p.title} ${year}` }).el);
            out.push(textField('note', 'Poznámka pod mřížkou', L.note, { placeholder: 'např. Přistavujte prosím odpady před dnem svozu.' }).el);
            if (layout === 1) out.push(groupsEditor('sp:waste', 'Texty vedle mřížky', 'Přidat blok'));
            else if (designer) out.push(note('Texty vedle mřížky (velkoobjemový odpad, sběrný dvůr…) nabízí rozvržení „Mřížka + texty“.'));
        } else if (k === 'sp:notes') {
            out.push(textField('heading', 'Nadpis', L.heading, { placeholder: p.title }).el);
        } else if (k === 'back') {
            if (p.backVariant === 'contacts') {
                out.push(textField('name', 'Název', L.name, { placeholder: 'např. Obec Chotěbuz' }).el);
                out.push(textField('address', 'Adresa', L.address, { rows: 3, maxLines: L.addressLines, placeholder: 'Ulice a číslo\nPSČ a obec' }).el);
                out.push(textField('phone', 'Telefon', L.phone, { placeholder: '+420 …' }).el);
                out.push(textField('email', 'E-mail', L.email).el);
                out.push(textField('web', 'Web', L.web, { placeholder: 'www.…' }).el);
                out.push(textField('imprint', 'Tiráž', L.imprint, { placeholder: 'např. Vydala obec … · Grafika: …' }).el);
                if (designer) out.push(h('div', { class: 'cal-p4s' }, setupCheck('logo', 'Zobrazit logo')));
            } else {
                out.push(textField('heading', 'Nadpis', L.heading, { placeholder: `Přehled roku ${year}` }).el);
                out.push(textField('footer', 'Řádek pod přehledem', L.footer).el);
                out.push(textField('imprint', 'Tiráž', L.imprint, { placeholder: 'např. Vydala obec … · Grafika: …' }).el);
                out.push(note('Se zapnutým Ročním kalendáriem nese zadní strana místo přehledu roku kontakty.'));
            }
        }
        return out.filter(Boolean);
    }

    /** What decides which fields exist. */
    function signatureOf() {
        const p = page();
        const k = key();
        if (!k) return '';
        const groups = k === 'sp:contacts' || k === 'sp:waste' ? pageGroupsOf(content(), k).map(([id, g]) => `${id}:${g.lines.length}:${open.has(id) ? 1 : 0}:${g.highlight ? 1 : 0}`) : [];
        const s = setup();
        return [k, p.title, layoutOf(p), p.backVariant || '', s && s.notes ? 1 : 0, store.getState().doc.design.year, groups.join(',')].join('|');
    }

    // ---- „Nahrát z Excelu“ (K35) -------------------------------------------------------------------

    const contactsBar = importBar(ctx, 'contacts', (table) => {
        if (destroyed || key() !== 'sp:contacts') return;
        closeReview();
        body.hidden = true;
        reviewHost.hidden = false;
        review = mountImportReview(reviewHost, ctx, {
            kind: 'contacts',
            table,
            label: page().title,
            onClose(result) {
                closeReview();
                if (result && result.imported.length) {
                    open.clear();
                    open.add(result.imported[0]);
                }
                build();
            },
        });
    });

    function closeReview() {
        if (!review) return;
        review.destroy();
        review = null;
        reviewHost.hidden = true;
        body.hidden = false;
    }

    function build() {
        if (key() !== 'sp:contacts') closeReview();
        for (const sortable of sortables) sortable.destroy();
        sortables = [];
        syncs = [];
        body.dataset.pageContent = key() || '';
        body.replaceChildren(...sections());
        // after the sections: building them decides which group starts open
        signature = signatureOf();
        for (const sync of syncs) sync();
        if (pendingFocus) {
            const target = body.querySelector(pendingFocus);
            pendingFocus = null;
            if (target) target.focus({ preventScroll: false });
        }
    }

    function refresh() {
        if (signatureOf() !== signature) build();
        else for (const sync of syncs) sync();
    }

    build();
    const unsubscribe = store.subscribe((event) => {
        if (event.type === 'status' || event.type === 'ui' || (event.type === 'layout' && event.live)) return;
        refresh();
    });

    return {
        destroy() {
            destroyed = true;
            closeReview();
            unsubscribe();
            clearTimeout(coverLayouts.timer);
            for (const sortable of sortables) sortable.destroy();
            root.replaceChildren();
        },
    };
}
