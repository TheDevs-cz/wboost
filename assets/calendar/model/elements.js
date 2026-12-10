// Element / part vocabulary and visibility rules (architecture §A.1, §B.5, §D.2).
// Own layers (`u:<id>`, model/layers.js) are elements too: one box, one row, one entry in `order`.

import { isLayerKey, layerIdOf, layerLabel, layerOnPage } from './layers.js';

export const ELEMENTS = Object.freeze([
    { key: 'photo', label: 'Fotografie', icon: 'image', hideable: false, hasBox: true },
    { key: 'cap', label: 'Popisek fotografie', icon: 'type', hideable: true, hasBox: true },
    { key: 'logo', label: 'Logo', icon: 'star', hideable: true, hasBox: true },
    { key: 'cal', label: 'Kalendárium', icon: 'calendar', hideable: false, hasBox: true },
    { key: 'month', label: 'Měsíc', icon: 'type', hideable: true, hasBox: true },
    { key: 'wk', label: 'Číslo týdne', icon: 'type', hideable: true, hasBox: true },
    { key: 'head', label: 'Hlavička', icon: 'layers', hideable: false, hasBox: true },
    { key: 'qr', label: 'QR kód', icon: 'grid', hideable: true, hasBox: true },
    { key: 'bg', label: 'Pozadí', icon: 'image', hideable: false, hasBox: false },
]);

export const ELEMENT_KEYS = Object.freeze(ELEMENTS.map((e) => e.key));
export const BOX_KEYS = Object.freeze(['photo', 'cap', 'logo', 'head', 'month', 'month2', 'cal', 'cal2', 'wk', 'wk2', 'qr']);
/**
 * Second frames of a 14-day layout: box key → the box key of the first frame. The element of both
 * frames is the first key (`cal`, `month`, `wk`); the two frames share every style, the second one
 * is drawn horizontally mirrored (`flipRowStyles`, `frameAlign`).
 */
export const SECOND_FRAMES = Object.freeze({ cal2: 'cal', month2: 'month', wk2: 'wk' });
/** Elements that have one frame per week column on a 14-day page. */
export const FRAMED_ELEMENTS = Object.freeze(Object.values(SECOND_FRAMES));
/** Names of the two frames in the UI (selection tag, „Pozice a velikost“). */
export const FRAME_LABELS = Object.freeze(['1. týden', '2. týden']);
/**
 * Box keys that may carry `hidden` (cap's visibility is `features.captions`). A second frame never
 * carries it: the eye of Měsíc / Číslo týdne is the flag of the first frame and hides both.
 */
export const HIDEABLE_BOXES = Object.freeze(['logo', 'month', 'wk', 'qr']);
export const DEFAULT_ORDER = Object.freeze(['qr', 'logo', 'cap', 'wk', 'month', 'head', 'cal', 'photo']);

export const PARTS = Object.freeze([
    { key: 'num', label: 'Číslo — pracovní dny', group: 'Číslo dne' },
    { key: 'numSat', label: 'Číslo — sobota', group: 'Číslo dne' },
    { key: 'numSun', label: 'Číslo — neděle', group: 'Číslo dne' },
    { key: 'numHol', label: 'Číslo — svátky', group: 'Číslo dne' },
    // „Pozadí čísel“ (K5c): the band behind the number column — a part of its own, selectable on the
    // stage and listed even while the band is off (its panel switches it on); no text style, no offset
    { key: 'numBg', label: 'Pozadí čísel', band: true },
    { key: 'day', label: 'Den v týdnu' },
    { key: 'name', label: 'Jména' },
    { key: 'hol', label: 'Svátek' },
    { key: 'line', label: 'Linky' },
    { key: 'moon', label: 'Fáze měsíce' },
    { key: 'time', label: 'Změna času' },
    { key: 'ev', label: 'Akce' },
    { key: 'shift', label: 'Šichtovnice' },
    { key: 'waste', label: 'Odpady' },
    { key: 'icon', label: 'Ikony' },
]);

export const PART_KEYS = Object.freeze(PARTS.map((p) => p.key));

export const ICON_CATEGORIES = Object.freeze([
    { key: 'waste', label: 'Odpady', feature: 'waste' },
    { key: 'moon', label: 'Fáze měsíce', feature: 'moon' },
    { key: 'ev', label: 'Akce', feature: 'events' },
    { key: 'time', label: 'Změna času', feature: 'timeChange' },
    { key: 'season', label: 'Změna ročního období', feature: 'seasons' },
]);

/** The name of an element; an own layer's (`u:<id>`) needs the layout it lives in. */
export function elementLabel(key, layout) {
    if (isLayerKey(key)) return layerLabel(layout, key);
    const found = ELEMENTS.find((e) => e.key === key);
    return found ? found.label : key;
}

export function partLabel(key) {
    const found = PARTS.find((p) => p.key === key);
    return found ? found.label : key;
}

export function boxKeysOf(elementKey, design) {
    if (elementKey === 'bg') return [];
    if (isLayerKey(elementKey)) return [elementKey];
    if (FRAMED_ELEMENTS.includes(elementKey) && design && design.type === 'fortnight') return [elementKey, `${elementKey}2`];
    return [elementKey];
}

