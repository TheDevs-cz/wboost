// Kalendárium part gestures (architecture §E.6.8, "Part bars in the editor").
// All horizontal deltas are in the FLOW direction of the dragged frame: dFlow = zoneLeft ? dx : −dx.

import { K, LIMITS, roundMm } from '../model/defaults.js';

/**
 * New offset of a part after dragging by (dx, dy) mm on the page. Offsets are stored for the first
 * frame; a drag in the mirrored frame counts its dx negated.
 * @returns {{x: number, y: number} | null} null = no offset (delete `offsets[part]`)
 */
export function dragPartOffset(start, dx, dy, snapBack, mirrored) {
    const s = start || { x: 0, y: 0 };
    let x = roundMm(s.x + (mirrored ? -dx : dx));
    let y = roundMm(s.y + dy);
    if (snapBack) {
        if (Math.abs(x) < K.PART_SNAP_BACK) x = 0;
        if (Math.abs(y) < K.PART_SNAP_BACK) y = 0;
    }
    return x === 0 && y === 0 ? null : { x, y };
}

/**
 * Resizes the flow-anchored event box. `side` is in flow terms: 'w' = the bar on the zone side (flow
 * start), 'e' = the bar on the number side; 'n' / 's' are physical.
 */
export function resizeEventBox(box, side, dFlow, dy) {
    const out = { ...box };
    if (side === 'e') out.w = Math.max(K.EVBOX_MIN_W, box.w + dFlow);
    if (side === 'w') {
        out.w = Math.max(K.EVBOX_MIN_W, box.w - dFlow);
        out.x = box.x + box.w - out.w;
    }
    if (side === 's') out.h = Math.max(K.EVBOX_MIN_H, box.h + dy);
    if (side === 'n') {
        out.h = Math.max(K.EVBOX_MIN_H, box.h - dy);
        out.y = box.y + box.h - out.h;
    }
    return { x: roundMm(out.x), y: roundMm(out.y), w: roundMm(out.w), h: roundMm(out.h) };
}

/**
 * The drawn event box of a row as a stored (flow-anchored, offset-free) `ev.box`. While the default
 * box is in use the page-wide box is taken (`frame.evDefault`), not the narrower one of a row whose
 * holiday text needs the room — a stored box is one box for every row.
 */
export function defaultEventBox(geometryFrame, row) {
    const r = row.eventBox;
    if (!r) return null;
    const off = geometryFrame.evOffset || { x: 0, y: 0 };
    const page = geometryFrame.evDefault;
    if (page) return { x: roundMm(page.x), y: roundMm(r.y - off.y - row.y), w: roundMm(page.w), h: roundMm(r.h) };
    const col = geometryFrame.textColumn;
    const x = r.x - off.x;
    const flowX = geometryFrame.zoneLeft ? x - col.x : col.x + col.w - (x + r.w);
    return { x: roundMm(flowX), y: roundMm(r.y - off.y - row.y), w: roundMm(r.w), h: roundMm(r.h) };
}

/**
 * New `cal.iconCellW` after dragging a side bar of the icon zone by `dFlow` (positive = wider).
 * `auto` = the width a cell has without one (icon size + „Mezera“, K25): a cell dragged down to it
 * or below stores `null`, so the cells follow the icon size and the gap again.
 */
export function resizeIconCell(cellW, cols, dFlow, auto = 0) {
    const next = Math.max(K.ICON_CELL_MIN, roundMm((cols * cellW + dFlow) / cols));
    return next <= auto ? null : next;
}

/** New `hol.wrapWidth` after dragging a wrap bar by `dFlow` (positive = wider). */
export function resizeHolWrap(width, dFlow) {
    return Math.max(K.HOL_WRAP_MIN, roundMm(width + dFlow));
}

// ---- „Pozadí čísel“ (K5c): the band's edges on the stage ----------------------------------------
// `frame` is a frame of `WeekGeometry` (`numberSide` = the DRAWN side, `numberColumn`, `box`,
// `numberBand`). One `cal.numBg` serves both 14-day frames, so a drag in either changes both.

/** The `grow` beyond which the band no longer changes: its inner edge(s) sit on the frame edge. */
export function bandGrowMax(frame) {
    const { box, numberColumn: col } = frame;
    const lo = col.x - K.NUM_BAND_PAD - box.x;
    const hi = box.x + box.w - (col.x + col.w + K.NUM_BAND_PAD);
    if (frame.numberSide === 'end') return Math.max(0, lo);
    if (frame.numberSide === 'start') return Math.max(0, hi);
    return Math.max(0, 2 * Math.max(lo, hi));
}

/**
 * New `cal.numBg.grow` after dragging an inner edge of the band by `dx` mm (physical; `edge`
 * 'start' = the left inner edge, 'end' = the right one — two of them only with the numbers in the
 * middle, where each widens both sides, so the value moves twice as far). Snapped to the slider's
 * step, clamped to the slider's range and to where the band meets the frame edge.
 */
export function dragBandGrow(base, frame, edge, dx) {
    const { min, max, step } = LIMITS.numBandGrow;
    const cap = Math.min(max, Math.ceil(bandGrowMax(frame) / step - 1e-9) * step);
    const start = Math.min(Math.max(min, Number(base) || 0), cap);
    const side = frame.numberSide;
    const delta = side === 'end' ? -dx : side === 'start' ? dx : 2 * (edge === 'start' ? -dx : dx);
    return Math.min(cap, Math.max(min, Math.round((start + delta) / step) * step));
}

/** Does the band's outer edge (start = the frame edge) run on to the page edge + bleed — the rule `numberBandOf` applies without `toEdge`. */
export function bandEdgeLinked(frame, W) {
    if (frame.numberSide === 'end') return frame.box.x + frame.box.w >= W - K.LINK_TOL;
    if (frame.numberSide === 'start') return frame.box.x <= K.LINK_TOL;
    return false;
}

/**
 * A dragged outer / lower edge snaps to one of its two places: the frame edge (`false`) or the
 * page edge + bleed (`true`). It flips once it is pulled `K.BAND_REACH_PULL` mm (at most half the
 * way) away from where it started — outwards from the frame edge, inwards from the page edge — so
 * a short pull is enough even when the frame lies far from the page edge.
 */
export function bandReachOf(start, frameEdge, pageEdge, dragged) {
    const dir = pageEdge >= frameEdge ? 1 : -1;
    const pull = Math.min(K.BAND_REACH_PULL, Math.abs(pageEdge - frameEdge) / 2);
    return start ? (pageEdge - dragged) * dir < pull : (dragged - frameEdge) * dir > pull;
}
