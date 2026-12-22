/**
 * "Zvětšit / zmenšit celý kontejner" (2026-12-22): every element of a
 * container and its inner spacing by ONE ratio, so the block keeps its look.
 * Until then a designer had to resize item by item and rebuild the block.
 *
 * Pure (plain property bags, no Fabric / DOM). Everything is computed from the
 * gesture's START state, so a long drag never accumulates rounding. Run by the
 * PHP suite through tests/Fixtures/containers/container-membership-harness.cjs.
 */

export const MIN_RATIO = 0.05;
export const MAX_RATIO = 20;

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const round2 = (value) => Math.round(value * 100) / 100;
/** Font sizes round DOWN: a hair wider than the box would add a line. */
const floor2 = (value) => Math.max(0.01, Math.floor(value * 100 + 1e-6) / 100);

/** What scaling reads / restores of one object. */
const KEYS = [
    'left', 'top', 'width', 'scaleX', 'scaleY', 'fontSize', 'strokeWidth', 'strokeDashArray',
    'shadow', 'textBackground', 'frameRadius', 'frameBorder',
    'listIndent', 'listItemSpacing', 'listBlockSpacing',
];

export function snapshotObject(object) {
    const snapshot = { type: String(object.type || '').toLowerCase() };
    KEYS.forEach((key) => { snapshot[key] = object[key]; });
    return snapshot;
}

/**
 * @param {Object} start  snapshotObject() at the gesture start
 * @param {number} ratio
 * @param {{left: number, top: number}} anchor the block's fixed corner
 * @param {{scaleShadow: Function, scaleTextBackground: Function}} helpers
 * @returns {Object} properties to set
 */
export function scaledObject(start, ratio, anchor, { scaleShadow, scaleTextBackground }) {
    const out = {
        left: anchor.left + (start.left - anchor.left) * ratio,
        top: anchor.top + (start.top - anchor.top) * ratio,
    };
    const isText = start.type === 'textbox';
    const isImage = start.type === 'image';

    if (isText) {
        // Texts keep scale 1: the size lives in fontSize + the wrap width.
        out.fontSize = floor2(start.fontSize * ratio);
        out.width = start.width * ratio;
        ['listIndent', 'listItemSpacing', 'listBlockSpacing'].forEach((key) => {
            if (isNumber(start[key])) out[key] = round2(start[key] * ratio);
        });
        if (start.textBackground) out.textBackground = scaleTextBackground(start.textBackground, ratio);
    } else {
        out.scaleX = (isNumber(start.scaleX) ? start.scaleX : 1) * ratio;
        out.scaleY = (isNumber(start.scaleY) ? start.scaleY : 1) * ratio;
    }
    // A picture's own scale carries its stroke; a text's and a shape's
    // (strokeUniform) outline does not follow the size by itself.
    if (!isImage && isNumber(start.strokeWidth) && start.strokeWidth > 0) {
        out.strokeWidth = start.strokeWidth * ratio;
        if (Array.isArray(start.strokeDashArray)) {
            out.strokeDashArray = start.strokeDashArray.map((n) => n * ratio);
        }
    }
    if (start.shadow) out.shadow = scaleShadow(start.shadow, ratio);
    if (isNumber(start.frameRadius)) out.frameRadius = round2(start.frameRadius * ratio);
    if (start.frameBorder && isNumber(start.frameBorder.width)) {
        out.frameBorder = { ...start.frameBorder, width: round2(start.frameBorder.width * ratio) };
    }
    return out;
}

/**
 * The definitions of the scaled tree. Spacing INSIDE the block scales; what
 * lies outside it (its own `spaceAfter`, the `follows` gap) stays, and so do
 * the „Uživatel může posunout" limits, which are distances on the page.
 *
 * @param {Array} starts  copies of the tree's definitions, the scaled container first
 * @returns {Array} [{id, props}]
 */
export function scaledDefinitions(starts, ratio) {
    return starts.map((def, index) => {
        const props = { maxHeight: Math.max(1, Math.round(def.maxHeight * ratio)) };
        ['gap', 'minHeight', ...(index > 0 ? ['spaceAfter'] : [])].forEach((key) => {
            if (isNumber(def[key])) props[key] = round2(def[key] * ratio);
        });
        return { id: def.id, props };
    });
}

/** Pointer → ratio: its projection onto the block's diagonal. */
export function dragRatio(pointer, anchor, corner) {
    const dx = corner.x - anchor.x;
    const dy = corner.y - anchor.y;
    const length2 = dx * dx + dy * dy;
    if (!(length2 > 0)) return 1;
    const ratio = ((pointer.x - anchor.x) * dx + (pointer.y - anchor.y) * dy) / length2;
    return Math.min(MAX_RATIO, Math.max(MIN_RATIO, ratio));
}
