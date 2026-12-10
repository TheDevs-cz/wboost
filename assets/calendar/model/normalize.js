// Normalising of stored documents and layout files (architecture §B.8).

import { DEFAULT_FEATURES, DEFAULT_PAGE, DEFAULT_PRINT, K, SCHEMA_VERSION, bleedOf, clampLimit, roundMm } from './defaults.js';
import { BOX_KEYS, DEFAULT_ORDER, HIDEABLE_BOXES, SECOND_FRAMES, frameAlign } from './elements.js';
import { COLLECTIONS, GENERATED_SPECIAL_IDS } from './content.js';
import { EFFECT_PATHS, normalizeEffects, shadowToEffects } from './effects.js';
import { defaultBoxes, defaultStyles, presetsForType } from './layouts.js';
import { defaultLayerBox, dropForeignPageKeys, isLayerKey, layerIdOf, layerKey, normalizeLayers } from './layers.js';
import { normalizeLanguages } from '../generate/languages.js';
import { adaptBoxesToBleed, clampBoxesToBounds } from '../editor/bleed.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const finite = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** Schema migration; identity for version 1. */
export function migrate(raw) {
    return raw;
}

/** Style maps whose keys are data, not schema. */
const OPEN_MAPS = ['cal.iconCells', 'waste.kinds', 'offsets'];

function mergeDefaults(defaults, stored, path) {
    if (OPEN_MAPS.includes(path)) return isObject(stored) ? clone(stored) : clone(defaults);
    if (Array.isArray(defaults)) {
        if (!Array.isArray(stored)) return clone(defaults);
        // fixed-length tuples (phases, icons) keep their length; lists (order, stops) are free
        const fixed = path === 'moon.phases' || path === 'moon.icons' || path === 'icons.season.assets';
        return fixed ? defaults.map((d, i) => (stored[i] === undefined ? d : stored[i])) : clone(stored);
    }
    if (isObject(defaults)) {
        const out = {};
        for (const [key, value] of Object.entries(defaults)) {
            const next = path ? `${path}.${key}` : key;
            out[key] = isObject(stored) && stored[key] !== undefined ? mergeDefaults(value, stored[key], next) : clone(value);
        }
        return out;
    }
    if (stored === undefined) return defaults;
    if (defaults !== null && stored !== null && typeof defaults !== typeof stored) return defaults;
    return stored;
}

const TEXT_STYLES = ['num', 'numSat', 'numSun', 'numHol', 'day', 'name', 'hol', 'ev', 'time', 'shift', 'placeText', 'month', 'wk', 'cap'];
const ALIGNS = ['start', 'middle', 'end'];
const oneOf = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

function clampFill(fill, fallback) {
    fill.colorOpacity = clampLimit('percent', fill.colorOpacity);
    fill.imageOpacity = clampLimit('percent', fill.imageOpacity);
    if (!Array.isArray(fill.gradient.stops) || fill.gradient.stops.length < 2) fill.gradient.stops = clone(fallback.gradient.stops);
    fill.gradient.stops = fill.gradient.stops.map((s) => ({
        color: typeof s.color === 'string' ? s.color : '#FFFFFF',
        opacity: clampLimit('percent', finite(s.opacity, 100)),
        pos: Math.min(100, Math.max(0, finite(s.pos, 0))),
    }));
    fill.gradient.angle = finite(fill.gradient.angle, 90);
}

