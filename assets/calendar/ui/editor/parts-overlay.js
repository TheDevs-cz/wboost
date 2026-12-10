// Part chrome of the Kalendárium on the editor stage (architecture §D.2, §D.6, §E.6.8; handoff §6.2
// "Pole pro akce", "Ikony", "Svátek"). Owner: P5b.
//
// Contract: `mountPartsOverlay(overlayRoot, ctx): { update(geometry, scale, selection), destroy() }`
//   overlayRoot  `div.cal-ovl.cal-ovl-parts` of the stage: origin at the trim corner, positions are
//                `mm × scale` px; it lies above the selection chrome of `overlay.js`
//   update       called by the stage after EVERY render (also during live drags) with the
//                `WeekGeometry` of the page on the stage (or null), the px-per-mm scale and
//                `ui.selection`. Nodes are pooled and moved, never rebuilt, so the element under the
//                pointer stays the same for a whole drag.
//
// What is drawn — only while the matching part is selected, in every row of BOTH frames of a
// 14-day page (frame 2 is the mirrored one):
//   part `ev`    the red dashed event box of every row (`[data-evbox]`, with `data-frame`, `data-date`)
//                and its four side bars `[data-evbox-bar="n|e|s|w"]` (physical sides)
//   part `icon`  the dashed violet icon cells (`[data-iconcell]`, `data-cell`; the cell chosen in the
//                panel carries `.on`) and two bars per frame `[data-iconcell-bar="start|end"]`
//   part `hol`   two bars per frame `[data-holwrap-bar="start|end"]` at the wrap width of a long
//                holiday name (not on compact rows, which wrap by their own rule)
//   `start` = the left bar, `end` = the right bar.
//
// Drags run here and never reach the stage's pointer pipeline: `pointerdown` stops propagation,
// the element takes the pointer capture, the first movement past `K.DRAG_PX` calls
// `store.beginChange()`, every move `store.updateLive()` computed from the state at pointer down,
// release `store.commitChange()` — ONE undo step. Esc (or a lost pointer) cancels the drag.
//   - a side bar of the event box resizes `styles.ev.box` (flow-anchored, so every row and both
//     frames follow; a box that was still the default one is stored as drawn first)
//   - the event box itself moves by the part offset `styles.offsets.ev` like any other part
//     (snaps back to its place within `K.PART_SNAP_BACK` unless Alt is held)
//   - an icon cell bar changes `styles.cal.iconCellW`, a wrap bar `styles.hol.wrapWidth`; dragging a
//     bar away from the middle of its zone makes it wider
//
// part `numBg` („Pozadí čísel“, K5c) — only while the band is on, in each frame:
//   `.cal-bandsel` the dashed outline of the band (no pointer events)
//   `[data-band-bar="inner"]` (`data-side` start|end = the left / right edge) on the inner edge —
//     two with the numbers in the middle; drags `styles.cal.numBg.grow` (`dragBandGrow`: 0.5 mm
//     steps, clamped like the slider and at the frame edge; one value for both 14-day frames)
//   `[data-band-bar="outer"]` on the outer edge (not in the middle): snaps `cal.numBg.toEdge`
//     between the frame edge and the page edge + bleed (`bandReachOf`: a pull of 4 mm flips it); `.fixed` (not draggable) while the frame
//     itself reaches the trim — the band then runs into the bleed anyway
//   `[data-band-bar="bottom"]` on the lower edge: snaps `cal.numBg.toBottom` the same way

import { K, bleedOf, roundMm } from '../../model/defaults.js';
import { bandEdgeLinked, bandReachOf, defaultEventBox, dragBandGrow, dragPartOffset, resizeEventBox, resizeHolWrap, resizeIconCell } from '../../editor/parts.js';
import { setStyle } from '../controls/bind.js';
import { h } from '../dom.js';

const SIDES = ['n', 'e', 's', 'w'];
const px = (v) => `${Math.round(v * 100) / 100}px`;

