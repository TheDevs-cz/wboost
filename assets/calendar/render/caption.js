// Where the caption of a week photo goes (feedback K33, decision D7). Pure; shared by the renderer
// (`render/week.js` renderCap) and the page warnings (`render/warnings.js`), so the warning can never
// disagree with the picture.
//
// `placeCaption(style, fonts, text, box, measurer): CaptionPlacement`
//   style    `layout.styles.cap`; box = `layout.boxes.cap` (mm)
//   text     the caption; a typed line break (`\n`) is a line break (`wrapParagraphs`)
// returns `{ font, lines, lh, top, x, anchor, plate, fits, cut }`
//   lines    the lines to draw (the last one ends with „…“ when the text was cut)
//   font     FontSpec of the lines — the style's size, or smaller (down to `CAPTION_MIN_SCALE`)
//   top      y of the first line's box; a line's baseline is `top + i·lh + lh/2 + 0.36·size`
//   x        x of the anchor; `anchor` = 'start' | 'middle' | 'end'
//   plate    the rectangle the background is drawn into: the box, or with „Podklad podle textu“
//            (`style.hug`, background on) the text block + padding at the align / valign edge
//   fits     false when the text did not fit even at the smallest size (→ the warning `caption`)
//   cut      true when a part of the text is left out (`fits` is false then too)
//
// The rule (the same as the one-line fields of special pages): the caption fills the box the
// designer drew. It fits when its block of lines (one line always counts as fitting in height —
// the padding gives way, as it always did) is not taller than the box minus the padding and no line
// is wider than the box minus the padding. Then it is drawn exactly as before K33. Otherwise the
// type steps down to 62 % at most; what still does not fit is cut at a word and ends with „…“. It
// never spills over the box — the photo and the Kalendárium stay clean, in the PDF too.

import { K, ptToMm } from '../model/defaults.js';
import { fontSpec } from './svg.js';
import { fillIsOn } from './week-layout.js';
import { wrapParagraphs } from './measure.js';

/** The smallest the caption type may get, as a share of its style size (special pages: 62 %). */
export const CAPTION_MIN_SCALE = 0.62;
const SCALES = [1, 0.94, 0.88, 0.82, 0.76, 0.7, 0.66, CAPTION_MIN_SCALE];
const EPS = 1e-6;

export function placeCaption(style, fonts, text, box, measurer) {
    const bgOn = fillIsOn(style.bg);
    const padX = bgOn ? style.pad : K.CAP_INSET_X;
    const padY = bgOn ? Math.min(style.pad, Math.max(0, (box.h - ptToMm(style.size) * 1.2) / 2)) : K.CAP_INSET_Y;
    const maxW = Math.max(1, box.w - 2 * padX);
    const availH = box.h - 2 * padY;
    const base = fontSpec(style, fonts);
    const value = String(text || '');

    const widest = (lines, font) => lines.reduce((w, line) => Math.max(w, line ? measurer.width(line, font) : 0), 0);
    const fitsAt = (lines, font) => (lines.length <= 1 || lines.length * 1.2 * font.sizeMm <= availH + EPS) && widest(lines, font) <= maxW + EPS;

    let font = base;
    let lines = wrapParagraphs(value, maxW, font, measurer);
    let fits = fitsAt(lines, font);
    for (let i = 1; !fits && i < SCALES.length; i++) {
        font = { ...base, sizeMm: base.sizeMm * SCALES[i] };
        lines = wrapParagraphs(value, maxW, font, measurer);
        fits = fitsAt(lines, font);
    }
    let cut = false;
    if (!fits) {
        // at the smallest size: as many lines as the box holds, the last one ends with „…“
        const room = Math.max(1, Math.floor((availH + EPS) / (1.2 * font.sizeMm)));
        const more = lines.length > room;
        const kept = lines.slice(0, room);
        while (more && kept.length > 1 && kept[kept.length - 1] === '') kept.pop();
        lines = kept.map((line, i) => ((more && i === kept.length - 1) || measurer.width(line, font) > maxW + EPS ? ellipsize(line, maxW, font, measurer) : line));
        cut = true;
    }

    const lh = 1.2 * font.sizeMm;
    const blockH = lines.length * lh;
    const top = style.valign === 'top' ? box.y + padY : style.valign === 'bottom' ? box.y + box.h - padY - blockH : box.y + (box.h - blockH) / 2;
    const anchor = style.align === 'start' || style.align === 'end' ? style.align : 'middle';
    const x = anchor === 'start' ? box.x + padX : anchor === 'end' ? box.x + box.w - padX : box.x + box.w / 2;

    let plate = box;
    if (style.hug === true && bgOn && lines.length) {
        const w = Math.min(box.w, widest(lines, font) + 2 * padX);
        const h = Math.min(box.h, blockH + 2 * padY);
        plate = {
            x: anchor === 'start' ? box.x : anchor === 'end' ? box.x + box.w - w : box.x + (box.w - w) / 2,
            y: style.valign === 'top' ? box.y : style.valign === 'bottom' ? box.y + box.h - h : box.y + (box.h - h) / 2,
            w,
            h,
        };
    }
    return { font, lines, lh, top, x, anchor, plate, fits, cut };
}

/** The line cut at a word (a character when one word is all there is) so that it + „…“ fits. */
function ellipsize(line, maxW, font, measurer) {
    let text = String(line || '').trimEnd();
    const width = (t) => measurer.width(`${t}…`, font);
    while (text.includes(' ') && width(text) > maxW + EPS) text = text.slice(0, text.lastIndexOf(' ')).trimEnd();
    while (text.length > 1 && width(text) > maxW + EPS) text = text.slice(0, -1).trimEnd();
    return `${text.replace(/[\s.,;:–—-]+$/, '')}…`;
}
