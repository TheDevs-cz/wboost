// Editor stage (architecture §D.6, handoff §5): the stage bar (Propojit prvky · sample-page note ·
// zoom), the sample page with its bleed, the selection overlay, the pointer pipeline and the hint
// line. Owner P4.
//
// `mountStage(root, ctx, opts: { embedded: boolean }): { destroy() }`
//
//   .cal-stage
//     .cal-stage-bar          [data-cal-action="link"] · page switcher `select[data-stage-page]` (K20 P2,
//                             value '' = the sample page) · note · [data-cal-action="zoom-out|zoom-fit|zoom-in"]
//     .cal-cvw                scroll container (the zoomed page may be larger than the stage)
//       .cal-cv               (W + 2B)·s × (H + 2B)·s px, s = fitScale × zoom — ALL pointer input lands here
//         .cal-page-svg       renderPage(sample, { bleed: true, placeholders: 'all' })
//         svg.cal-chrome      hatched bleed ring + dashed trim line (pointer-events: none)
//         .cal-ovl            selection chrome of overlay.js — origin at the TRIM corner, mm × s px
//         .cal-ovl.cal-ovl-parts   the same origin, handed to mountPartsOverlay (P5b)
//     .cal-hint               hint line; [data-cal-action="offset-reset"] when the selected part was moved
//     [data-cal-action="panel-toggle"]   collapses the properties column (step 3 only)
//
// Contracts other modules rely on:
//   - interaction never depends on SVG hit testing: the pointer is converted to mm and goes through
//     the pure `hitTest` / `partAt`; the page SVG has `pointer-events: none`
//   - a drag is `store.beginChange()` → `updateLive()` per move → `commitChange()` (one undo step);
//     boxes come from `dragTo(session, …)`, always computed from the boxes at pointer down
//   - renders are coalesced into a microtask, so the DOM is current as soon as the code that changed
//     the store returns; the page SVG is re-rendered only when the document or the sample changed
//   - `partsOverlay.update(geometry, scale, selection)` runs after every render (§D.2); a
//     `pointerdown` that a part bar stopped never reaches the pipeline
//   - the stage probe (`scale()`, `toClient()`, `page()`) is registered while mounted
//   - a LOCKED element (K29, `isLocked`) does not exist for the pointer: `hitTest` falls through it,
//     a press inside it while it is selected (from Vrstvy) does not move it, it has no handles, a
//     locked Kalendárium lends no band and no part to a press, gets no part bars and never follows
//     „Propojit prvky“ (`linkKeysFor`); it is still a snap target
//   - the page shown is `ui.stagePage` (editor/stage-page.js; null = the sample page). On the cover,
//     back and special pages the built-in content is a picture: only own layers on that page (and
//     Pozadí) are hit and selected, a selected built-in is dropped. A selected own layer that is
//     not on the page shown moves the stage to the first page it is on (`showLayerOnStage`).

import { K, bleedOf, roundMm } from '../../model/defaults.js';
import { boxKeysOf, frameOfBox, isElementVisible, isLocked, linkKeysFor, visibleBoxKeys } from '../../model/elements.js';
import { isBuiltInEditable, stagePageChoices, stagePageOf } from '../../editor/stage-page.js';
import { isLayerKey } from '../../model/layers.js';
import { renderPage } from '../../render/page.js';
import { beginDrag, dragTo } from '../../editor/drag.js';
import { bandAt, containsPoint, hitTest, partAt } from '../../editor/geometry.js';
import { dragPartOffset } from '../../editor/parts.js';
import { fitScale, zoomIn, zoomOut } from '../../editor/zoom.js';
import { h, icon, selectField } from '../dom.js';
import { mountOverlay, selectedBoxKey } from './overlay.js';
import { mountPartsOverlay } from './parts-overlay.js';
import { showLayerOnStage } from './stage-page.js';

