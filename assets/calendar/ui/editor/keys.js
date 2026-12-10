// Editor keyboard (architecture §D.6, handoff §5.3, §5.10, §8) — owner P4.
//
// `mountKeys(ctx): { destroy() }` — one `keydown` listener on `window` while the editor is mounted:
//   arrows            move the selected element by `K.NUDGE` mm, with Shift by `K.NUDGE_BIG` mm; one
//                     undo step per key press; never links, never snaps; nothing while a
//                     Kalendárium part or Pozadí is selected — except „Pozadí čísel“ (K5c): ← / →
//                     move its inner edge by one slider step (Shift: 10 steps), one undo step each
//   Esc               the open Nahrát layout menu → the part → the element → nothing
//   Ctrl/⌘+Z          undo;  Ctrl/⌘+Shift+Z and Ctrl/⌘+Y  redo
//   Delete, Backspace  deletes the selected OWN layer (K20; one undo step, so no confirm); built-in
//                     elements are never deleted
//   a LOCKED element (K29, `isLocked`) is neither nudged nor deleted here — nor are the band edges
//   of a locked Kalendárium moved; its panel still works
// Everything is ignored while focus is in `input, select, textarea, [contenteditable]` or a dialog
// is open — there the keys belong to the field or the dialog. Ctrl+S is NOT handled here: the
// workspace controller owns it.

import { K, LIMITS, bleedOf } from '../../model/defaults.js';
import { nudge } from '../../editor/drag.js';
import { dragBandGrow } from '../../editor/parts.js';
import { setStyle } from '../controls/bind.js';
import { stagePageOf } from '../../editor/stage-page.js';
import { selectedBoxKey } from './overlay.js';
import { isLocked } from '../../model/elements.js';
import { isLayerKey, layerIdOf, removeLayer } from '../../model/layers.js';

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

function typing(target) {
    return Boolean(target && target.closest && target.closest('input, select, textarea, [contenteditable=""], [contenteditable="true"], [role="slider"], [role="menu"], [role="listbox"]'));
}

const dialogOpen = () => Boolean(document.querySelector('.modal.show, dialog[open]'));

export function mountKeys(ctx) {
    const { store } = ctx;

    function onKeyDown(event) {
        if (event.defaultPrevented || typing(event.target) || dialogOpen()) return;
        const state = store.getState();
        const { design } = state.doc;
        if (!design.layout) return;
        const key = event.key;
        const mod = event.ctrlKey || event.metaKey;

        if (mod && !event.altKey && (key === 'z' || key === 'Z' || key === 'y' || key === 'Y')) {
            event.preventDefault();
            if ((key === 'z' || key === 'Z') && !event.shiftKey) store.undo();
            else store.redo();
            return;
        }
        if (mod || event.altKey) return;

        if (key === 'Escape') {
            const selection = state.ui.selection;
            if (state.ui.layoutMenuOpen) store.setUi({ layoutMenuOpen: false });
            else if (selection && selection.part) store.setUi({ selection: selection.frame === undefined ? { el: selection.el } : { el: selection.el, frame: selection.frame } });
            else if (selection) store.setUi({ selection: null });
            else return;
            event.preventDefault();
            return;
        }

        if (key === 'Delete' || key === 'Backspace') {
            const selection = state.ui.selection;
            if (!selection || !isLayerKey(selection.el) || isLocked(design, selection.el)) return;
            event.preventDefault();
            store.change((layout) => removeLayer(layout, layerIdOf(selection.el)));
            ctx.toast('Vrstva smazána — Ctrl+Z ji vrátí');
            return;
        }

        const arrow = ARROWS[key];
        if (!arrow) return;
        const selection = state.ui.selection;
        if (selection && selection.el !== 'bg' && isLocked(design, selection.el)) return;
        if (selection && selection.el === 'cal' && selection.part === 'numBg') {
            if (!arrow[0]) return;
            const geometry = store.geometry(stagePageOf(state.doc, store.pages(), state.ui));
            const frame = geometry && (geometry.frames.find((f) => f.index === (selection.frame || 0)) || geometry.frames[0]);
            const numBg = design.layout.styles.cal.numBg;
            if (!frame || !numBg.color) return;
            event.preventDefault();
            // the inner edge follows the arrow; in the middle → widens, ← narrows
            const step = (event.shiftKey ? 10 : 1) * LIMITS.numBandGrow.step;
            const edge = frame.numberSide === 'start' ? 'end' : frame.numberSide === 'end' ? 'start' : 'end';
            const dx = (arrow[0] * step) / (frame.numberSide === 'middle' ? 2 : 1);
            const grow = dragBandGrow(numBg.grow, frame, edge, dx);
            if (grow !== numBg.grow) store.change((layout) => setStyle(layout, 'cal.numBg.grow', grow));
            return;
        }
        if (!selection || selection.part) return;
        const boxKey = selectedBoxKey(design, selection);
        if (!boxKey) return;
        // the page must not scroll under the element being moved
        event.preventDefault();
        const step = event.shiftKey ? K.NUDGE_BIG : K.NUDGE;
        store.change((layout) => ({ ...layout, boxes: nudge(layout.boxes, boxKey, arrow[0] * step, arrow[1] * step, design.page, bleedOf(design.print)) }));
    }

    window.addEventListener('keydown', onKeyDown);
    return {
        destroy() {
            window.removeEventListener('keydown', onKeyDown);
        },
    };
}