function clampStyles(styles, defaults) {
    for (const key of TEXT_STYLES) styles[key].size = clampLimit('fontSize', styles[key].size);
    styles.head.text.size = clampLimit('fontSize', styles.head.text.size);
    styles.lines.width = clampLimit('lineWidth', styles.lines.width);
    styles.cal.iconSize = clampLimit('iconSize', styles.cal.iconSize);
    if (styles.cal.iconCellW !== null) styles.cal.iconCellW = Math.max(K.ICON_CELL_MIN, clampLimit('iconCellSize', styles.cal.iconCellW));
    styles.cal.iconGap = clampLimit('iconGap', styles.cal.iconGap);
    styles.cal.iconValign = oneOf(styles.cal.iconValign, ['top', 'middle', 'bottom'], defaults.cal.iconValign);
    styles.cal.iconFit = oneOf(styles.cal.iconFit, ['fixed', 'content'], defaults.cal.iconFit);
    styles.cal.bg.opacity = clampLimit('percent', styles.cal.bg.opacity);
    styles.cal.numBg.opacity = clampLimit('percent', styles.cal.numBg.opacity);
    styles.cal.numBg.grow = clampLimit('numBandGrow', styles.cal.numBg.grow);
    styles.cal.numberSide = oneOf(styles.cal.numberSide, ALIGNS, defaults.cal.numberSide);
    styles.cal.iconGrid = oneOf(styles.cal.iconGrid, ['4', '2x2', '1+2', '2+1'], defaults.cal.iconGrid);
    styles.cal.dayFormat = oneOf(styles.cal.dayFormat, ['full', 'short', 'auto'], defaults.cal.dayFormat);
    styles.moon.size = clampLimit('moonSize', styles.moon.size);
    styles.photo.border.width = clampLimit('photoBorder', styles.photo.border.width);
    styles.photo.radius = clampLimit('generic', styles.photo.radius);
    for (const path of EFFECT_PATHS) {
        const keys = path.split('.');
        const owner = keys.slice(0, -1).reduce((node, key) => node[key], styles);
        owner.effects = normalizeEffects(owner.effects);
    }
    styles.month.pad = clampLimit('pad', styles.month.pad);
    styles.cap.pad = clampLimit('pad', styles.cap.pad);
    if (styles.hol.wrapWidth !== null) styles.hol.wrapWidth = Math.max(K.HOL_WRAP_MIN, roundMm(finite(styles.hol.wrapWidth, K.HOL_WRAP_MIN)));
    if (styles.ev.box !== null) {
        const b = isObject(styles.ev.box) ? styles.ev.box : {};
        styles.ev.box = {
            x: roundMm(finite(b.x, 0)),
            y: roundMm(finite(b.y, 0)),
            w: Math.max(K.EVBOX_MIN_W, roundMm(finite(b.w, K.EVBOX_MIN_W))),
            h: Math.max(K.EVBOX_MIN_H, roundMm(finite(b.h, K.EVBOX_MIN_H))),
        };
    }
    for (const key of ['bg']) clampFill(styles[key], defaults[key]);
    clampFill(styles.head.bg, defaults.head.bg);
    clampFill(styles.month.bg, defaults.month.bg);
    clampFill(styles.cap.bg, defaults.cap.bg);
    const order = [];
    for (const k of styles.icons.order) {
        if (['waste', 'moon', 'ev', 'time', 'season'].includes(k) && !order.includes(k)) order.push(k);
    }
    styles.icons.order = order;
    const offsets = {};
    for (const [part, o] of Object.entries(styles.offsets)) {
        if (!isObject(o)) continue;
        const x = roundMm(finite(o.x, 0));
        const y = roundMm(finite(o.y, 0));
        if (x !== 0 || y !== 0) offsets[part] = { x, y };
    }
    styles.offsets = offsets;
    return styles;
}

function normalizeBox(stored, fallback, hideable, lockable) {
    const b = isObject(stored) ? stored : {};
    const out = {
        x: finite(b.x, fallback.x),
        y: finite(b.y, fallback.y),
        w: Math.max(0.1, finite(b.w, fallback.w)),
        h: Math.max(0.1, finite(b.h, fallback.h)),
    };
    if (hideable && b.hidden === true) out.hidden = true;
    if (lockable && b.locked === true) out.locked = true;
    return out;
}

const centreX = (box) => box.x + box.w / 2;