export function elementOfBox(boxKey) {
    return SECOND_FRAMES[boxKey] || boxKey;
}

/**
 * Is the element locked (K29, `boxes[<first key>].locked` — every built-in element and own layer;
 * a second frame follows its first)? Locked = the stage ignores it (click-through, no handles, no
 * drag / nudge / Delete key, never a follower of „Propojit prvky“, still a snap target); Vrstvy and
 * the properties panel still work. Takes an element key or any box key.
 */
export function isLocked(design, key) {
    const boxes = (design.layout && design.layout.boxes) || {};
    const box = boxes[elementOfBox(key)];
    return Boolean(box && box.locked);
}

/** 0 for a first (or only) frame, 1 for a second frame. */
export function frameOfBox(boxKey) {
    return SECOND_FRAMES[boxKey] ? 1 : 0;
}

/** Horizontal alignment of a frame: the second frame mirrors the stored one (`middle` stays). */
export function frameAlign(align, frame) {
    if (frame !== 1) return align;
    return align === 'start' ? 'end' : align === 'end' ? 'start' : align;
}

/**
 * Is the element drawn? With `page` (a page of `buildPages`, K20 P2) on THAT page: an own layer
 * only within its page set, a built-in element only on week pages (the cover, back and special
 * pages are drawn by render/special.js — there only Pozadí and own layers exist for the editor).
 */
export function isElementVisible(design, elementKey, page = null) {
    if (page) {
        if (isLayerKey(elementKey)) {
            const layers = design.layout && design.layout.layers;
            if (!layers || !layerOnPage(layers[layerIdOf(elementKey)], page)) return false;
        } else if (page.kind !== 'week' && elementKey !== 'bg') return false;
    }
    const features = design.features || {};
    const boxes = (design.layout && design.layout.boxes) || {};
    const hidden = (k) => Boolean(boxes[k] && boxes[k].hidden);
    switch (elementKey) {
        case 'photo':
        case 'cal':
        case 'head':
        case 'bg':
            return true;
        case 'cap':
            return Boolean(features.captions);
        case 'logo':
        case 'month':
            return !hidden(elementKey);
        case 'wk':
            return Boolean(features.weekNumbers) && !hidden('wk');
        case 'qr':
            return Boolean(features.qr) && !hidden('qr');
        default: {
            // an own layer: it exists and its eye is open (the page it is on is the renderer's business)
            const layers = design.layout && design.layout.layers;
            const id = layerIdOf(elementKey);
            return Boolean(id !== null && layers && layers[id] && boxes[elementKey]) && !hidden(elementKey);
        }
    }
}

/**
 * Box keys of the drawn elements, in BOX_KEYS order (second frames with their first one on a
 * fortnight), then the visible own layers in stacking order — the snap targets.
 */
export function visibleBoxKeys(design, page = null) {
    return [...linkBoxKeys(design, page), ...((design.layout && design.layout.order) || []).filter((k) => isLayerKey(k) && isElementVisible(design, k, page))];
}

/**
 * The visible built-in boxes — what Propojit prvky may take along. Own layers never link, neither
 * as the resized box nor as a follower: they are decoration (a frame round the photo must not drag
 * the photo).
 */
export function linkBoxKeys(design, page = null) {
    const boxes = (design.layout && design.layout.boxes) || {};
    if (page && page.kind !== 'week') return [];
    return BOX_KEYS.filter((k) => {
        if (!boxes[k]) return false;
        if (SECOND_FRAMES[k] && design.type !== 'fortnight') return false;
        return isElementVisible(design, elementOfBox(k));
    });
}

/**
 * The boxes „Propojit prvky“ may take along when `key` is resized: `linkBoxKeys` without the locked
 * elements (K29 — a locked element is never a follower); the resized element's own frames stay.
 */
export function linkKeysFor(design, page, key) {
    const own = elementOfBox(key);
    return linkBoxKeys(design, page).filter((k) => elementOfBox(k) === own || !isLocked(design, k));
}

export function availableParts(design) {
    const f = design.features || {};
    const out = ['num', 'numSat', 'numSun', 'numHol', 'numBg', 'day', 'name', 'hol', 'line'];
    if (f.moon) out.push('moon');
    if (f.timeChange || f.seasons) out.push('time');
    if (f.events) out.push('ev');
    if (f.shifts) out.push('shift');
    if (f.waste) out.push('waste');
    out.push('icon');
    return out;
}

function iconOrder(design) {
    const styles = design.layout && design.layout.styles;
    return styles && styles.icons && Array.isArray(styles.icons.order) ? styles.icons.order : [];
}

function categoryOn(design, key) {
    const cat = ICON_CATEGORIES.find((c) => c.key === key);
    return Boolean(cat && design.features && design.features[cat.feature]);
}

/** `styles.icons.order` filtered by the step-1 features. */
export function activeIconCategories(design) {
    return iconOrder(design).filter((k) => categoryOn(design, k));
}

/** Categories that are enabled in step 1 and not yet in the icon list. */
export function addableIconCategories(design) {
    const order = iconOrder(design);
    return ICON_CATEGORIES.map((c) => c.key).filter((k) => categoryOn(design, k) && !order.includes(k));
}
