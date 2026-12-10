// Week-photo captions up to 500 characters (feedback K33, decision D7): line breaks, the fit into
// the designer's box (type down to 62 %, then „…“), the hugging plate and the warning.
import assert from 'node:assert/strict';
import { layoutOpts, makeDoc } from '../helpers.mjs';

const LONG = 'Vystoupení dětí z mateřské školy ke Dni matek v sále kulturního domu, foto Jana Nováková. '.repeat(5).trim();

export default async function (t, load) {
    const { placeCaption, CAPTION_MIN_SCALE } = await load('render/caption.js');
    const { wrapParagraphs, wrapText, createEstimatorMeasurer } = await load('render/measure.js');
    const { renderPage } = await load('render/page.js');
    const { pageWarnings } = await load('render/warnings.js');
    const { describeWarning } = await load('render/warning-text.js');
    const { buildPages, weekPages } = await load('generate/pages.js');
    const { ptToMm } = await load('model/defaults.js');
    const measurer = createEstimatorMeasurer();
    const opts = await layoutOpts(load);
    const font = { family: 'Outfit', weight: 400, sizeMm: 3 };

    const docWith = async (text, styles) =>
        makeDoc(load, {
            features: { captions: true },
            content: text === null ? {} : { pageCaptions: { pre: { text } } },
            styles: (l) => {
                if (styles) styles(l);
            },
        });
    const capGroup = (svg) => {
        const i = svg.indexOf('<g data-el="cap">');
        return svg.slice(i, svg.indexOf('</g>', i) + 4);
    };
    const texts = (svg) => [...capGroup(svg).matchAll(/<text[^>]*font-size="([^"]+)"[^>]*>([^<]*)<\/text>/g)].map((m) => ({ size: Number(m[1]), text: m[2] }));
    const plate = (svg) => {
        const m = capGroup(svg).match(/<rect x="([^"]+)" y="([^"]+)" width="([^"]+)" height="([^"]+)"/);
        return m ? { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) } : null;
    };

    t.test('wrapParagraphs: a typed line break is a line break, an empty line stays; no break = wrapText', () => {
        const text = 'Kostel sv. Jiří na návsi v zimě, pohled od školy směrem k faře';
        assert.deepEqual(wrapParagraphs(text, 40, font, measurer), wrapText(text, 40, font, measurer));
        assert.deepEqual(wrapParagraphs('Zámek\nfoto J. Novák', 200, font, measurer), ['Zámek', 'foto J. Novák']);
        assert.deepEqual(wrapParagraphs('a\r\n\r\nb', 200, font, measurer), ['a', '', 'b']);
        assert.deepEqual(wrapParagraphs('', 200, font, measurer), []);
    });

    t.test('a caption that fits is placed exactly as before K33 (style size, the box as the plate)', async () => {
        const doc = await docWith('Zámek v zimě, foto J. Novák');
        const { cap } = doc.design.layout.boxes;
        const s = doc.design.layout.styles.cap;
        const placed = placeCaption(s, [], 'Zámek v zimě, foto J. Novák', cap, measurer);
        assert.equal(placed.fits, true);
        assert.equal(placed.cut, false);
        assert.equal(placed.font.sizeMm, ptToMm(s.size));
        assert.deepEqual(placed.lines, ['Zámek v zimě, foto J. Novák']);
        assert.equal(placed.plate, cap);
        const page = weekPages(buildPages(doc))[0];
        const svg = renderPage(doc, page, { ...opts, idPrefix: 't' });
        assert.deepEqual(texts(svg).map((x) => x.text), ['Zámek v zimě, foto J. Novák']);
        // the old formula of renderCap: middle valign, one line
        const lh = 1.2 * ptToMm(s.size);
        const y = cap.y + (cap.h - lh) / 2 + lh / 2 + 0.36 * ptToMm(s.size);
        assert.match(capGroup(svg), new RegExp(`y="${Math.round(y * 1000) / 1000}"`));
    });

    t.test('typed line breaks print as lines (they used to print as spaces)', async () => {
        const doc = await docWith('Zámek v zimě\nfoto J. Novák', (l) => {
            l.boxes.cap.h = 20;
        });
        const page = weekPages(buildPages(doc))[0];
        assert.deepEqual(texts(renderPage(doc, page, { ...opts, idPrefix: 't' })).map((x) => x.text), ['Zámek v zimě', 'foto J. Novák']);
    });

    t.test('too long for the box: the type steps down (never below 62 %), then the rest ends with „…“; it never leaves the box', async () => {
        const doc = await docWith(LONG);
        const { cap } = doc.design.layout.boxes;
        const s = doc.design.layout.styles.cap;
        const size = ptToMm(s.size);
        // a box that holds it at a smaller size
        const tall = { ...cap, h: 30 };
        const shrunk = placeCaption(s, [], LONG, tall, measurer);
        assert.equal(shrunk.fits, true);
        assert.ok(shrunk.font.sizeMm < size && shrunk.font.sizeMm >= size * CAPTION_MIN_SCALE - 1e-9, `size ${shrunk.font.sizeMm}`);
        assert.ok(shrunk.top >= tall.y - 1e-6 && shrunk.top + shrunk.lines.length * shrunk.lh <= tall.y + tall.h + 1e-6, 'inside the box');
        assert.equal(shrunk.lines.join(' '), LONG, 'nothing cut');
        // the default box (one line): the smallest size, as many lines as fit, „…“
        const cut = placeCaption(s, [], LONG, cap, measurer);
        assert.equal(cut.fits, false);
        assert.equal(cut.cut, true);
        assert.equal(cut.font.sizeMm, size * CAPTION_MIN_SCALE);
        assert.ok(cut.lines.length >= 1);
        assert.ok(cut.lines[cut.lines.length - 1].endsWith('…'));
        assert.ok(cut.top >= cap.y - 1e-6 && cut.top + cut.lines.length * cut.lh <= cap.y + cap.h + 1e-6, 'the block stays in the box');
        for (const line of cut.lines) assert.ok(measurer.width(line, cut.font) <= cap.w, `line within the width: ${line}`);
        // the rendered page agrees
        const page = weekPages(buildPages(doc))[0];
        const drawn = texts(renderPage(doc, page, { ...opts, idPrefix: 't' }));
        assert.deepEqual(
            drawn.map((x) => x.text),
            cut.lines,
        );
        assert.ok(drawn.every((x) => Math.abs(x.size - size * CAPTION_MIN_SCALE) < 1e-3));
    });

    t.test('one word wider than the box is shrunk, then cut with „…“', async () => {
        const doc = await docWith(null);
        const s = doc.design.layout.styles.cap;
        const word = 'Nejnepřezkoumatelnějšími'.repeat(4);
        const placed = placeCaption(s, [], word, { x: 0, y: 0, w: 40, h: 6 }, measurer);
        assert.equal(placed.fits, false);
        assert.equal(placed.lines.length, 1);
        assert.ok(placed.lines[0].endsWith('…'));
        assert.ok(measurer.width(placed.lines[0], placed.font) <= 40);
    });

    t.test('„Podklad podle textu“ (styles.cap.hug): the plate hugs the text at the align / valign edge, never beyond the box; off = the box', async () => {
        const hugDoc = (align, valign) =>
            docWith('Zámek v zimě', (l) => {
                l.boxes.cap.h = 20;
                l.styles.cap.hug = true;
                l.styles.cap.align = align;
                l.styles.cap.valign = valign;
                l.styles.cap.bg.colorOn = true;
            });
        assert.equal((await docWith(null)).design.layout.styles.cap.hug, false, 'default off');
        for (const [align, valign] of [['start', 'bottom'], ['end', 'top'], ['middle', 'middle']]) {
            const doc = await hugDoc(align, valign);
            const { cap } = doc.design.layout.boxes;
            const s = doc.design.layout.styles.cap;
            const placed = placeCaption(s, [], 'Zámek v zimě', cap, measurer);
            const p = placed.plate;
            assert.ok(p.w < cap.w && p.h < cap.h, 'smaller than the box');
            assert.ok(Math.abs(p.h - (placed.lh + 2 * Math.min(s.pad, Math.max(0, (cap.h - ptToMm(s.size) * 1.2) / 2)))) < 1e-9, 'one line + padding');
            if (align === 'start') assert.equal(p.x, cap.x);
            if (align === 'end') assert.ok(Math.abs(p.x + p.w - (cap.x + cap.w)) < 1e-9);
            if (valign === 'bottom') assert.ok(Math.abs(p.y + p.h - (cap.y + cap.h)) < 1e-9);
            if (valign === 'top') assert.equal(p.y, cap.y);
            const page = weekPages(buildPages(doc))[0];
            const drawn = plate(renderPage(doc, page, { ...opts, idPrefix: 't' }));
            assert.ok(drawn && Math.abs(drawn.w - p.w) < 1e-3 && Math.abs(drawn.h - p.h) < 1e-3, 'the drawn plate is the hugging one');
        }
        // a text that needs the whole box gets the whole box, no more
        const full = await docWith(LONG, (l) => {
            l.styles.cap.hug = true;
            l.styles.cap.bg.colorOn = true;
        });
        const placed = placeCaption(full.design.layout.styles.cap, [], LONG, full.design.layout.boxes.cap, measurer);
        assert.ok(placed.plate.w <= full.design.layout.boxes.cap.w + 1e-9 && placed.plate.h <= full.design.layout.boxes.cap.h + 1e-9);
    });

    t.test('warning „Popisek se do rámečku nevejde“: only when cut; facts, wording and actions (designer / client)', async () => {
        const fits = await docWith('Zámek v zimě, foto J. Novák');
        assert.deepEqual(pageWarnings(fits, weekPages(buildPages(fits))[0], opts).filter((w) => w.kind === 'caption'), []);
        const doc = await docWith(LONG);
        const page = weekPages(buildPages(doc))[0];
        const list = pageWarnings(doc, page, opts).filter((w) => w.kind === 'caption');
        assert.equal(list.length, 1);
        const { cap } = doc.design.layout.boxes;
        assert.deepEqual(list[0].target, { el: 'cap' });
        assert.deepEqual(list[0].facts, { chars: [...LONG].length, boxW: cap.w, boxH: cap.h });
        assert.match(list[0].message, /^Popisek se do rámečku nevejde\. Popisek má \d+ znaků a do rámečku [\d,]+ × [\d,]+ mm se nevejde ani zmenšeným písmem/);
        assert.match(list[0].message, /zvětšete rámeček popisku v kroku 3/);
        const designer = describeWarning(list[0]);
        assert.deepEqual(designer.actions.map((a) => a.id), ['caption', 'element']);
        assert.deepEqual(designer.actions[1].selection, { el: 'cap' });
        const client = describeWarning(list[0], { designer: false });
        assert.deepEqual(client.actions.map((a) => a.id), ['caption']);
        assert.doesNotMatch(client.hint, /kroku 3/);
        // captions off: no caption, no warning
        const off = await makeDoc(load, { features: { captions: false }, content: { pageCaptions: { pre: { text: LONG } } } });
        assert.deepEqual(pageWarnings(off, weekPages(buildPages(off))[0], opts).filter((w) => w.kind === 'caption'), []);
    });
}
