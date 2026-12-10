// Everything a user can do ON the large step-5 page (handoff §4.7, §10.14; architecture §D.7
// "Step 5"). Owner: phase P7a; used only by `step5.js`. CSS: calendar-preview.css.
//
// `mountStep5Overlay(overlayRoot, ctx, opts): { update(geometry, scale, page, view), focusCrop(), openDay(date), editCaption(), outerSides(geometry), isCompact(geometry, scale), destroy() }`
//   overlayRoot    element lying exactly over the page picture (its origin = the SVG's top-left)
//   opts.controls  element that receives the photo controls row (`.cal-5ph`)
//   opts.picture   `() => SVGElement | null` — the page SVG; used ONLY to move the photo's
//                  `<image>` while the user drags or zooms (no re-render and no re-decoding of a
//                  print-size photo per pointer event). Positions never come from SVG nodes.
//   update(geometry, scale, page, view)
//                  `geometry` = `store.geometry(page)` (null for a non-week page), `scale` = px per
//                  mm, `view = { box: viewBox in mm, area: { x0, y0, x1, y1 } }` — `area` is the
//                  part of the page that is drawn (bleed box for the designer, trim for the client);
//                  `view.compact` = the day rows are too low for a button each (see below)
//   isCompact(geometry, scale)
//                  true when a day row is lower than `COMPACT_ROW` px at this scale (a phone, most of
//                  all a 14-day page): round buttons per row would overlap their neighbours. Then
//                  the ROW ITSELF is the button — `button.cal-5row[data-day-row="<date>"]` lies over
//                  each day row and opens the same plus menu — there are no `[data-day-plus]`
//                  buttons, and the warning / comment marks shrink to the row height.
//                  `.cal-5o.compact` marks the mode; `step5.js` narrows the gutters and shows the hint.
//
// What it draws (elements are reused between updates, so focus survives a re-render):
//   .cal-5ps[data-photo-surface]      drag surface over the photo frame: dragging pans the crop
//   [data-photo-upload] (file input), [data-photo-zoom] (range 100–500), [data-photo-remove],
//   [data-photo-edit] („Upravit fotku“ → the photo editor of `ui/photo-editor.js` in a floating panel;
//                     its draft is previewed on the page and re-applied after every re-render),
//   [data-photo-gallery] („Z galerie“ — the designer's workspace only, `ui/gallery-pick.js`)
//   [data-caption-edit]               pencil at the caption → caption editor (a textarea, `n / 500 znaků`,
//                                     Enter = a new line, Ctrl / ⌘ + Enter = Uložit — K33); a
//                                     page with a photo and no caption opens it with the file-name
//                                     suggestion (`captionFromFileName`, K18)
//   a photo put here (upload, „Z galerie“) goes through `setPagePhoto` of `ui/tools/photos.js`:
//                                     an empty caption starts from the cleaned file name (K18)
//   [data-day-plus="<date>"]          plus per day row, on the OUTER side of its frame
//   [data-day-row="<date>"]           compact mode only: the day row as the button of the plus menu
//   [data-day-comments="<date>"]      bubble with the number of comments → the thread
//   [data-day-warning="<date>"], [data-photo-warning]   warning badges — buttons (aria-label =
//                                     the title(s)); hover or click / tap opens the explanation
//                                     with its fixes (`bindWarningBadge`, `[data-cal-popover="warning"]`)
//   opts.warningHandlers?()           extra warning actions of the step (`ui/warnings.js` Handlers);
//                                     the overlay itself does 'photo-crop', 'day' and 'caption'
//   API: `focusCrop()` — opens the photo editor (K14); for a photo without a pixel size it points
//        at the crop (drag surface pulse, zoom slider focused);
//        `openDay(date)` — the plus menu of a day row (its collections and events, removable);
//        `editCaption()` — the caption editor of the shown page (warning action 'caption', K33)
// Popovers carry `data-cal-popover="plus | waste | event | comment | caption"`; inside:
//   [data-plus-option="waste|event|comment"], [data-day-remove="<collection>/<id>"],
//   [data-field="kind|name|club|text|caption"], [data-counter]
//
// Every change is a content item write with a label (`putItem` / `removeItem`), so it is saved
// item-wise and the server lists it in Historie. Nothing here touches the layout.