/**
 * 14-day layouts stored before Měsíc and Číslo týdne got one frame per week column (2026-11-11)
 * have `month` / `wk` only. The missing second frame is derived from the stored box `A`:
 *
 *   1. a box that crosses the vertical centre line of the page (`x < W/2 < x + w`) is first cut to
 *      its own half, `K.SECOND_FRAME_GAP` mm short of the centre line — the half that holds its
 *      centre (a tie = the left half); it never gets narrower than `K.MIN_W`
 *   2. `M` = `A` mirrored about the centre line: `x' = W − x − w`, same y / w / h
 *   3. the first week's frame is the one of `A`, `M` on the side of the first Kalendárium frame
 *      (`cal` left of `cal2` by box centres → the left one); when that is `M`, the stored box
 *      becomes the SECOND frame and the element's stored `align` is flipped (start ↔ end), so the
 *      text that was already on the page stays exactly where it was
 *   4. `hidden` and `locked` stay on the first key (the eye and the padlock of the element)
 *
 * Returns `{ first, second, flipped }` in the page's coordinates.
 */
function deriveSecondFrame(stored, boxes, page) {
    const W = page.width;
    const half = W / 2;
    let a = { x: stored.x, y: stored.y, w: stored.w, h: stored.h };
    if (a.x < half && a.x + a.w > half) {
        if (centreX(a) <= half) a.w = Math.max(K.MIN_W, half - K.SECOND_FRAME_GAP - a.x);
        else {
            const right = a.x + a.w;
            const left = Math.min(half + K.SECOND_FRAME_GAP, right - K.MIN_W);
            a = { ...a, x: left, w: right - left };
        }
    }
    a = { x: roundMm(a.x), y: a.y, w: roundMm(a.w), h: a.h };
    const m = { ...a, x: roundMm(W - a.x - a.w) };
    const firstIsLeft = !boxes.cal || !boxes.cal2 || centreX(boxes.cal) <= centreX(boxes.cal2);
    const storedIsLeft = centreX(a) <= half;
    const storedIsFirst = storedIsLeft === firstIsLeft;
    return storedIsFirst ? { first: a, second: m, flipped: false } : { first: m, second: a, flipped: true };
}

/**
 * Styles stored before the layer effects (2026-11-24) carry the photo's „Stín“ as
 * `photo.shadow { on, blur, opacity, dx, dy, color }` and no `photo.effects`: the shadow becomes the
 * first drop shadow of the list (drawing exactly what it drew). The missing key is the marker — a
 * stored `effects` is never touched. Returns a copy; nothing is written back until the layout changes.
 */
function migrateStyles(styles) {
    if (!isObject(styles) || !isObject(styles.photo)) return styles;
    if (styles.photo.effects !== undefined || styles.photo.shadow === undefined) return styles;
    const { shadow, ...photo } = styles.photo;
    return { ...styles, photo: { ...photo, effects: shadowToEffects(shadow) } };
}