const LINK_TIP = 'Zapnuto: změna velikosti prvku posune i prvky, které s ním sousedí (fotka, kalendárium, hlavička). Vypnuto: každý prvek zvlášť.';
const HINT_ELEMENT = 'Klikněte na prvek, táhněte ho a měňte velikost za úchyty · změna platí pro všechny strany · Shift = jen vodorovně / svisle · Alt = bez přichytávání';
const HINT_BLOCK = 'Klikněte znovu na část kalendária — číslo, den, jmeniny, svátek… — a nastavte její styl';
const HINT_PART = 'Táhněte pro posun ve všech řádcích · Shift = jen vodorovně / svisle · Alt = bez přichytávání · Esc = zpět na celé kalendárium';
const HINT_BAND = 'Táhněte za vnitřní okraj (šířka, šipky ← →) · vnější a spodní okraj pustíte do spadávky · Esc = zpět na celé kalendárium';
const STACKED = '(max-width: 960px)';
// parts whose offset falls back to the offset of Ikony until they get their own (§E.6.8)
const FOLLOWS_ICON = ['waste', 'moon'];
// the parts drawn in the icon zone: with Ikony selected a press on any of them moves the zone (K26)
const ICON_PARTS = ['icon', 'waste', 'moon'];
// the parts a click on the band reaches through to the band (K5c)
const NUMBER_PARTS = ['num', 'numSat', 'numSun', 'numHol'];
const UI_KEYS = ['selection', 'zoom', 'guides', 'panelCollapsed', 'stagePage'];
const HINT_LAYERS_ONLY = 'Na této straně upravujete jen vlastní vrstvy — obsah strany se nastavuje v kroku 4';

/**
 * Shift held during a move (K30): the axis that moves — the one of the larger movement so far — or
 * null without Shift. The other axis stays where it was at pointer down and gets no snap targets.
 */
export const shiftAxis = (dx, dy, shift) => (shift ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : null);

const sameSelection = (a, b) => (!a && !b) || Boolean(a && b && a.el === b.el && (a.frame || 0) === (b.frame || 0) && (a.part || null) === (b.part || null));

/** Hatched bleed ring and dashed trim line, in the viewBox of the page (mm). */
function chromeMarkup(page, B, id) {
    const { width: W, height: H } = page;
    if (!(B > 0)) return '';
    const ring = `M${-B} ${-B}h${W + 2 * B}v${H + 2 * B}h${-(W + 2 * B)}zM0 0v${H}h${W}v${-H}z`;
    return (
        `<svg xmlns="http://www.w3.org/2000/svg" class="cal-chrome" viewBox="${-B} ${-B} ${W + 2 * B} ${H + 2 * B}" aria-hidden="true">` +
        `<defs><pattern id="${id}" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="0.55" height="1.6" fill="#E0708A"/></pattern></defs>` +
        `<path d="${ring}" fill="url(#${id})" fill-rule="evenodd" opacity=".35" data-chrome="bleed"/>` +
        `<rect x="0" y="0" width="${W}" height="${H}" fill="none" stroke="#D9486A" stroke-width="1" stroke-dasharray="5 4" vector-effect="non-scaling-stroke" data-chrome="trim"/>` +
        '</svg>'
    );
}

/**
 * The icon zone under a point (K26): `{ frame }` when it lies on an icon (bins and the moon included,
 * wherever their own offset put them) or in an icon cell — in row mode (compact rows) anywhere in
 * the zone of a row — else null.
 */
function iconZoneAt(pt, geometry) {
    if (!geometry) return null;
    const hit = partAt(pt, geometry);
    if (hit && ICON_PARTS.includes(hit.part)) return { frame: hit.frame };
    for (const frame of geometry.frames) {
        const zone = frame.iconZone;
        if (!zone) continue;
        for (const row of frame.rows) {
            const inCell = row.iconCells.length ? row.iconCells.some((cell) => containsPoint(cell, pt)) : containsPoint({ x: zone.x, y: row.y, w: zone.w, h: row.h }, pt);
            if (inCell) return { frame: frame.index };
        }
    }
    return null;
}

let instances = 0;