import { parts } from '../generate/dates.js';
import { newId, sorted } from '../model/content.js';
import { CAPTION_MAX, captionFromFileName, cleanCaption } from '../model/photo-caption.js';
import { isElementVisible } from '../model/elements.js';
import { ZOOM_MAX, ZOOM_MIN, cropItem, normalizeCrop, panBy, photoPlacement, transformAttr, zoomTo } from '../model/photo-crop.js';
import { h, icon, relativeTime } from './dom.js';
import { hasGallery, pickGalleryAsset } from './gallery-pick.js';
import { closePhotoEditor, openPhotoEditor, weekPhotoEditing } from './photo-editor.js';
import { bindPhotoAdd, emptyPhoto } from './photo-add.js';
import { CONFIRM_KEYS } from './caption-field.js';
import { PHOTO_ACCEPT, PHOTO_FORMAT_MESSAGE, isPhotoFile } from './photo-files.js';
import { closePopover, openPopover } from './popover.js';
import { setPagePhoto } from './tools/photos.js';
import { badgeLabel, bindWarningBadge, dayWarnings, photoWarnings } from './warnings.js';

const EVENT_MAX = 80;
const COMMENT_MAX = 500;
const GAP = 6;
/** Below this row height (px) the per-day buttons are replaced by tappable rows. */
export const COMPACT_ROW = 20;
const DRAG_PX = 3;

const dayLabel = (date) => {
    const p = parts(date);
    return `${p.d}. ${p.m}.`;
};
const dayTitle = (date) => {
    const p = parts(date);
    return `${p.d}. ${p.m}. ${p.y}`;
};

/** Which page sides carry day buttons: a frame's outer side is the one nearer to its page edge. */
export function outerSides(geometry, pageWidth) {
    const sides = { left: false, right: false };
    if (!geometry) return sides;
    for (const frame of geometry.frames) {
        if (frame.box.x + frame.box.w / 2 < pageWidth / 2) sides.left = true;
        else sides.right = true;
    }
    return sides;
}