export function normalizeLayout(layout, type, page, env) {
    const raw = isObject(layout) ? layout : {};
    const defaults = defaultStyles(env || {});
    const preset = type === 'fortnight' ? 'twoSided' : 'photoLeft';
    const fallbackBoxes = defaultBoxes(preset, page, 0);
    const storedBoxes = isObject(raw.boxes) ? raw.boxes : {};
    const boxes = {};
    for (const key of BOX_KEYS) {
        if (SECOND_FRAMES[key] && type !== 'fortnight') continue;
        // the padlock (K29) of an element sits on its first key, like the eye
        boxes[key] = normalizeBox(storedBoxes[key], fallbackBoxes[key] || fallbackBoxes.cal, HIDEABLE_BOXES.includes(key), !SECOND_FRAMES[key]);
    }
    // layouts from before the per-column Měsíc / Číslo týdne: derive the second frames
    const flipAlignOf = [];
    if (type === 'fortnight') {
        for (const second of ['month2', 'wk2']) {
            const first = SECOND_FRAMES[second];
            if (isObject(storedBoxes[second]) || !isObject(storedBoxes[first])) continue;
            const derived = deriveSecondFrame(boxes[first], boxes, page);
            const flags = { ...(boxes[first].hidden === true ? { hidden: true } : {}), ...(boxes[first].locked === true ? { locked: true } : {}) };
            boxes[first] = { ...derived.first, ...flags };
            boxes[second] = derived.second;
            if (derived.flipped) flipAlignOf.push(first);
        }
    }
    // own layers (model/layers.js): each id has exactly one `u:` box and one `u:` order entry
    const layers = normalizeLayers(raw.layers);
    for (const id of Object.keys(layers)) {
        const key = layerKey(id);
        boxes[key] = normalizeBox(storedBoxes[key], defaultLayerBox(layers[id].kind, page), true, true);
    }
    const order = [];
    for (const key of Array.isArray(raw.order) ? raw.order : []) {
        const known = DEFAULT_ORDER.includes(key) || (isLayerKey(key) && Object.prototype.hasOwnProperty.call(layers, layerIdOf(key)));
        if (known && !order.includes(key)) order.push(key);
    }
    // missing element keys go on top, in the default stacking order; missing layers above them
    const missing = [...Object.keys(layers).map(layerKey), ...DEFAULT_ORDER].filter((key) => !order.includes(key));
    const styles = clampStyles(mergeDefaults(defaults, isObject(raw.styles) ? migrateStyles(raw.styles) : {}, ''), defaults);
    for (const key of flipAlignOf) styles[key] = { ...styles[key], align: frameAlign(styles[key].align, 1) };
    return { v: SCHEMA_VERSION, boxes, order: [...missing, ...order], styles, layers };
}

export function normalizeContent(content) {
    const raw = isObject(content) ? content : {};
    const out = { v: SCHEMA_VERSION };
    for (const name of Object.keys(COLLECTIONS)) {
        out[name] = isObject(raw[name]) ? clone(raw[name]) : {};
    }
    return out;
}

function normalizePage(page) {
    const raw = isObject(page) ? page : {};
    const holes = isObject(raw.holes) ? raw.holes : {};
    const out = {
        width: finite(raw.width, DEFAULT_PAGE.width),
        height: finite(raw.height, DEFAULT_PAGE.height),
        bandHeight: finite(raw.bandHeight, DEFAULT_PAGE.bandHeight),
        holes: {},
    };
    for (const key of Object.keys(DEFAULT_PAGE.holes)) out.holes[key] = finite(holes[key], DEFAULT_PAGE.holes[key]);
    return out;
}

function normalizePrint(print) {
    const raw = isObject(print) ? print : {};
    return {
        bleed: typeof raw.bleed === 'boolean' ? raw.bleed : DEFAULT_PRINT.bleed,
        bleedMm: clampLimit('bleedMm', finite(raw.bleedMm, DEFAULT_PRINT.bleedMm)),
        marks: typeof raw.marks === 'boolean' ? raw.marks : DEFAULT_PRINT.marks,
    };
}

function normalizeFeatures(features) {
    const raw = isObject(features) ? features : {};
    const out = {};
    for (const key of Object.keys(DEFAULT_FEATURES)) out[key] = typeof raw[key] === 'boolean' ? raw[key] : DEFAULT_FEATURES[key];
    return out;
}

/**
 * The single entry point for a stored calendar: accepts the bootstrap `calendar` object (flat) or an
 * already normalised `Doc`, returns a fully materialised `Doc`. Pure and idempotent.
 */