export function mountStage(root, ctx, opts = {}) {
    const { store } = ctx;
    const embedded = opts.embedded === true;
    const id = `calstage${++instances}`;
    const stacked = window.matchMedia(STACKED);

    // ---- DOM ------------------------------------------------------------------------------

    const linkButton = h('button', { type: 'button', class: 'cal-link', 'data-cal-action': 'link', title: LINK_TIP, onClick: toggleLink }, icon('link', 's16'), h('span', { class: 'cal-link-t' }, 'Propojit prvky'));
    const zoomOutButton = h('button', { type: 'button', class: 'btn icon xs btn-ghost', 'aria-label': 'Oddálit', title: 'Oddálit', 'data-cal-action': 'zoom-out', onClick: () => setZoom(zoomOut(store.getState().ui.zoom)) }, icon('minus', 's16'));
    const zoomFitButton = h('button', { type: 'button', class: 'cal-zmv', title: 'Přizpůsobit oknu', 'data-cal-action': 'zoom-fit', onClick: () => setZoom(1) });
    const zoomInButton = h('button', { type: 'button', class: 'btn icon xs btn-ghost', 'aria-label': 'Přiblížit', title: 'Přiblížit', 'data-cal-action': 'zoom-in', onClick: () => setZoom(zoomIn(store.getState().ui.zoom)) }, icon('plus', 's16'));
    const pagePicker = selectField({ options: [{ value: '', label: 'Vzorová strana' }], value: '', label: 'Strana na plátně', attrs: { 'data-stage-page': '' }, onChange: choosePage });
    pagePicker.classList.add('cal-stage-pg');
    const note = h('span', { class: 'cap cal-stage-note' });
    let pickerKey = '';
    let noteKey = '';
    const bar = h(
        'div',
        { class: 'cal-stage-bar' },
        linkButton,
        h('span', { class: 'cal-pgsep', 'aria-hidden': 'true' }),
        pagePicker,
        note,
        h('span', { class: 'cal-pgsep', 'aria-hidden': 'true' }),
        h('div', { class: 'cal-zm', role: 'group', 'aria-label': 'Zoom' }, zoomOutButton, zoomFitButton, zoomInButton),
    );

    const pageHost = h('div', { class: 'cal-page-svg' });
    const chromeHost = h('div', { class: 'cal-chrome-host' });
    const overlayRoot = h('div', { class: 'cal-ovl' });
    const partsRoot = h('div', { class: 'cal-ovl cal-ovl-parts' });
    const canvas = h('div', { class: 'cal-cv' }, pageHost, chromeHost, overlayRoot, partsRoot);
    const viewport = h('div', { class: 'cal-cvw' }, canvas);
    const hint = h('p', { class: 'cal-hint cap', 'aria-live': 'polite' });
    const panelToggle = embedded ? null : h('button', { type: 'button', class: 'cal-rc', 'data-cal-action': 'panel-toggle', onClick: () => store.setUi({ panelCollapsed: !store.getState().ui.panelCollapsed }) });
    const stage = h('div', { class: `cal-stage${embedded ? ' embedded' : ''}` }, bar, viewport, hint, panelToggle);
    root.replaceChildren(stage);

    const overlay = mountOverlay(overlayRoot, ctx);
    const partsOverlay = mountPartsOverlay(partsRoot, ctx);

    // ---- rendering ------------------------------------------------------------------------

    let scale = 0;
    let sample = null;
    let renderedDoc = null;
    let renderedSample = null;
    let chromeKey = '';
    let hintKey = '';
    // a drag / slide in progress (`layout {live: true}`): the hint keeps its text until it ends — a
    // reset button appearing mid-drag would change the hint's height and slide the centred page
    // under the pointer
    let live = false;
    let pending = false;
    let destroyed = false;

    function render() {
        pending = false;
        if (destroyed) return;
        const state = store.getState();
        const { design } = state.doc;
        if (!design.layout) return;
        const B = bleedOf(design.print);
        const { width: W, height: H } = design.page;

        // 100 % = the page fits the stage; when the columns are stacked the page is fitted by width only
        const next = fitScale(stage.clientWidth, stacked.matches ? Infinity : stage.clientHeight, design.page, B) * state.ui.zoom;
        if (next !== scale) {
            const fx = viewport.scrollWidth > viewport.clientWidth ? (viewport.scrollLeft + viewport.clientWidth / 2) / viewport.scrollWidth : 0.5;
            const fy = viewport.scrollHeight > viewport.clientHeight ? (viewport.scrollTop + viewport.clientHeight / 2) / viewport.scrollHeight : 0.5;
            scale = next;
            canvas.style.width = `${(W + 2 * B) * scale}px`;
            canvas.style.height = `${(H + 2 * B) * scale}px`;
            for (const layer of [overlayRoot, partsRoot]) {
                layer.style.left = `${B * scale}px`;
                layer.style.top = `${B * scale}px`;
            }
            // keep the centre of the view where it was
            viewport.scrollLeft = fx * viewport.scrollWidth - viewport.clientWidth / 2;
            viewport.scrollTop = fy * viewport.scrollHeight - viewport.clientHeight / 2;
        }

        sample = stagePageOf(state.doc, store.pages(), state.ui);
        // the stage follows a selected own layer; a built-in cannot be edited on this page
        const selection = state.ui.selection;
        if (selection && sample && !isElementVisible(design, selection.el, sample)) {
            if (isLayerKey(selection.el)) {
                if (isElementVisible(design, selection.el)) showLayerOnStage(ctx, selection.el);
            } else if (!isBuiltInEditable(sample)) select(null);
            if (store.getState().ui !== state.ui) return;
        }
        if (state.doc !== renderedDoc || sample !== renderedSample) {
            renderedDoc = state.doc;
            renderedSample = sample;
            pageHost.innerHTML = sample ? renderPage(state.doc, sample, { ...store.layoutOpts(), idPrefix: id, bleed: true, placeholders: 'all' }) : '';
        }
        const nextChrome = `${W}|${H}|${B}`;
        if (nextChrome !== chromeKey) {
            chromeKey = nextChrome;
            chromeHost.innerHTML = chromeMarkup(design.page, B, `${id}-hatch`);
        }

        const geometry = sample ? store.geometry(sample) : null;
        overlay.update(geometry, scale, sample);
        // a locked Kalendárium (K29) keeps its parts still on the stage: no bars, no event boxes
        partsOverlay.update(geometry, scale, isLocked(design, 'cal') ? null : state.ui.selection);
        syncBar(state);
        syncHint(state);
    }

    /** Coalesces the events of one action into one render that runs before anything else. */
    function schedule() {
        if (pending || destroyed) return;
        pending = true;
        queueMicrotask(render);
    }

    function syncBar(state) {
        const pages = store.pages();
        const choices = stagePageChoices(state.doc, pages, state.ui);
        const nextPicker = choices.map((c) => `${c.key}=${c.label}`).join('|') + `#${state.ui.stagePage || ''}`;
        if (nextPicker !== pickerKey) {
            pickerKey = nextPicker;
            pagePicker.setOptions(
                choices.map((c) => ({ value: c.key || '', label: c.label })),
                state.ui.stagePage && choices.some((c) => c.key === state.ui.stagePage) ? state.ui.stagePage : '',
            );
        }
        const editable = isBuiltInEditable(sample);
        const nextNote = editable ? (state.ui.stagePage ? 'week' : 'sample') : 'layers';
        if (nextNote !== noteKey) {
            noteKey = nextNote;
            note.replaceChildren(editable ? 'styl platí pro všechny týdny' : 'jen vlastní vrstvy');
            stage.classList.toggle('layers-only', !editable);
        }
        const linked = state.doc.design.linkElements !== false;
        linkButton.classList.toggle('on', linked);
        linkButton.setAttribute('aria-pressed', String(linked));
        const zoom = state.ui.zoom;
        const label = `${Math.round(zoom * 100)} %`;
        if (zoomFitButton.textContent !== label) zoomFitButton.textContent = label;
        zoomOutButton.disabled = zoom <= K.ZOOM_STEPS[0] + 1e-9;
        zoomInButton.disabled = zoom >= K.ZOOM_STEPS[K.ZOOM_STEPS.length - 1] - 1e-9;
        stage.classList.toggle('panel-off', !embedded && state.ui.panelCollapsed);
        if (panelToggle) {
            const off = state.ui.panelCollapsed;
            const text = off ? 'Zobrazit pravý panel' : 'Skrýt pravý panel';
            if (panelToggle.getAttribute('aria-label') !== text) {
                panelToggle.setAttribute('aria-label', text);
                panelToggle.title = off ? 'Zobrazit panel' : 'Skrýt panel';
                panelToggle.setAttribute('aria-expanded', String(!off));
                panelToggle.replaceChildren(icon(off ? 'chev-left' : 'chev-right', 's16'));
            }
        }
    }

    function syncHint(state) {
        if (live) return;
        const selection = state.ui.selection;
        const part = selection && selection.el === 'cal' ? selection.part || null : null;
        const moved = Boolean(part && state.doc.design.layout.styles.offsets[part]);
        const layersOnly = !isBuiltInEditable(sample);
        const band = part === 'numBg';
        const key = layersOnly ? 'layers' : selection && selection.el === 'cal' ? (band ? 'band' : part ? `part:${moved}` : 'block') : 'element';
        if (key === hintKey) return;
        hintKey = key;
        if (band && !layersOnly) {
            hint.replaceChildren(HINT_BAND);
            return;
        }
        if (!part || layersOnly) {
            hint.replaceChildren(key === 'layers' ? HINT_LAYERS_ONLY : key === 'block' ? HINT_BLOCK : HINT_ELEMENT);
            return;
        }
        hint.replaceChildren(HINT_PART);
        if (moved) hint.append(' · ', h('button', { type: 'button', class: 'btn xs btn-ghost', 'data-cal-action': 'offset-reset', onClick: resetOffset }, 'Vrátit na původní místo'));
    }

    // ---- actions --------------------------------------------------------------------------

    /** The page switcher: a selection that the chosen page does not draw is dropped (else the stage would follow it back). */
    function choosePage(value) {
        const state = store.getState();
        const key = value || null;
        const next = stagePageOf(state.doc, store.pages(), { ...state.ui, stagePage: key });
        const selection = state.ui.selection;
        const keep = Boolean(selection && next && isElementVisible(state.doc.design, selection.el, next));
        store.setUi(keep ? { stagePage: key } : { stagePage: key, selection: null });
    }

    function toggleLink() {
        const on = store.getState().doc.design.linkElements === false;
        store.setDesign({ linkElements: on });
        ctx.toast(on ? 'Prvky propojené — sousedé se přizpůsobí' : 'Prvky odpojené — každý zvlášť');
    }

    function setZoom(zoom) {
        store.setUi({ zoom });
    }

    function resetOffset() {
        const selection = store.getState().ui.selection;
        const part = selection && selection.part;
        if (!part) return;
        store.change((layout) => {
            if (!layout.styles.offsets[part]) return layout;
            const offsets = { ...layout.styles.offsets };
            delete offsets[part];
            return { ...layout, styles: { ...layout.styles, offsets } };
        });
    }

    // ---- pointer pipeline (§D.6) ------------------------------------------------------------

    let gesture = null;

    /** Pointer position in mm from the trim corner. */
    function pointOf(event) {
        const rect = overlayRoot.getBoundingClientRect();
        return { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale };
    }

    function toClient(xMm, yMm) {
        if (pending) render();
        const rect = overlayRoot.getBoundingClientRect();
        return { x: rect.left + xMm * scale, y: rect.top + yMm * scale };
    }

    const boxKeyOfTarget = (design, target) => boxKeysOf(target.el, design)[target.frame || 0] || boxKeysOf(target.el, design)[0];
    // the selection carries the frame of an element with one frame per week column (Kalendárium,
    // and on a 14-day page Měsíc and Číslo týdne)
    const selectionOfTarget = (target) => (target.el === 'cal' || target.frame !== undefined ? { el: target.el, frame: target.frame || 0 } : { el: target.el });

    function select(next) {
        if (!sameSelection(next, store.getState().ui.selection)) store.setUi({ selection: next });
    }

    function onPointerDown(event) {
        if (event.button !== 0 || gesture || !scale) return;
        const state = store.getState();
        const { design } = state.doc;
        if (!design.layout) return;
        const selection = state.ui.selection;
        const pt = pointOf(event);
        const base = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, pt, started: false, session: null };

        const handle = event.target.closest ? event.target.closest('[data-handle]') : null;
        if (handle && canvas.contains(handle)) {
            const key = selectedBoxKey(design, selection, sample);
            if (!key || isLocked(design, key)) return;
            gesture = { ...base, kind: 'resize', key, handle: handle.dataset.handle };
            capture(event);
            return;
        }

        const target = hitTest(pt, design, selection, sample);
        if (!target) {
            select(null);
            return;
        }
        const selectedKey = selectedBoxKey(design, selection, sample);
        // a locked selection (chosen in Vrstvy, K29) is not moved by a press inside it
        const inside = Boolean(selectedKey && !isLocked(design, selectedKey) && containsPoint(design.layout.boxes[selectedKey], pt));
        const calWasSelected = Boolean(selection && selection.el === 'cal');

        // „Pozadí čísel“ (K5c) is a target of its own: a press on the band — inside the frame or where
        // it runs on into the bleed — selects the band where it shows: on bare band or on a number.
        // Texts and icons a widened band lies under keep their clicks (block first, then the part),
        // and with the Kalendárium already selected every part does (a number → Číslo dne, as
        // before). The band itself does not move (its edges do, `parts-overlay.js`); a drag from the
        // band selected only now moves the whole Kalendárium, as a drag of any unselected element does.
        const bandFrame = (target.el === 'cal' || target.el === 'bg') && !(inside && selection.el !== 'cal') && !isLocked(design, 'cal') ? bandAt(pt, store.geometry(sample)) : null;
        const onPart = bandFrame !== null ? partAt(pt, store.geometry(sample)) : null;
        if (bandFrame !== null && (!onPart || (!calWasSelected && NUMBER_PARTS.includes(onPart.part)))) {
            const wasBand = Boolean(selection && selection.el === 'cal' && selection.part === 'numBg');
            select({ el: 'cal', frame: bandFrame, part: 'numBg' });
            if (wasBand || target.el !== 'cal') return;
            gesture = { ...base, kind: 'move', key: boxKeyOfTarget(design, target), calWasSelected: false, band: true };
            capture(event);
            return;
        }

        if (calWasSelected && target.el === 'cal') {
            // a press on the selected part moves that part in every row; anything else moves the block
            const hit = partAt(pt, store.geometry(sample));
            // with Ikony selected the whole icon zone moves, bins and moon included (K26)
            const zoneHit = selection.part === 'icon' ? iconZoneAt(pt, store.geometry(sample)) : null;
            if (zoneHit) {
                gesture = { ...base, kind: 'part', part: 'icon', frame: zoneHit.frame, calWasSelected };
            } else if (selection.part && hit && hit.part === selection.part) {
                gesture = { ...base, kind: 'part', part: hit.part, frame: hit.frame, calWasSelected };
            } else {
                gesture = { ...base, kind: 'move', key: inside ? selectedKey : boxKeyOfTarget(design, target), calWasSelected };
            }
        } else if (inside) {
            // the selected element is moved by its frame even when something lies over it
            gesture = { ...base, kind: 'move', key: selectedKey, calWasSelected };
        } else {
            select(selectionOfTarget(target));
            if (target.el === 'bg') return;
            gesture = { ...base, kind: 'move', key: boxKeyOfTarget(design, target), calWasSelected: false };
        }
        capture(event);
    }

    function capture(event) {
        try {
            canvas.setPointerCapture(event.pointerId);
        } catch (e) {
            // a synthetic event without an active pointer: the window listeners below still follow it
        }
    }

    function startGesture() {
        const state = store.getState();
        const { design } = state.doc;
        const g = gesture;
        g.started = true;
        stage.classList.add('dragging');
        canvas.dataset.drag = g.kind === 'resize' ? g.handle : 'move';
        store.beginChange();
        if (g.kind === 'part') {
            const offsets = design.layout.styles.offsets;
            g.startOffset = offsets[g.part] || (FOLLOWS_ICON.includes(g.part) && offsets.icon) || null;
            g.keepZero = FOLLOWS_ICON.includes(g.part) && Boolean(offsets.icon);
            // the zone of Ikony (K26) takes along the bins / moon that were moved on their own: they
            // keep their place relative to the zone
            g.followers = g.part === 'icon' ? Object.fromEntries(FOLLOWS_ICON.filter((part) => offsets[part]).map((part) => [part, offsets[part]])) : {};
            const geometry = store.geometry(sample);
            const frame = geometry ? geometry.frames.find((f) => f.index === g.frame) : null;
            g.mirrored = Boolean(frame && frame.mirrored);
            select({ el: 'cal', frame: g.frame, part: g.part });
            return;
        }
        g.session = beginDrag({
            boxes: design.layout.boxes,
            key: g.key,
            mode: g.kind === 'resize' ? g.handle : 'move',
            page: design.page,
            bleedMm: bleedOf(design.print),
            visibleKeys: visibleBoxKeys(design, sample),
            linkKeys: linkKeysFor(design, sample, g.key),
            link: design.linkElements !== false,
        });
        g.last = JSON.stringify(g.session.base);
        // a drag of the Kalendárium moves the whole block and leaves the part level
        if (g.kind === 'move' && (g.key === 'cal' || g.key === 'cal2')) select({ el: 'cal', frame: frameOfBox(g.key) });
    }

    function onPointerMove(event) {
        if (!gesture) {
            hover(event);
            return;
        }
        if (event.pointerId !== gesture.pointerId) return;
        const g = gesture;
        if (!g.started) {
            if (Math.hypot(event.clientX - g.x, event.clientY - g.y) < K.DRAG_PX) return;
            startGesture();
        }
        g.pointer = { clientX: event.clientX, clientY: event.clientY, altKey: event.altKey, shiftKey: event.shiftKey };
        applyPointer(g, g.pointer);
    }

    /** One step of a started drag for a pointer position (`clientX/Y`, `altKey`, `shiftKey`). */
    function applyPointer(g, p) {
        const now = pointOf(p);
        // Shift (K30): only the axis of the larger movement moves; a resize ignores it
        const axis = g.kind === 'resize' ? null : shiftAxis(now.x - g.pt.x, now.y - g.pt.y, p.shiftKey);
        const dx = axis === 'y' ? 0 : now.x - g.pt.x;
        const dy = axis === 'x' ? 0 : now.y - g.pt.y;

        if (g.kind === 'part') {
            let offset = dragPartOffset(g.startOffset, dx, dy, !p.altKey, g.mirrored);
            if (axis) {
                // the locked axis keeps its offset exactly, the snap back to the place included
                const s = g.startOffset || { x: 0, y: 0 };
                const o = offset || { x: 0, y: 0 };
                offset = axis === 'x' ? { x: o.x, y: s.y } : { x: s.x, y: o.y };
                if (offset.x === 0 && offset.y === 0) offset = null;
            }
            if (!offset && g.keepZero) offset = { x: 0, y: 0 };
            store.updateLive((layout) => {
                const current = layout.styles.offsets[g.part] || null;
                if ((!current && !offset) || (current && offset && current.x === offset.x && current.y === offset.y)) return layout;
                const offsets = { ...layout.styles.offsets };
                if (offset) offsets[g.part] = offset;
                else delete offsets[g.part];
                const s = g.startOffset || { x: 0, y: 0 };
                const o = offset || { x: 0, y: 0 };
                for (const [part, start] of Object.entries(g.followers || {})) offsets[part] = { x: roundMm(start.x + o.x - s.x), y: roundMm(start.y + o.y - s.y) };
                return { ...layout, styles: { ...layout.styles, offsets } };
            });
            return;
        }

        // back on the starting pixel = exactly the starting state, whatever lies within snapping reach
        const home = (axis || (Math.abs(p.clientX - g.x) < 1 && Math.abs(p.clientY - g.y) < 1)) && Math.abs(dx * scale) < 1 && Math.abs(dy * scale) < 1;
        // the locked axis gets no snap targets — it would jump to a guide
        const { targets } = g.session;
        const session = axis ? { ...g.session, targets: axis === 'x' ? { xs: targets.xs, ys: [] } : { xs: [], ys: targets.ys } } : g.session;
        const result = home ? { boxes: g.session.base, guides: [] } : dragTo(session, dx, dy, { snap: !p.altKey, thresholdMm: K.SNAP_PX / scale });
        const text = JSON.stringify(result.boxes);
        if (text !== g.last) {
            g.last = text;
            store.updateLive((layout) => ({ ...layout, boxes: result.boxes }));
        }
        setGuides(result.guides);
    }

    function setGuides(guides) {
        const current = store.getState().ui.guides || [];
        if (current.length === guides.length && current.every((c, i) => c.axis === guides[i].axis && c.pos === guides[i].pos)) return;
        store.setUi({ guides });
    }

    function endGesture() {
        const g = gesture;
        gesture = null;
        stage.classList.remove('dragging');
        delete canvas.dataset.drag;
        if (g && canvas.hasPointerCapture && canvas.hasPointerCapture(g.pointerId)) canvas.releasePointerCapture(g.pointerId);
        return g;
    }

    function onPointerUp(event) {
        if (!gesture || event.pointerId !== gesture.pointerId) return;
        const g = endGesture();
        if (g.started) {
            setGuides([]);
            store.commitChange();
            return;
        }
        // a click on the band: it was selected on pointer down
        if (g.kind === 'resize' || g.band) return;
        // a click: the topmost element under the pointer; on the already selected Kalendárium the part
        const state = store.getState();
        const selection = state.ui.selection;
        const target = hitTest(g.pt, state.doc.design, selection, sample);
        if (!target) {
            select(null);
        } else if (target.el === 'cal' && g.calWasSelected) {
            const hit = partAt(g.pt, store.geometry(sample));
            if (hit) select({ el: 'cal', frame: hit.frame, part: hit.part });
            else select(selection && selection.part ? { el: 'cal', frame: target.frame || 0, part: selection.part } : { el: 'cal', frame: target.frame || 0 });
        } else {
            select(selectionOfTarget(target));
        }
    }

    function cancelGesture() {
        if (!gesture) return;
        const g = endGesture();
        if (!g.started) return;
        setGuides([]);
        store.cancelChange();
    }

    function onKeyDown(event) {
        if (event.key === 'Shift') {
            onShift(event);
            return;
        }
        // Esc during a drag puts everything back; the key never reaches the selection handling
        if (event.key !== 'Escape' || !gesture || !gesture.started) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        cancelGesture();
    }

    /** Shift pressed or released mid-drag (K30): the drag is applied again from the last pointer position. */
    function onShift(event) {
        const g = gesture;
        if (event.key !== 'Shift' || !g || !g.started || !g.pointer) return;
        const shiftKey = event.type === 'keydown';
        if (g.pointer.shiftKey === shiftKey) return;
        g.pointer = { ...g.pointer, shiftKey };
        applyPointer(g, g.pointer);
    }

    function hover(event) {
        if (!scale || event.pointerType === 'touch') return;
        const state = store.getState();
        if (!state.doc.design.layout) return;
        if (event.target.closest && event.target.closest('[data-handle], .cal-ovl-parts > *')) {
            canvas.style.cursor = '';
            return;
        }
        const target = hitTest(pointOf(event), state.doc.design, state.ui.selection, sample);
        const selectedKey = selectedBoxKey(state.doc.design, state.ui.selection, sample);
        const onSelected = Boolean(selectedKey && !isLocked(state.doc.design, selectedKey) && containsPoint(state.doc.design.layout.boxes[selectedKey], pointOf(event)));
        // the selected band does not move — only its edges (the bars of parts-overlay.js) do
        const sel = state.ui.selection;
        const calLocked = isLocked(state.doc.design, 'cal');
        if (sel && sel.part === 'numBg' && !calLocked && bandAt(pointOf(event), store.geometry(sample)) !== null) {
            canvas.style.cursor = '';
            return;
        }
        // Ikony selected: the icons and their cells can be grabbed (K26)
        if (sel && sel.el === 'cal' && sel.part === 'icon' && !calLocked && iconZoneAt(pointOf(event), store.geometry(sample))) {
            canvas.style.cursor = 'grab';
            return;
        }
        canvas.style.cursor = onSelected || (target && target.el !== 'bg') ? 'move' : '';
    }

    /** A press on the empty stage around the page deselects. */
    function onStageDown(event) {
        if (event.button !== 0 || (event.target !== viewport && event.target !== stage)) return;
        select(null);
    }

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointercancel', cancelGesture);
    canvas.addEventListener('dragstart', (event) => event.preventDefault());
    stage.addEventListener('pointerdown', onStageDown);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onShift, true);
    window.addEventListener('blur', cancelGesture);

    // ---- wiring ---------------------------------------------------------------------------

    const unsubscribe = store.subscribe((event) => {
        if (event.type === 'status') return;
        if (event.type === 'ui' && !event.keys.some((key) => UI_KEYS.includes(key))) return;
        if (event.type === 'layout') live = event.live === true;
        schedule();
    });
    const resize = new ResizeObserver(schedule);
    resize.observe(stage);
    stacked.addEventListener('change', schedule);
    ctx.setStageProbe({
        scale: () => {
            if (pending) render();
            return scale;
        },
        toClient,
        page: () => sample,
    });
    render();

    return {
        destroy() {
            cancelGesture();
            destroyed = true;
            unsubscribe();
            resize.disconnect();
            stacked.removeEventListener('change', schedule);
            window.removeEventListener('keydown', onKeyDown, true);
            window.removeEventListener('keyup', onShift, true);
            window.removeEventListener('blur', cancelGesture);
            if ((store.getState().ui.guides || []).length) store.setUi({ guides: [] });
            partsOverlay.destroy();
            overlay.destroy();
            ctx.setStageProbe(null);
            root.replaceChildren();
        },
    };
}