export function mountStep5Overlay(overlayRoot, ctx, opts = {}) {
    const { store, env } = ctx;
    const nodes = new Map();
    let last = { geometry: null, scale: 1, page: null, view: null };
    let pageKey = null;
    let busy = false;

    const design = () => store.getState().doc.design;
    const content = () => store.getState().doc.content;
    const photoItem = () => (last.page ? content().pagePhotos[last.page.key] || null : null);
    const assetOf = (item) => (item && env.assets[item.asset]) || null;
    const photoBox = () => design().layout.boxes.photo;

    // ---- photo controls (built once, updated in place) ---------------------------------------

    const fileInput = h('input', { type: 'file', class: 'sr', accept: PHOTO_ACCEPT, 'data-photo-upload': true });
    const uploadText = h('span', null, 'Nahrát fotku');
    const uploadLabel = h('label', { class: 'btn sm btn-tertiary cal-5up' }, fileInput, icon('image', 's16'), uploadText);
    // „Upravit fotku“ (feedback K14): the whole crop — zoom, pan, quarter turns, straightening, mirror
    const editButton = h('button', { type: 'button', class: 'btn sm btn-tertiary', 'data-photo-edit': true, title: 'Výřez, otočení a zrcadlení fotky' }, icon('image-edit', 's16'), h('span', null, 'Upravit fotku'));
    const zoomInput = h('input', { type: 'range', min: String(ZOOM_MIN * 100), max: String(ZOOM_MAX * 100), step: '1', value: '100', 'aria-label': 'Zvětšení fotky', 'data-photo-zoom': true });
    const zoomValue = h('output', { class: 'cal-5zv' }, '100 %');
    const zoomWrap = h('span', { class: 'cal-5z' }, icon('minus', 's14'), zoomInput, icon('plus', 's14'), zoomValue);
    const hint = h('span', { class: 'cap cal-5hint' }, 'Fotku posunete tažením');
    const removeButton = h('button', { type: 'button', class: 'btn icon sm btn-ghost', 'data-photo-remove': true, 'aria-label': 'Odebrat fotku', title: 'Odebrat fotku' }, icon('trash', 's16'));
    // „Z galerie“ (feedback K14 P2): the designer's workspace has the project's gallery
    const galleryButton = hasGallery() ? h('button', { type: 'button', class: 'btn sm btn-tertiary', 'data-photo-gallery': true, title: 'Vybrat fotku z galerie projektu' }, icon('image-search', 's16'), h('span', null, 'Z galerie')) : null;
    const controls = h('div', { class: 'cal-5ph', hidden: true }, uploadLabel, galleryButton, editButton, zoomWrap, hint, removeButton);
    if (opts.controls) opts.controls.append(controls);

    const photoImage = () => {
        const svg = opts.picture ? opts.picture() : null;
        return svg ? svg.querySelector('g[data-el="photo"] image') : null;
    };

    /**
     * Moves the photo's `<image>` without a re-render (live feedback of a pan, a zoom or the photo
     * editor's draft) — `photoPlacement` is what the renderer places it with.
     */
    function previewCrop(crop) {
        const image = photoImage();
        const asset = assetOf(photoItem());
        const p = image && asset ? photoPlacement(photoBox(), asset, crop) : null;
        if (!p) return;
        image.setAttribute('x', String(p.x));
        image.setAttribute('y', String(p.y));
        image.setAttribute('width', String(p.w));
        image.setAttribute('height', String(p.h));
        const transform = transformAttr(p);
        if (transform) image.setAttribute('transform', transform);
        else image.removeAttribute('transform');
    }

    /** Stores the crop of the shown page's photo (rotate / flip kept; written only when not default). */
    function writeCrop(patch) {
        const item = photoItem();
        if (!item || !last.page) return;
        store.putItem('pagePhotos', last.page.key, cropItem(item.asset, { ...item, ...patch }), last.page.title);
    }

    // the photo editor's draft while it is open: re-applied after every re-render of the page
    let editDraft = null;
    function openEditor() {
        const page = last.page;
        const editing = weekPhotoEditing(ctx, page);
        if (!editing) return;
        openPhotoEditor({
            ...editing,
            title: `Upravit fotku — ${page.title}`,
            anchor: editButton,
            returnFocus: () => editButton,
            onPreview: (crop) => {
                editDraft = crop;
                previewCrop(crop);
            },
            onDone: (next) => {
                editDraft = null;
                editing.save(next);
            },
            onCancel: () => {
                editDraft = null;
            },
        });
    }
    editButton.addEventListener('click', openEditor);

    async function upload(file) {
        const page = last.page;
        if (!file || !page || busy) return;
        if (!isPhotoFile(file)) {
            ctx.toast(PHOTO_FORMAT_MESSAGE, true);
            return;
        }
        if (env.maxFileSize && file.size > env.maxFileSize) {
            ctx.toast('Soubor je větší než 10 MB.', true);
            return;
        }
        busy = true;
        uploadLabel.classList.add('busy');
        fileInput.disabled = true;
        try {
            const info = await ctx.api.upload(file, 'photo');
            store.addAsset(info);
            // centred at 100 % (handoff §8); an empty caption starts from the file name (K18)
            setPagePhoto(ctx, page, info);
        } catch (error) {
            ctx.toast((error && error.message) || 'Soubor se nepodařilo nahrát', true);
        } finally {
            busy = false;
            uploadLabel.classList.remove('busy');
            fileInput.disabled = false;
        }
    }

    fileInput.addEventListener('change', () => {
        const file = fileInput.files && fileInput.files[0];
        fileInput.value = '';
        upload(file);
    });
    if (galleryButton) {
        galleryButton.addEventListener('click', async () => {
            const page = last.page;
            if (!page || busy) return;
            busy = true;
            galleryButton.disabled = true;
            try {
                const info = await pickGalleryAsset(ctx, 'photo');
                // centred at 100 % (handoff §8); an empty caption starts from the file name (K18)
                if (info) setPagePhoto(ctx, page, info);
            } finally {
                busy = false;
                galleryButton.disabled = false;
            }
        });
    }
    // the quick zoom keeps the picture point at the frame centre where it is (as the editor does)
    const zoomedCrop = (item) => {
        const asset = assetOf(item);
        const zoom = Number(zoomInput.value) / 100;
        return asset && asset.width > 0 && asset.height > 0 ? zoomTo(photoBox(), asset, item, zoom) : { ...normalizeCrop(item), zoom };
    };
    zoomInput.addEventListener('input', () => {
        const item = photoItem();
        if (!item) return;
        zoomValue.textContent = `${zoomInput.value} %`;
        previewCrop(zoomedCrop(item));
    });
    zoomInput.addEventListener('change', () => {
        const item = photoItem();
        if (!item) return;
        const next = zoomedCrop(item);
        if (next.zoom !== normalizeCrop(item).zoom) writeCrop(next);
    });
    removeButton.addEventListener('click', () => {
        if (photoItem() && last.page) store.removeItem('pagePhotos', last.page.key, last.page.title);
    });

    // ---- photo drag surface -------------------------------------------------------------------

    const surface = h('div', { class: 'cal-5ps', 'data-photo-surface': true, hidden: true });
    // the photo of the cover / intro / contacts page: only its empty box is a button here (K32);
    // the crop of a content photo is edited in „Upravit obsah stránky“
    const contentSurface = h('div', { class: 'cal-5ps', 'data-content-photo-surface': true, hidden: true });
    overlayRoot.append(surface, contentSurface);
    // K32: a click on an EMPTY photo box (or a file dropped on it) adds a photo — designer and client
    const shownPage = () => last.page;
    const addOnPhoto = bindPhotoAdd(surface, ctx, { page: shownPage });
    const addOnContent = bindPhotoAdd(contentSurface, ctx, { page: shownPage });

    surface.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        const item = photoItem();
        const asset = assetOf(item);
        if (!item || !asset || !(asset.width > 0) || !(asset.height > 0)) return;
        const box = photoBox();
        const p = photoPlacement(box, asset, item);
        if (!p || (p.w - p.ex < 0.01 && p.h - p.ey < 0.01)) return;
        event.preventDefault();
        closePopover();
        closePhotoEditor();
        const scale = last.scale;
        const start = { x: event.clientX, y: event.clientY };
        let crop = null;
        surface.setPointerCapture(event.pointerId);
        surface.classList.add('drag');
        const move = (e) => {
            const dx = e.clientX - start.x;
            const dy = e.clientY - start.y;
            if (!crop && Math.hypot(dx, dy) < DRAG_PX) return;
            // the picture moves with the pointer, at any angle (model/photo-crop.js `panBy`)
            crop = panBy(box, asset, item, dx / scale, dy / scale);
            previewCrop(crop);
        };
        const up = () => {
            surface.removeEventListener('pointermove', move);
            surface.removeEventListener('pointerup', up);
            surface.removeEventListener('pointercancel', up);
            surface.classList.remove('drag');
            if (crop) writeCrop({ px: crop.px, py: crop.py });
        };
        surface.addEventListener('pointermove', move);
        surface.addEventListener('pointerup', up);
        surface.addEventListener('pointercancel', up);
    });

    // ---- popovers -----------------------------------------------------------------------------

    const kindsOn = () => (design().features.waste ? sorted(content().wasteKinds, 'pos').filter(([, kind]) => kind.on) : []);
    const eventsOn = () => design().features.events === true;
    const refocus = (selector) => () => overlayRoot.querySelector(selector);

    function counter(input, max) {
        const out = h('span', { class: 'cap cal-5cnt', 'data-counter': true, 'aria-live': 'polite' });
        const sync = () => {
            out.textContent = `${input.value.length} / ${max} znaků`;
        };
        input.addEventListener('input', sync);
        sync();
        return out;
    }

    function wasteContent(date) {
        const kinds = kindsOn();
        const select = h('select', { 'aria-label': 'Druh odpadu', 'data-field': 'kind' }, ...kinds.map(([id, kind]) => h('option', { value: id }, kind.name)));
        return {
            kind: 'waste',
            title: `Odpad — ${dayTitle(date)}`,
            body: h('span', { class: 'inp sel' }, select, icon('chev-down', 's14')),
            confirmLabel: 'Přidat',
            onConfirm: () => {
                const entry = kinds.find(([id]) => id === select.value);
                if (!entry) return false;
                const exists = Object.values(content().wasteExtras).some((extra) => extra.kind === entry[0] && extra.date === date);
                // an extra collection on this date only — the kind's regular rule is untouched
                if (!exists) store.putItem('wasteExtras', newId(), { kind: entry[0], date }, dayLabel(date));
                ctx.toast(`Svoz přidán — ${entry[1].name}, ${dayLabel(date)}`);
                return true;
            },
        };
    }

    function eventContent(date) {
        const clubs = sorted(content().clubs, 'pos');
        const name = h('input', { type: 'text', maxlength: String(EVENT_MAX), placeholder: 'Název akce', 'aria-label': 'Název akce', 'data-field': 'name', autocomplete: 'off' });
        const club = clubs.length
            ? h('select', { 'aria-label': 'Pořadatel', 'data-field': 'club' }, h('option', { value: '' }, 'Bez pořadatele'), ...clubs.map(([id, item]) => h('option', { value: id }, item.name || item.code)))
            : null;
        return {
            kind: 'event',
            title: `Akce — ${dayTitle(date)}`,
            body: h('div', { class: 'cal-pop-form' }, h('span', { class: 'inp' }, name), counter(name, EVENT_MAX), club ? h('span', { class: 'inp sel' }, club, icon('chev-down', 's14')) : null),
            confirmLabel: 'Přidat',
            onConfirm: () => {
                const text = name.value.trim();
                if (!text) {
                    name.focus();
                    return false;
                }
                store.putItem('events', newId(), { date, name: text.slice(0, EVENT_MAX), club: club && club.value ? club.value : null, icon: null }, dayLabel(date));
                ctx.toast(`Akce přidána — ${dayLabel(date)}`);
                return true;
            },
        };
    }

    function commentContent(date) {
        const thread = sorted(content().comments, 'date')
            .filter(([, item]) => item.date === date)
            .sort((a, b) => String(a[1].at || '').localeCompare(String(b[1].at || '')));
        const text = h('textarea', { rows: '3', maxlength: String(COMMENT_MAX), placeholder: 'Napište komentář…', 'aria-label': 'Komentář', 'data-field': 'text' });
        return {
            kind: 'comment',
            title: `Komentář — ${dayTitle(date)}`,
            body: h(
                'div',
                { class: 'cal-pop-form' },
                thread.length
                    ? h(
                          'div',
                          { class: 'cal-5cms', 'data-comment-thread': true },
                          ...thread.map(([, item]) => h('div', { class: 'cal-5cm' }, h('b', null, item.author === 'client' ? 'Klient' : 'Grafik'), h('span', null, item.text), h('span', { class: 'cap' }, relativeTime(item.at)))),
                      )
                    : null,
                h('span', { class: 'inp area' }, text),
            ),
            confirmLabel: 'Odeslat',
            onConfirm: () => {
                const value = text.value.trim();
                if (!value) {
                    text.focus();
                    return false;
                }
                // author and time are the server's business; these are what the page shows until the save
                store.putItem('comments', newId(), { date, text: value.slice(0, COMMENT_MAX), author: env.mode === 'designer' ? 'designer' : 'client', at: new Date().toISOString() }, dayLabel(date));
                return true;
            },
        };
    }

    function plusContent(date, pop) {
        const options = [];
        if (kindsOn().length) options.push(['waste', 'trash', 'Odpad', 'svoz v tento den', wasteContent]);
        if (eventsOn()) options.push(['event', 'calendar', 'Akce', 'událost v kalendáři', eventContent]);
        options.push(['comment', 'edit', 'Komentář', 'poznámka pro grafika', commentContent]);

        const kinds = content().wasteKinds;
        const added = [];
        if (design().features.waste) {
            for (const [id, extra] of Object.entries(content().wasteExtras)) {
                if (extra.date === date) added.push({ collection: 'wasteExtras', id, name: (kinds[extra.kind] && kinds[extra.kind].name) || 'Odpad', iconName: 'trash' });
            }
        }
        if (eventsOn()) {
            for (const [id, event] of sorted(content().events, 'date')) {
                if (event.date === date && (event.name || '').trim() !== '') added.push({ collection: 'events', id, name: event.name.trim(), iconName: 'calendar' });
            }
        }
        const body = h(
            'div',
            { class: 'cal-pop-form' },
            h(
                'div',
                { class: 'cal-5ch', style: { gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` } },
                ...options.map(([key, iconName, label, sub, build]) => h('button', { type: 'button', 'data-plus-option': key, onClick: () => pop().setContent(build(date)) }, icon(iconName, 's20'), h('b', null, label), h('span', { class: 'cap' }, sub))),
            ),
            added.length
                ? h(
                      'div',
                      { class: 'cal-5day' },
                      h('h4', null, 'V tento den'),
                      h(
                          'ul',
                          null,
                          ...added.map((item) =>
                              h(
                                  'li',
                                  null,
                                  icon(item.iconName, 's14'),
                                  h('span', null, item.name),
                                  h(
                                      'button',
                                      {
                                          type: 'button',
                                          class: 'btn icon xs btn-ghost',
                                          'data-day-remove': `${item.collection}/${item.id}`,
                                          'aria-label': `Odebrat ${item.name}`,
                                          title: `Odebrat ${item.name}`,
                                          onClick: () => {
                                              store.removeItem(item.collection, item.id, dayLabel(date));
                                              pop().setContent(plusContent(date, pop));
                                          },
                                      },
                                      icon('x', 's14'),
                                  ),
                              ),
                          ),
                      ),
                  )
                : null,
        );
        return { kind: 'plus', title: `Přidat — ${dayTitle(date)}`, body };
    }

    function openPlus(date, anchor) {
        let pop = null;
        pop = openPopover({ ...plusContent(date, () => pop), anchor, returnFocus: refocus(`[data-day-plus="${date}"], [data-day-row="${date}"]`) });
    }

    /** The day's plus menu, anchored at its button (or row in compact mode). */
    function openDay(date) {
        const anchor = overlayRoot.querySelector(`[data-day-plus="${date}"], [data-day-row="${date}"], [data-day-warning="${date}"]`);
        if (anchor) openPlus(date, anchor);
    }

    /** Shows where the crop is changed: the drag surface pulses, the zoom slider takes focus. */
    let cropPulse = 0;
    function focusCrop() {
        if (surface.hidden) return;
        // „Posunout výřez“ (K14): the photo editor, when the photo has a known pixel size
        if (!editButton.hidden) {
            openEditor();
            return;
        }
        surface.classList.remove('pulse');
        // restart the animation
        void surface.offsetWidth;
        surface.classList.add('pulse');
        hint.classList.add('hl');
        clearTimeout(cropPulse);
        cropPulse = setTimeout(() => {
            surface.classList.remove('pulse');
            hint.classList.remove('hl');
        }, 2400);
        if (!zoomWrap.hidden) zoomInput.focus({ preventScroll: true });
        surface.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }

    /** The caption editor of the shown page, at its pencil (warning „Popisek se do rámečku nevejde“, K33). */
    function editCaption() {
        const pen = overlayRoot.querySelector('[data-caption-edit]');
        openCaption(pen && !pen.closest('[hidden]') ? pen : surface);
    }

    const warningHandlers = () => ({
        'photo-crop': () => focusCrop(),
        day: (action, warning) => openDay(warning.target.date),
        caption: () => editCaption(),
        ...(opts.warningHandlers ? opts.warningHandlers() : {}),
    });

    /** A warning badge: a button with the alert icon that explains itself (`bindWarningBadge`). */
    function warningBadge(attrs, getList) {
        const el = h('button', { type: 'button', class: 'cal-5b wr', ...attrs }, icon('alert', 's14'));
        bindWarningBadge(el, ctx, getList, warningHandlers);
        return el;
    }

    function openComments(date, anchor) {
        openPopover({ ...commentContent(date), anchor, returnFocus: refocus(`[data-day-comments="${date}"], [data-day-plus="${date}"], [data-day-row="${date}"]`) });
    }

    function openCaption(anchor) {
        const page = last.page;
        if (!page) return;
        const stored = content().pageCaptions[page.key];
        // no caption yet: offer the photo's cleaned file name (K18) — written only on „Uložit“
        const photo = photoItem();
        const suggested = !stored && photo && assetOf(photo) ? captionFromFileName(assetOf(photo).name, CAPTION_MAX) : null;
        // K33: up to 500 characters, Enter = a new line, Ctrl / ⌘ + Enter = Uložit (popover.js)
        const input = h('textarea', { rows: '4', maxlength: String(CAPTION_MAX), 'aria-label': 'Popisek fotky', 'data-field': 'caption', autocomplete: 'off' });
        input.value = stored ? stored.text : suggested || '';
        openPopover({
            kind: 'caption',
            title: 'Popisek fotky',
            body: h('div', { class: 'cal-pop-form' }, h('span', { class: 'inp area' }, input), h('div', { class: 'cal-5cr' }, counter(input, CAPTION_MAX), h('span', { class: 'cap' }, `${CONFIRM_KEYS} uloží`))),
            confirmLabel: 'Uložit',
            anchor,
            returnFocus: refocus('[data-caption-edit]'),
            onConfirm: () => {
                const text = cleanCaption(input.value);
                if (text) store.putItem('pageCaptions', page.key, { text }, page.title);
                else if (content().pageCaptions[page.key]) store.removeItem('pageCaptions', page.key, page.title);
                return true;
            },
        });
    }

    // ---- page buttons -------------------------------------------------------------------------

    /** Reuses the node of `key` (so a focused button survives an update) or creates it. */
    function node(key, seen, create) {
        let el = nodes.get(key);
        if (!el) {
            el = create();
            nodes.set(key, el);
            overlayRoot.append(el);
        }
        seen.add(key);
        return el;
    }

    function put(el, x, y) {
        el.style.left = `${Math.round(x * 10) / 10}px`;
        el.style.top = `${Math.round(y * 10) / 10}px`;
    }

    function update(geometry, scale, page, view) {
        if (pageKey !== (page ? page.key : null)) {
            pageKey = page ? page.key : null;
            closePopover();
            closePhotoEditor();
        }
        last = { geometry, scale, page, view };
        const seen = new Set();
        const d = design();
        const week = Boolean(geometry && page && page.kind === 'week' && d.layout && view);
        const X = (mm) => (mm - view.box.x) * scale;
        const Y = (mm) => (mm - view.box.y) * scale;

        // photo controls + drag surface
        const photoOn = week && isElementVisible(d, 'photo');
        const item = photoOn ? photoItem() : null;
        const asset = assetOf(item);
        controls.hidden = !photoOn;
        uploadText.textContent = item ? 'Vyměnit fotku' : 'Nahrát fotku';
        zoomWrap.hidden = !item;
        editButton.hidden = !(asset && asset.width > 0 && asset.height > 0);
        if (editDraft && item) previewCrop(editDraft);
        hint.hidden = !item;
        removeButton.hidden = !item;
        if (item && document.activeElement !== zoomInput) {
            zoomInput.value = String(Math.round(item.zoom * 100));
            zoomValue.textContent = `${zoomInput.value} %`;
        }
        surface.hidden = !photoOn;
        if (photoOn) {
            const box = d.layout.boxes.photo;
            const x0 = Math.max(box.x, view.area.x0);
            const y0 = Math.max(box.y, view.area.y0);
            const x1 = Math.min(box.x + box.w, view.area.x1);
            const y1 = Math.min(box.y + box.h, view.area.y1);
            put(surface, X(x0), Y(y0));
            surface.style.width = `${Math.max(0, (x1 - x0) * scale)}px`;
            surface.style.height = `${Math.max(0, (y1 - y0) * scale)}px`;
            surface.classList.toggle('can', Boolean(asset && asset.width > 0 && asset.height > 0));
        }
        addOnPhoto.sync();
        const emptyContent = page && page.kind !== 'week' && view ? emptyPhoto(ctx, page) : null;
        contentSurface.hidden = !emptyContent;
        if (emptyContent) {
            const box = emptyContent.box;
            const x0 = Math.max(box.x, view.area.x0);
            const y0 = Math.max(box.y, view.area.y0);
            put(contentSurface, X(x0), Y(y0));
            contentSurface.style.width = `${Math.max(0, (Math.min(box.x + box.w, view.area.x1) - x0) * scale)}px`;
            contentSurface.style.height = `${Math.max(0, (Math.min(box.y + box.h, view.area.y1) - y0) * scale)}px`;
        }
        addOnContent.sync();

        if (week) {
            const warningsByDate = dayWarnings(ctx, page.index);
            const comments = store.dayContext().commentsByDate;
            const W = d.page.width;
            const compact = view.compact === true;
            overlayRoot.classList.toggle('compact', compact);
            let size = 22;
            // compact: only marks are left, and they must fit their row
            for (const frame of geometry.frames) size = Math.min(size, compact ? Math.max(8, Math.min(14, Math.floor(frame.rowHeight * scale) - 2)) : Math.max(16, Math.floor(frame.rowHeight * scale) - 2));
            overlayRoot.style.setProperty('--cal-5b', `${size}px`);
            const step = size + (compact ? 2 : 4);

            // warning mark of the photo
            const ofPhoto = photoWarnings(ctx, page.index);
            if (photoOn && ofPhoto.length) {
                const box = d.layout.boxes.photo;
                const mark = node('warn:photo', seen, () => warningBadge({ 'data-photo-warning': true }, () => (last.page ? photoWarnings(ctx, last.page.index) : [])));
                mark.setAttribute('aria-label', badgeLabel(ofPhoto));
                put(mark, X(Math.max(box.x, view.area.x0)) + 8, Y(Math.max(box.y, view.area.y0)) + 8);
            }

            // caption pencil at the top right corner of the caption box
            if (isElementVisible(d, 'cap')) {
                const box = d.layout.boxes.cap;
                const pencil = node('cap', seen, () =>
                    h('button', { type: 'button', class: 'cal-5b pen', 'data-caption-edit': true, 'aria-label': 'Upravit popisek', title: 'Upravit popisek', onClick: (event) => openCaption(event.currentTarget) }, icon('edit', 's14')),
                );
                const x = Math.min(Math.max(X(box.x + box.w) - size / 2, X(view.area.x0) + 2), X(view.area.x1) - size - 2);
                const y = Math.min(Math.max(Y(box.y) - size / 2, Y(view.area.y0) + 2), Y(view.area.y1) - size - 2);
                put(pencil, x, y);
            }

            for (const frame of geometry.frames) {
                const left = frame.box.x + frame.box.w / 2 < W / 2;
                const dir = left ? -1 : 1;
                const edge = left ? X(Math.max(frame.box.x, view.area.x0)) - GAP - size : X(Math.min(frame.box.x + frame.box.w, view.area.x1)) + GAP;
                for (const row of frame.rows) {
                    const y = Y(row.y + row.h / 2) - size / 2;
                    const date = row.date;
                    let slot = 0;
                    if (compact) {
                        // the row is the button: the whole day, as wide as its frame
                        const x0 = Math.max(frame.box.x, view.area.x0);
                        const x1 = Math.min(frame.box.x + frame.box.w, view.area.x1);
                        const hit = node(`row:${date}`, seen, () =>
                            h('button', { type: 'button', class: 'cal-5row', 'data-day-row': date, 'aria-label': `Přidat do dne ${dayLabel(date)}`, title: 'Přidat odpad, akci nebo komentář', onClick: (event) => openPlus(date, event.currentTarget) }),
                        );
                        put(hit, X(x0), Y(row.y));
                        hit.style.width = `${Math.max(0, Math.round((x1 - x0) * scale * 10) / 10)}px`;
                        hit.style.height = `${Math.max(0, Math.round(row.h * scale * 10) / 10)}px`;
                    } else {
                        const plus = node(`plus:${date}`, seen, () =>
                            h('button', { type: 'button', class: 'cal-5b pl', 'data-day-plus': date, 'aria-label': 'Přidat do dne', title: 'Přidat odpad, akci nebo komentář', onClick: (event) => openPlus(date, event.currentTarget) }, icon('plus', 's14')),
                        );
                        put(plus, edge, y);
                        slot = 1;
                    }
                    const rowWarnings = warningsByDate.get(date);
                    if (rowWarnings) {
                        const mark = node(`warn:${date}`, seen, () => warningBadge({ 'data-day-warning': date }, () => (last.page ? dayWarnings(ctx, last.page.index).get(date) || [] : [])));
                        mark.setAttribute('aria-label', badgeLabel(rowWarnings));
                        put(mark, edge + dir * step * slot, y);
                        slot += 1;
                    }
                    const count = (comments.get(date) || []).length;
                    if (count) {
                        const bubble = node(`com:${date}`, seen, () => h('button', { type: 'button', class: 'cal-5b cm', 'data-day-comments': date, onClick: (event) => openComments(date, event.currentTarget) }));
                        bubble.textContent = String(count);
                        bubble.setAttribute('aria-label', `Komentář — ${dayLabel(date)} (${count})`);
                        put(bubble, edge + dir * step * slot, y);
                    }
                }
            }
        } else {
            overlayRoot.classList.remove('compact');
        }

        for (const [key, el] of [...nodes]) {
            if (seen.has(key)) continue;
            el.remove();
            nodes.delete(key);
        }
    }

    return {
        update,
        focusCrop,
        openDay,
        editCaption,
        outerSides: (geometry) => outerSides(geometry, design().page.width),
        isCompact: (geometry, scale) => Boolean(geometry) && geometry.frames.some((frame) => frame.rowHeight * scale < COMPACT_ROW),
        destroy() {
            clearTimeout(cropPulse);
            closePopover();
            closePhotoEditor();
            addOnPhoto.destroy();
            addOnContent.destroy();
            controls.remove();
            surface.remove();
            contentSurface.remove();
            for (const el of nodes.values()) el.remove();
            nodes.clear();
        },
    };
}