export function normalizeDocument(rawCalendar, env) {
    const raw = migrate(isObject(rawCalendar) ? rawCalendar : {});
    const d = isObject(raw.design) ? raw.design : raw;
    const type = d.type === 'fortnight' ? 'fortnight' : 'week';
    const page = normalizePage(d.page);
    const hasLayout = isObject(d.layout);
    let preset = presetsForType(type).includes(d.preset) ? d.preset : null;
    if (hasLayout && preset === null) preset = presetsForType(type)[0];
    if (!hasLayout) preset = null;
    const currentYear = finite(env && env.currentYear, 0);
    const year = Number.isInteger(d.year) ? d.year : currentYear ? currentYear + 1 : new Date().getUTCFullYear() + 1;
    const step = [1, 2, 3, 4, 5].includes(d.step) ? d.step : 1;
    return {
        id: typeof raw.id === 'string' ? raw.id : '',
        revision: finite(raw.revision, 0),
        design: {
            name: typeof d.name === 'string' ? d.name : '',
            year,
            type,
            page,
            print: normalizePrint(d.print),
            features: normalizeFeatures(d.features),
            // the extra languages of the printed names (generate/languages.js), Czech implied
            languages: normalizeLanguages(d.languages),
            preset,
            layout: hasLayout ? normalizeLayout(d.layout, type, page, env) : null,
            linkElements: typeof d.linkElements === 'boolean' ? d.linkElements : true,
            step,
            finished: d.finished === true,
        },
        content: normalizeContent(raw.content),
    };
}

/** The object written by „Uložit layout do souboru“. */
export function exportLayoutFile(doc) {
    const { design } = doc;
    return {
        wboostCalendarLayout: 1,
        type: design.type,
        preset: design.preset,
        page: clone(design.page),
        bleedMm: bleedOf(design.print),
        sourceCalendar: doc.id,
        layout: clone(design.layout),
    };
}

/**
 * Parses a layout file for the given design. A file made for another page size is scaled box-wise,
 * bleed edges follow the current bleed. Styles missing in the file get neutral defaults.
 */
export function parseLayoutFile(text, design, content = null) {
    let file;
    try {
        file = JSON.parse(text);
    } catch (e) {
        return { ok: false };
    }
    if (!isObject(file) || file.wboostCalendarLayout !== 1 || file.type !== design.type) return { ok: false };
    if (!isObject(file.layout) || !isObject(file.layout.boxes) || !isObject(file.layout.styles)) return { ok: false };
    const source = isObject(file.page) ? file.page : {};
    const sourcePage = { ...design.page, width: finite(source.width, design.page.width), height: finite(source.height, design.page.height) };
    // normalised in the coordinates of the SOURCE page (a file from before the per-column Měsíc /
    // Číslo týdne gets its second frames mirrored about that page's centre line), scaled below
    // the own layers' `sp:<id>` page keys of another calendar mean nothing here (K20 P2): kept are
    // the generated pages (fixed ids) and the special pages of THIS calendar (`content`)
    const own = (content && content.specialPages) || {};
    const layout = dropForeignPageKeys(normalizeLayout(file.layout, design.type, sourcePage, { fonts: [], accent: null }), (id) => GENERATED_SPECIAL_IDS.includes(id) || Object.prototype.hasOwnProperty.call(own, id));
    const fx = design.page.width / sourcePage.width;
    const fy = design.page.height / sourcePage.height;
    const bleed = bleedOf(design.print);
    // bleed edges go back to the trim of the source page, are scaled, then follow the current bleed
    let boxes = adaptBoxesToBleed(layout.boxes, sourcePage, Math.max(0, finite(file.bleedMm, 0)), 0);
    for (const [key, b] of Object.entries(boxes)) {
        const x0 = roundMm(b.x * fx);
        const y0 = roundMm(b.y * fy);
        boxes[key] = { ...b, x: x0, y: y0, w: roundMm((b.x + b.w) * fx - x0), h: roundMm((b.y + b.h) * fy - y0) };
    }
    boxes = clampBoxesToBounds(adaptBoxesToBleed(boxes, design.page, 0, bleed), design.page, bleed);
    return { ok: true, layout: { ...layout, boxes }, sourceCalendar: typeof file.sourceCalendar === 'string' ? file.sourceCalendar : null };
}
