/*
 * Editor — Kalendárium parts on the stage (handoff §6.2 "Moving a part", §8): E14 (part offset drag,
 * snap-back, Vrátit na původní místo) and the two frames of the 14-day layout (selection of each
 * frame, the part highlighted in both, the mirrored offset). Real pointer. Phase P4.
 * The part panels and the event-box / icon-cell bars belong to P5b (kalendarium.e2e.cjs).
 */
const assert = require('assert/strict');
const e = require('./lib/editor.cjs');

const RESET = '[data-cal-action="offset-reset"]';
const offsets = async (page, h) => (await h.state(page)).design.layout.styles.offsets;
/** `{ date: rect }` of one part in one frame of a page (default: the page on the stage). */
const partRects = (page, h, part, frame = 0, pageIndex) =>
    h.cal(
        page,
        (c, key, f, index) => {
            const out = {};
            for (const row of c.geometry(index === null ? undefined : index).frames[f].rows) {
                const found = row.parts.find((p) => p.key === key);
                if (found) out[row.date] = found.rect;
            }
            return out;
        },
        part,
        frame,
        pageIndex === undefined ? null : pageIndex,
    );

function assertShift(before, after, dx, dy, label) {
    const dates = Object.keys(before);
    assert.ok(dates.length > 0, `${label}: the part is drawn`);
    assert.deepEqual(Object.keys(after), dates, `${label}: same rows`);
    for (const date of dates) {
        assert.ok(Math.abs(after[date].x - before[date].x - dx) <= 0.051, `${label} ${date}: x moved ${after[date].x - before[date].x}, expected ${dx}`);
        assert.ok(Math.abs(after[date].y - before[date].y - dy) <= 0.051, `${label} ${date}: y moved ${after[date].y - before[date].y}, expected ${dy}`);
    }
}

const firstRect = (rects) => rects[Object.keys(rects)[0]];

/** One drawn item (a single bin, the moon…) of a part — `partRects` are unions, whose centre may lie on another icon. */
const itemRect = (page, h, part, frame = 0, nth = 0) =>
    h.cal(
        page,
        (c, key, f, n) => {
            for (const row of c.geometry().frames[f].rows) {
                const items = (row.items || []).filter((i) => i.part === key);
                if (items.length > n) return items[n].rect;
            }
            return null;
        },
        part,
        frame,
        nth,
    );