function place(el, box, scale) {
    el.style.left = px(box.x * scale);
    el.style.top = px(box.y * scale);
    el.style.width = px(box.w * scale);
    el.style.height = px(box.h * scale);
}

export function mountPartsOverlay(overlayRoot, ctx) {
    const { store } = ctx;
    const boxes = [];
    const cells = [];
    const bars = [];
    const bandBoxes = [];
    let last = { geometry: null, scale: 0, selection: null };
    let gesture = null;

    // ---- pools --------------------------------------------------------------------------------

    function pool(list, count, make) {
        while (list.length > count) list.pop().remove();
        while (list.length < count) {
            const node = make();
            list.push(node);
            overlayRoot.append(node);
        }
        return list;
    }

    function makeBox() {
        const node = h('div', { class: 'cal-evb', 'data-evbox': '' }, ...SIDES.map((side) => h('i', { class: `cal-evbar cal-evbar-${side}`, 'data-evbox-bar': side })));
        node.addEventListener('pointerdown', (event) => {
            const bar = event.target.closest('[data-evbox-bar]');
            begin(event, node, bar ? { kind: 'evbox', side: bar.dataset.evboxBar } : { kind: 'evmove' });
        });
        return node;
    }

    function makeBar() {
        const node = h('i', { class: 'cal-pbar' });
        node.addEventListener('pointerdown', (event) => begin(event, node, { kind: node.dataset.kind, side: node.dataset.side }));
        return node;
    }

    // ---- drawing ------------------------------------------------------------------------------

    function update(geometry, scale, selection) {
        last = { geometry, scale, selection };
        const part = geometry && scale > 0 && selection && selection.el === 'cal' ? selection.part || null : null;
        const frames = part ? geometry.frames : [];

        // event boxes
        const evRows = [];
        if (part === 'ev') {
            for (const frame of frames) for (const row of frame.rows) if (row.eventBox) evRows.push({ frame, row });
        }
        pool(boxes, evRows.length, makeBox).forEach((node, i) => {
            const { frame, row } = evRows[i];
            place(node, row.eventBox, scale);
            node.dataset.frame = String(frame.index);
            node.dataset.date = row.date;
            node.classList.toggle('over', row.eventOverflow === true);
        });

        // icon cells
        const cellRects = [];
        const barSpecs = [];
        const rowsSpan = (frame) => {
            const first = frame.rows[0];
            const lastRow = frame.rows[frame.rows.length - 1];
            return first ? { y: first.y, h: lastRow.y + lastRow.h - first.y } : null;
        };
        if (part === 'icon') {
            const chosen = Number(store.getState().ui.iconCell) || 0;
            for (const frame of frames) {
                const zone = frame.iconZone;
                const span = rowsSpan(frame);
                if (!zone || !span) continue;
                for (const row of frame.rows) {
                    if (row.iconCells.length) {
                        row.iconCells.forEach((rect, index) => cellRects.push({ rect, index, frame, row, on: index === chosen }));
                    } else {
                        // row mode (compact rows): one slot per reserved icon, the whole row height
                        const count = Math.max(1, Math.round(zone.w / zone.cellW));
                        for (let index = 0; index < count; index++) {
                            cellRects.push({ rect: { x: zone.x + index * (zone.w / count), y: row.y + 0.6, w: zone.w / count, h: Math.max(0.5, row.h - 1.2) }, index, frame, row, on: false });
                        }
                    }
                }
                barSpecs.push({ kind: 'iconcell', side: 'start', frame, x: zone.x, ...span });
                barSpecs.push({ kind: 'iconcell', side: 'end', frame, x: zone.x + zone.w, ...span });
            }
        }
        pool(cells, cellRects.length, () => h('span', { class: 'cal-icell', 'data-iconcell': '' })).forEach((node, i) => {
            const { rect, index, frame, row, on } = cellRects[i];
            place(node, rect, scale);
            node.dataset.cell = String(index);
            node.dataset.frame = String(frame.index);
            node.dataset.date = row.date;
            node.classList.toggle('on', on);
        });

        // holiday wrap
        if (part === 'hol') {
            for (const frame of frames) {
                const span = rowsSpan(frame);
                if (!span || frame.compact || !frame.holWrap) continue;
                barSpecs.push({ kind: 'holwrap', side: 'start', frame, x: frame.holWrap.x, ...span });
                barSpecs.push({ kind: 'holwrap', side: 'end', frame, x: frame.holWrap.x + frame.holWrap.w, ...span });
            }
        }
        // „Pozadí čísel“ (K5c)
        const bandRects = [];
        if (part === 'numBg') {
            const design = store.getState().doc.design;
            for (const frame of frames) {
                const band = frame.numberBand;
                if (!band || !frame.styles.cal.numBg.color) continue;
                bandRects.push({ rect: band, frame });
                const span = { y: band.y, h: band.h };
                const left = { x: band.x, ...span };
                const right = { x: band.x + band.w, ...span };
                const side = frame.numberSide;
                if (side !== 'end') barSpecs.push({ kind: side === 'start' ? 'bandedge' : 'bandgrow', side: 'start', frame, ...left });
                if (side !== 'start') barSpecs.push({ kind: side === 'end' ? 'bandedge' : 'bandgrow', side: 'end', frame, ...right });
                if (side === 'end') barSpecs.push({ kind: 'bandgrow', side: 'start', frame, ...left });
                if (side === 'start') barSpecs.push({ kind: 'bandgrow', side: 'end', frame, ...right });
                for (const spec of barSpecs) if (spec.frame === frame && spec.kind === 'bandedge') spec.fixed = bandEdgeLinked(frame, design.page.width);
                barSpecs.push({ kind: 'bandbottom', side: 'bottom', frame, x: band.x, y: band.y + band.h, w: band.w, hz: true });
            }
        }
        pool(bandBoxes, bandRects.length, () => h('span', { class: 'cal-bandsel', 'data-band-box': '' })).forEach((node, i) => {
            place(node, bandRects[i].rect, scale);
            node.dataset.frame = String(bandRects[i].frame.index);
        });

        const BAR_DATA = { iconcell: 'iconcellBar', holwrap: 'holwrapBar', bandgrow: 'bandBar', bandedge: 'bandBar', bandbottom: 'bandBar' };
        const BAND_BAR = { bandgrow: 'inner', bandedge: 'outer', bandbottom: 'bottom' };
        const BAR_TITLE = {
            bandgrow: 'Táhněte — šířka pozadí čísel (Rozšíření)',
            bandedge: 'Táhněte ven — pozadí čísel až do spadávky',
            bandbottom: 'Táhněte dolů — pozadí čísel až do spadávky',
        };
        pool(bars, barSpecs.length, makeBar).forEach((node, i) => {
            const spec = barSpecs[i];
            node.style.left = px(spec.x * scale);
            node.style.top = px(spec.y * scale);
            node.style.height = spec.hz ? '' : px(spec.h * scale);
            node.style.width = spec.hz ? px(spec.w * scale) : '';
            node.className = `cal-pbar cal-pbar-${spec.kind}${spec.hz ? ' hz' : ''}${spec.fixed ? ' fixed' : ''}`;
            node.dataset.kind = spec.kind;
            node.dataset.side = spec.side;
            node.dataset.frame = String(spec.frame.index);
            for (const key of new Set(Object.values(BAR_DATA))) delete node.dataset[key];
            node.dataset[BAR_DATA[spec.kind]] = BAND_BAR[spec.kind] || spec.side;
            if (spec.fixed) node.title = 'Kalendárium sahá k okraji stránky — pozadí čísel tu vede do spadávky samo';
            else if (BAR_TITLE[spec.kind]) node.title = BAR_TITLE[spec.kind];
            else node.removeAttribute('title');
        });
    }

    // ---- drags --------------------------------------------------------------------------------

    function begin(event, node, what) {
        if (event.button !== 0) return;
        // the stage must not read this press as "move the Kalendárium"
        event.stopPropagation();
        event.preventDefault();
        if (gesture) return;
        const { geometry, scale } = last;
        const frameIndex = Number(node.dataset.frame) || 0;
        const frame = geometry ? geometry.frames.find((f) => f.index === frameIndex) : null;
        const layout = store.getState().doc.design.layout;
        if (!frame || !layout || !(scale > 0)) return;

        const g = { ...what, node, pointerId: event.pointerId, x: event.clientX, y: event.clientY, scale, started: false, zoneLeft: frame.zoneLeft, mirrored: frame.mirrored };
        if (g.kind === 'evbox') {
            const row = frame.rows.find((r) => r.date === node.dataset.date);
            g.base = layout.styles.ev.box || (row ? defaultEventBox(frame, row) : null);
            if (!g.base) return;
        } else if (g.kind === 'evmove') {
            g.base = layout.styles.offsets.ev || null;
        } else if (g.kind === 'iconcell') {
            if (!frame.iconZone) return;
            g.base = frame.iconZone.cellW;
            g.cols = Math.max(1, Math.round(frame.iconZone.w / frame.iconZone.cellW));
        } else if (g.kind === 'holwrap') {
            g.base = frame.holWrap.w;
            g.max = roundMm(frame.textColumn.w);
        } else if (g.kind === 'bandgrow') {
            g.base = layout.styles.cal.numBg.grow;
            g.frame = frame;
        } else if (g.kind === 'bandedge' || g.kind === 'bandbottom') {
            // the outer edge of a frame on the trim is fixed: the press only must not move the block
            if (node.classList.contains('fixed')) return;
            const design = store.getState().doc.design;
            const B = bleedOf(design.print);
            const band = frame.numberBand;
            g.base = g.kind === 'bandbottom' ? layout.styles.cal.numBg.toBottom : layout.styles.cal.numBg.toEdge;
            if (g.kind === 'bandbottom') {
                g.frameEdge = frame.box.y + frame.box.h;
                g.pageEdge = design.page.height + B;
                g.from = band.y + band.h;
            } else {
                const end = frame.numberSide === 'end';
                g.frameEdge = end ? frame.box.x + frame.box.w : frame.box.x;
                g.pageEdge = end ? design.page.width + B : -B;
                g.from = end ? band.x + band.w : band.x;
            }
        } else {
            return;
        }
        gesture = g;
        try {
            node.setPointerCapture(event.pointerId);
        } catch (e) {
            // a synthetic event without an active pointer: the window listeners still follow it
        }
        node.classList.add('drag');
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', cancel);
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('keyup', onKey, true);
        window.addEventListener('blur', cancel);
    }

    /** The layout after dragging by (dx, dy) mm, always computed from the value at pointer down. */
    function applyDrag(layout, g, dx, dy, alt, shift) {
        if (g.kind === 'evbox') {
            // the bars are physical, the stored box runs in the flow direction of its frame
            const flowSide = g.side === 'n' || g.side === 's' ? g.side : (g.side === 'e') === g.zoneLeft ? 'e' : 'w';
            return setStyle(layout, 'ev.box', resizeEventBox(g.base, flowSide, g.zoneLeft ? dx : -dx, dy));
        }
        if (g.kind === 'evmove') {
            let offset = dragPartOffset(g.base, dx, dy, !alt, g.mirrored);
            if (shift) {
                // Shift (K30): only the axis of the larger movement moves; the other keeps its offset
                const s = g.base || { x: 0, y: 0 };
                const o = offset || { x: 0, y: 0 };
                offset = Math.abs(dx) >= Math.abs(dy) ? { x: o.x, y: s.y } : { x: s.x, y: o.y };
                if (offset.x === 0 && offset.y === 0) offset = null;
            }
            const offsets = { ...layout.styles.offsets };
            if (offset) offsets.ev = offset;
            else delete offsets.ev;
            return setStyle(layout, 'offsets', offsets);
        }
        if (g.kind === 'bandgrow') return setStyle(layout, 'cal.numBg.grow', dragBandGrow(g.base, g.frame, g.side, dx));
        if (g.kind === 'bandedge') return setStyle(layout, 'cal.numBg.toEdge', bandReachOf(g.base, g.frameEdge, g.pageEdge, g.from + dx));
        if (g.kind === 'bandbottom') return setStyle(layout, 'cal.numBg.toBottom', bandReachOf(g.base, g.frameEdge, g.pageEdge, g.from + dy));
        // a bar dragged outwards makes its zone wider
        const wider = g.side === 'end' ? dx : -dx;
        if (g.kind === 'iconcell') return setStyle(layout, 'cal.iconCellW', resizeIconCell(g.base, g.cols, wider, layout.styles.cal.iconSize + layout.styles.cal.iconGap));
        return setStyle(layout, 'hol.wrapWidth', Math.min(Math.max(g.max, K.HOL_WRAP_MIN), resizeHolWrap(g.base, wider)));
    }

    function onMove(event) {
        const g = gesture;
        if (!g || event.pointerId !== g.pointerId) return;
        if (!g.started) {
            if (Math.hypot(event.clientX - g.x, event.clientY - g.y) < K.DRAG_PX) return;
            g.started = true;
            store.beginChange();
        }
        g.pointer = { clientX: event.clientX, clientY: event.clientY, altKey: event.altKey, shiftKey: event.shiftKey };
        applyPointer(g);
    }

    function applyPointer(g) {
        const p = g.pointer;
        const dx = (p.clientX - g.x) / g.scale;
        const dy = (p.clientY - g.y) / g.scale;
        store.updateLive((layout) => {
            const next = applyDrag(layout, g, dx, dy, p.altKey, p.shiftKey);
            return JSON.stringify(next.styles) === JSON.stringify(layout.styles) ? layout : next;
        });
    }

    function end() {
        const g = gesture;
        gesture = null;
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', cancel);
        window.removeEventListener('keydown', onKey, true);
        window.removeEventListener('keyup', onKey, true);
        window.removeEventListener('blur', cancel);
        if (!g) return null;
        g.node.classList.remove('drag');
        try {
            if (g.node.hasPointerCapture(g.pointerId)) g.node.releasePointerCapture(g.pointerId);
        } catch (e) {
            // the node left the document together with its capture
        }
        return g;
    }

    function onUp(event) {
        if (!gesture || event.pointerId !== gesture.pointerId) return;
        const g = end();
        if (g.started) store.commitChange();
    }

    function cancel() {
        const g = end();
        if (g && g.started) store.cancelChange();
    }

    function onKey(event) {
        // Shift pressed / released mid-drag (K30): applied again from the last pointer position
        if (event.key === 'Shift') {
            const g = gesture;
            if (g && g.started && g.pointer && g.pointer.shiftKey !== (event.type === 'keydown')) {
                g.pointer = { ...g.pointer, shiftKey: event.type === 'keydown' };
                applyPointer(g);
            }
            return;
        }
        if (event.key !== 'Escape' || !gesture || event.type !== 'keydown') return;
        // Esc puts the drag back; it must not also leave the part
        event.preventDefault();
        event.stopImmediatePropagation();
        cancel();
    }

    // the cell chosen in the Ikony panel is view state the stage does not render for
    const unsubscribe = store.subscribe((event) => {
        if (event.type === 'ui' && event.keys.includes('iconCell') && last.selection && last.selection.part === 'icon') update(last.geometry, last.scale, last.selection);
    });

    return {
        update,
        destroy() {
            cancel();
            unsubscribe();
            for (const list of [boxes, cells, bars, bandBoxes]) for (const node of list.splice(0)) node.remove();
        },
    };
}