module.exports = {
    name: 'editor-parts',
    checks: ['E14', 'K26', '14-day frames'],
    async run({ page, h, check }) {
        const created = [];
        let cal = null;

        await check('E14 the part Jména dragged 3 mm to the right shifts in every row and on every week page; the hint offers Vrátit na původní místo', async () => {
            cal = await e.newCalendar(page, h);
            created.push(cal.id);
            const boxes = await e.allBoxes(page, h);
            await page.click('[data-layer="cal"]');
            await page.click('[data-part-row="name"]');
            assert.equal(await page.$(RESET), null, 'nothing to reset yet');
            const names = await partRects(page, h, 'name');
            const days = await partRects(page, h, 'day');
            const other = await h.cal(page, (c) => c.pages().filter((p) => p.kind === 'week')[9].index);
            const namesOther = await partRects(page, h, 'name', 0, other);
            const count = Object.keys(names).length;
            assert.ok(count >= 5, 'most rows of the sample week carry a name day');
            assert.equal(await page.$$eval('[data-part-box]', (n) => n.length), count, 'one highlight per drawn name');

            const from = e.centre(firstRect(names));
            await h.dragMm(page, from, { x: from.x + 3, y: from.y }, { hold: true });
            assert.deepEqual(await offsets(page, h), { name: { x: 3, y: 0 } }, 'live while the button is down');
            assertShift(names, await partRects(page, h, 'name'), 3, 0, 'mid-drag');
            const marked = await page.$$eval('[data-part-box]', (n) => n.map((x) => x.getBoundingClientRect().left));
            const first = await e.svgRectOf(page, { ...firstRect(await partRects(page, h, 'name')) });
            assert.ok(Math.abs(marked[0] - (first.x - 0.5 * (await h.cal(page, (c) => c.scale())))) <= 1, 'the highlight boxes travel with the part');
            assert.equal((await h.state(page)).canUndo, false);
            await e.release(page);

            assert.deepEqual(await offsets(page, h), { name: { x: 3, y: 0 } });
            assert.deepEqual(await e.selection(page, h), { el: 'cal', frame: 0, part: 'name' }, 'the part stays selected');
            assertShift(names, await partRects(page, h, 'name'), 3, 0, 'names');
            assertShift(days, await partRects(page, h, 'day'), 0, 0, 'weekday names stay');
            assertShift(namesOther, await partRects(page, h, 'name', 0, other), 3, 0, 'names on another week page');
            e.assertBoxes(await e.allBoxes(page, h), boxes, 'no element moved');
            assert.equal(await page.$eval('.cal-hint', (el) => el.textContent.replace(/\s+/g, ' ').trim()), 'Táhněte pro posun ve všech řádcích · Shift = jen vodorovně / svisle · Alt = bez přichytávání · Esc = zpět na celé kalendárium · Vrátit na původní místo');
            assert.equal((await h.state(page)).canUndo, true);

            await h.save(page);
            await h.reload(page);
            assert.deepEqual(await offsets(page, h), { name: { x: 3, y: 0 } }, 'after reload');
            assertShift(names, await partRects(page, h, 'name'), 3, 0, 'names after reload');

            await page.click('[data-layer="cal"]');
            await page.click('[data-part-row="name"]');
            await page.click(RESET);
            assert.deepEqual(await offsets(page, h), {}, 'Vrátit na původní místo clears the offset');
            assertShift(names, await partRects(page, h, 'name'), 0, 0, 'names restored');
            assert.equal(await page.$(RESET), null, 'the button is gone again');
            await e.pressMod(page, 'z');
            assert.deepEqual(await offsets(page, h), { name: { x: 3, y: 0 } }, 'the reset is one undo step');
            await e.pressMod(page, 'z', { shift: true });
            assert.deepEqual(await offsets(page, h), {});
        });
        if (!cal) return;

        await check('a part snaps back to its original place when dragged close to it — unless Alt is held; both axes; one undo step per drag', async () => {
            await e.restore(page, h, cal.design);
            await page.click('[data-layer="cal"]');
            await page.click('[data-part-row="day"]');
            const start = e.centre(firstRect(await partRects(page, h, 'day')));
            await h.dragMm(page, start, { x: start.x - 4, y: start.y + 1 });
            assert.deepEqual(await offsets(page, h), { day: { x: -4, y: 1 } });
            // back to 0.2 mm from the origin on both axes: snaps home, the offset disappears
            await h.dragMm(page, { x: start.x - 4, y: start.y + 1 }, { x: start.x - 0.2, y: start.y + 0.2 });
            assert.deepEqual(await offsets(page, h), {}, 'snapped back');
            assert.equal(await page.$(RESET), null);
            await e.pressMod(page, 'z');
            assert.deepEqual(await offsets(page, h), { day: { x: -4, y: 1 } }, 'undo of the second drag');
            // the same drag with Alt keeps the small offset
            await h.dragMm(page, { x: start.x - 4, y: start.y + 1 }, { x: start.x - 0.2, y: start.y + 0.2 }, { alt: true });
            assert.deepEqual(await offsets(page, h), { day: { x: -0.2, y: 0.2 } }, 'no snap-back with Alt');
            // one axis home, the other not
            await page.click(RESET);
            await h.dragMm(page, start, { x: start.x + 0.1, y: start.y - 3 });
            assert.deepEqual(await offsets(page, h), { day: { x: 0, y: -3 } });
            // Esc during the drag puts the part back
            await h.dragMm(page, { x: start.x, y: start.y - 3 }, { x: start.x + 6, y: start.y - 1 }, { hold: true });
            assert.deepEqual(await offsets(page, h), { day: { x: 6, y: -1 } });
            await page.keyboard.press('Escape');
            assert.deepEqual(await offsets(page, h), { day: { x: 0, y: -3 } });
            await page.mouse.up();
            assert.deepEqual(await e.selection(page, h), { el: 'cal', frame: 0, part: 'day' });
        });

        await check('the four number kinds move separately; arrow keys do not move a part', async () => {
            await e.restore(page, h, cal.design);
            await page.click('[data-layer="cal"]');
            await page.click('[data-part-row="numSat"]');
            const sat = await partRects(page, h, 'numSat');
            const work = await partRects(page, h, 'num');
            assert.equal(Object.keys(sat).length, 1, 'one Saturday in the sample week');
            const from = e.centre(firstRect(sat));
            await h.dragMm(page, from, { x: from.x - 5, y: from.y });
            assert.deepEqual(await offsets(page, h), { numSat: { x: -5, y: 0 } });
            assertShift(work, await partRects(page, h, 'num'), 0, 0, 'workday numbers stay');
            await page.keyboard.press('ArrowRight');
            assert.deepEqual(await offsets(page, h), { numSat: { x: -5, y: 0 } });
        });

        await check('K26 with Ikony selected a press on a bin, the moon or an icon cell moves the whole icon zone; with Odpady selected a bin drag moves the bins only', async () => {
            await e.restore(page, h, cal.design);
            const days = await h.cal(page, (c) => c.pages().find((p) => p.kind === 'week').week.days);
            const kind = (name, builtin, pos) => ({ builtin, name, on: true, place: '', mode: 'rule', weekdays: [0, 1, 2, 3, 4, 5, 6], interval: 'w', from: `${cal.design.year - 1}-12-01`, to: null, dates: [], pos });
            await page.waitForNetworkIdle({ idleTime: 200, timeout: 8000 }).catch(() => null);
            await h.seed(page, { design: { features: { ...cal.design.features, waste: true, moon: true }, step: 3 }, content: [{ c: 'wasteKinds', id: 'bio', v: kind('Bio odpad', 'bio', 0) }, { c: 'wasteKinds', id: 'plast', v: kind('Plast', 'plast', 1) }] });
            await page.waitForSelector('.cal-ws[data-cal-shown-step="3"]', { timeout: 10000 });
            assert.ok(days.length === 7);
            const boxes = await e.allBoxes(page, h);
            const bins = await partRects(page, h, 'waste');
            const moons = await partRects(page, h, 'moon');
            const nums = await partRects(page, h, 'num');
            assert.equal(Object.keys(bins).length, 7, 'a bin in every row');
            assert.ok(Object.keys(moons).length >= 1, 'the sample week has a moon phase');

            // Odpady selected: a bin drag writes offsets.waste, the moon stays
            await page.click('[data-layer="cal"]');
            await page.click('[data-part-row="waste"]');
            let from = e.centre(await itemRect(page, h, 'waste'));
            await h.dragMm(page, from, { x: from.x - 2, y: from.y + 1 });
            assert.deepEqual(await offsets(page, h), { waste: { x: -2, y: 1 } }, 'Odpady: the bins only');
            assert.deepEqual(await e.selection(page, h), { el: 'cal', frame: 0, part: 'waste' });
            assertShift(bins, await partRects(page, h, 'waste'), -2, 1, 'bins');
            assertShift(moons, await partRects(page, h, 'moon'), 0, 0, 'moon stays');
            await e.pressMod(page, 'z');
            assert.deepEqual(await offsets(page, h), {});

            // Ikony selected: a press on a bin moves offsets.icon — bins and moon follow, the block stays
            await page.click('[data-layer="cal"]');
            await page.click('[data-part-row="icon"]');
            assert.deepEqual(await e.selection(page, h), { el: 'cal', frame: 0, part: 'icon' });
            const cursorAt = async (pt) => {
                const c = await h.cal(page, (k, q) => k.toClient(q.x, q.y), pt);
                await page.mouse.move(c.x, c.y);
                return page.$eval('.cal-cv', (el) => el.style.cursor);
            };
            assert.equal(await cursorAt(from), 'grab', 'grab cursor over a bin with Ikony selected');
            assert.notEqual(await cursorAt(e.centre(firstRect(nums))), 'grab', 'no grab cursor over a number');
            await h.dragMm(page, from, { x: from.x - 3, y: from.y });
            assert.deepEqual(await offsets(page, h), { icon: { x: -3, y: 0 } }, 'Ikony: the zone');
            assert.deepEqual(await e.selection(page, h), { el: 'cal', frame: 0, part: 'icon' }, 'Ikony stays selected');
            e.assertBoxes(await e.allBoxes(page, h), boxes, 'the Kalendárium did not move');
            assertShift(bins, await partRects(page, h, 'waste'), -3, 0, 'bins follow');
            assertShift(moons, await partRects(page, h, 'moon'), -3, 0, 'moon follows');
            assertShift(nums, await partRects(page, h, 'num'), 0, 0, 'numbers stay');
            // a press on the moon and one on an icon cell move the zone further
            const moon = e.centre(await itemRect(page, h, 'moon'));
            // (2 mm: a shorter move may stay under the 3 px click threshold at a small fit scale)
            await h.dragMm(page, moon, { x: moon.x, y: moon.y - 2 });
            assert.deepEqual(await offsets(page, h), { icon: { x: -3, y: -2 } }, 'moon press');
            const cell = await h.cal(page, (c) => c.geometry().frames[0].rows[0].iconCells.slice(-1)[0] || null);
            if (cell) {
                const at = { x: cell.x + cell.w / 2, y: cell.y + cell.h / 2 };
                await h.dragMm(page, at, { x: at.x + 2, y: at.y });
                assert.deepEqual(await offsets(page, h), { icon: { x: -1, y: -2 } }, 'icon cell press');
            }
            // a moon moved on its own (the designers' calendar stores offsets.moon) travels with the zone
            await page.click('[data-part-row="moon"]');
            const moonNow = e.centre(await itemRect(page, h, 'moon'));
            await h.dragMm(page, moonNow, { x: moonNow.x + 1.5, y: moonNow.y + 0.5 });
            const own = (await offsets(page, h)).moon;
            assert.ok(own, 'the moon has its own offset');
            await page.click('[data-part-row="icon"]');
            const before = await offsets(page, h);
            const moonsBefore = await partRects(page, h, 'moon');
            const pressAt = e.centre(await itemRect(page, h, 'waste'));
            await h.dragMm(page, pressAt, { x: pressAt.x - 2, y: pressAt.y });
            const after = await offsets(page, h);
            assert.deepEqual(after.icon, { x: before.icon.x - 2, y: before.icon.y }, 'the zone moved');
            assert.deepEqual(after.moon, { x: Math.round((own.x - 2) * 10) / 10, y: own.y }, 'the own moon offset moved along');
            assertShift(moonsBefore, await partRects(page, h, 'moon'), -2, 0, 'the moved moon follows the zone');
            await e.pressMod(page, 'z');
            await e.pressMod(page, 'z');
            // Shift keeps it on one axis (K30) for parts too
            const bin = e.centre(await itemRect(page, h, 'waste'));
            await h.dragMm(page, bin, { x: bin.x + 4, y: bin.y + 1.5 }, { shift: true });
            assert.equal((await offsets(page, h)).icon.y, -2, 'Shift: y kept');
            assert.equal((await offsets(page, h)).icon.x, cell ? 3 : 1, 'Shift: x moved');
            await h.save(page);
            await h.reload(page);
            assert.ok((await offsets(page, h)).icon, 'after reload');
            assert.equal((await offsets(page, h)).waste, undefined);
        });

        await check('14 dní: each frame is selected on its own, the part is highlighted in both, an offset is mirrored in the second frame', async () => {
            const two = await e.newCalendar(page, h, { type: 'fortnight' });
            created.push(two.id);
            const boxes = await e.allBoxes(page, h);
            await e.clickMm(page, h, e.centre(boxes.cal2));
            assert.deepEqual(await e.selection(page, h), { el: 'cal', frame: 1 });
            assert.equal(await page.$eval('[data-frame-tag]', (el) => el.textContent), 'Kalendárium · 2. týden');
            e.assertRect(await e.frameRect(page), await e.svgRectOf(page, boxes.cal2), 'frame = second week');
            const dim = await page.$eval('.cal-ovl > .cal-sel.other', (el) => (el.hidden ? null : { x: el.getBoundingClientRect().left, y: el.getBoundingClientRect().top, w: el.getBoundingClientRect().width, h: el.getBoundingClientRect().height }));
            e.assertRect(dim, await e.svgRectOf(page, boxes.cal), 'the other frame gets a thin outline');
            assert.equal(await e.visibleHandles(page), 8);
            await e.clickMm(page, h, e.centre(boxes.cal));
            assert.deepEqual(await e.selection(page, h), { el: 'cal', frame: 0 });
            assert.equal(await page.$eval('[data-frame-tag]', (el) => el.textContent), 'Kalendárium · 1. týden');

            // moving and nudging one frame leaves the other alone
            await e.clickMm(page, h, e.centre(boxes.cal2));
            await page.keyboard.down('Shift');
            await page.keyboard.press('ArrowUp');
            await page.keyboard.up('Shift');
            e.assertBoxes(await e.allBoxes(page, h), e.withBoxes(boxes, { cal2: { y: 24 } }), 'only the second week moved');
            await e.pressMod(page, 'z');

            // the part: 14 highlights, in both frames
            const names1 = await partRects(page, h, 'name', 0);
            const names2 = await partRects(page, h, 'name', 1);
            const from = e.centre(firstRect(names2));
            await e.clickMm(page, h, from);
            assert.deepEqual(await e.selection(page, h), { el: 'cal', frame: 1, part: 'name' });
            assert.equal(await page.$$eval('[data-part-box]', (n) => n.length), Object.keys(names1).length + Object.keys(names2).length, 'one highlight per drawn name, in both weeks');
            assert.ok(Object.keys(names1).length >= 5 && Object.keys(names2).length >= 5);
            assert.deepEqual(await page.$$eval('[data-part-box]', (n) => [...new Set(n.map((x) => x.dataset.frame))]), ['0', '1']);
            assert.equal(await page.$eval('[data-frame-tag]', (el) => el.textContent), 'Kalendárium › Jména');
            // dragged 3 mm to the right in the mirrored second frame: stored as −3 for frame 1
            await h.dragMm(page, from, { x: from.x + 3, y: from.y + 1 });
            assert.deepEqual(await offsets(page, h), { name: { x: -3, y: 1 } });
            assertShift(names2, await partRects(page, h, 'name', 1), 3, 1, 'second week follows the pointer');
            assertShift(names1, await partRects(page, h, 'name', 0), -3, 1, 'first week mirrors it');
            // the same part dragged in the first frame
            const left = e.centre(firstRect(await partRects(page, h, 'name', 0)));
            await h.dragMm(page, left, { x: left.x + 5, y: left.y });
            assert.deepEqual(await offsets(page, h), { name: { x: 2, y: 1 } });
            assert.equal((await e.selection(page, h)).frame, 0, 'the frame that was dragged is the selected one');
            await h.save(page);
            await h.reload(page);
            assert.deepEqual(await offsets(page, h), { name: { x: 2, y: 1 } });
        });

        await check('K26 the designers\' set-up (14 days, grid 4, icons 3 mm in 2 mm cells, the moon moved on its own): Odpady selected, a bin dragged in either week writes offsets.waste', async () => {
            const two = await e.newCalendar(page, h, { type: 'fortnight' });
            created.push(two.id);
            const layout = JSON.parse(JSON.stringify((await h.state(page)).design.layout));
            Object.assign(layout.styles.cal, { iconGrid: '4', iconSize: 3, iconCellW: 2 });
            layout.styles.icons.order = ['waste', 'moon'];
            layout.styles.offsets = { moon: { x: 1.1, y: -1.2 } };
            const kind = (name, builtin, pos) => ({ builtin, name, on: true, place: '', mode: 'rule', weekdays: [0, 1, 2, 3, 4, 5, 6], interval: 'w', from: `${two.design.year - 1}-12-01`, to: null, dates: [], pos });
            await page.waitForNetworkIdle({ idleTime: 200, timeout: 8000 }).catch(() => null);
            await h.seed(page, { design: { layout, features: { ...two.design.features, waste: true, moon: true }, step: 3 }, content: [{ c: 'wasteKinds', id: 'bio', v: kind('Bio odpad', 'bio', 0) }, { c: 'wasteKinds', id: 'plast', v: kind('Plast', 'plast', 1) }, { c: 'wasteKinds', id: 'papir', v: kind('Papír', 'papir', 2) }] });
            await page.waitForSelector('.cal-ws[data-cal-shown-step="3"]', { timeout: 10000 });
            const bins2 = await partRects(page, h, 'waste', 1);
            assert.equal(Object.keys(bins2).length, 7, 'bins in the second week');
            await page.click('[data-layer="cal"]');
            await page.click('[data-part-row="waste"]');
            const bin = e.centre(await itemRect(page, h, 'waste', 1));
            // 3 mm: a 14-day page is small on the stage, a shorter move may stay under the 3 px click threshold
            await h.dragMm(page, bin, { x: bin.x + 3, y: bin.y + 1 });
            const mirrored = await h.cal(page, (c) => Boolean(c.geometry().frames[1].mirrored));
            assert.deepEqual(await offsets(page, h), { moon: { x: 1.1, y: -1.2 }, waste: { x: mirrored ? -3 : 3, y: 1 } }, 'a bin in the second week: offsets.waste in flow terms, the moon untouched');
            const left = e.centre(await itemRect(page, h, 'waste', 0));
            await h.dragMm(page, left, { x: left.x + 3, y: left.y });
            assert.deepEqual((await offsets(page, h)).waste, { x: mirrored ? 0 : 6, y: 1 }, 'and in the first week');
            assert.deepEqual(await e.selection(page, h), { el: 'cal', frame: 0, part: 'waste' });
            // Ikony: the whole zone, the own moon offset along
            await page.click('[data-part-row="icon"]');
            // a middle bin: at the fit scale of a 14-day page the bars at the zone's edges
            // (`[data-iconcell-bar]`, they resize the cells) lie over the outer bins
            const grab = e.centre(await itemRect(page, h, 'waste', 0, 1));
            await h.dragMm(page, grab, { x: grab.x - 3, y: grab.y });
            const after = await offsets(page, h);
            assert.deepEqual(after.icon, { x: -3, y: 0 });
            assert.deepEqual(after.moon, { x: -1.9, y: -1.2 }, 'the moon keeps its place in the zone');
            assert.deepEqual(after.waste, { x: mirrored ? -3 : 3, y: 1 }, 'the bins too');
        });

        for (const id of created) await h.deleteCalendar(page, id);
    },
};
