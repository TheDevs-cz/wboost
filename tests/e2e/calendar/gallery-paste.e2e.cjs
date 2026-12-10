/*
 * Ctrl+V / ⌘V puts a picture from the clipboard into the project gallery (feedback K27,
 * docs/architecture/gallery-and-uploads.md § "Paste from the clipboard").
 *
 * The standalone gallery page and the calendar's „Z galerie“ modal (step 5): a paste holding a
 * picture uploads it through the dropzone's own path (progress row, toast, tile), named
 * `Vlozeny-obrazek-YYYY-MM-DD-HHMMSS.png` instead of the browser's „image.png“; a real file name is
 * kept. A paste into a text field and a paste without a picture are left alone; a closed modal's
 * gallery never takes a paste.
 */
const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const PNG = fs.readFileSync(path.join(__dirname, '../../../public/email/wboost-icon.png')).toString('base64');
const PASTED = /^Vlozeny-obrazek-\d{4}-\d{2}-\d{2}-\d{6}\.png$/;

/** Dispatches a `paste` holding `name` (a PNG) and/or `text` on `selector` (default the body);
 *  returns whether a listener took it (defaultPrevented). */
function paste(page, { selector = 'body', name = 'image.png', text = null, picture = true } = {}) {
    return page.evaluate((png, selector, name, text, picture) => {
        const data = new DataTransfer();
        if (picture) {
            const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
            data.items.add(new File([bytes], name, { type: 'image/png' }));
        }
        if (text !== null) data.setData('text/plain', text);
        const event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
        document.querySelector(selector).dispatchEvent(event);
        return event.defaultPrevented;
    }, PNG, selector, name, text, picture);
}

module.exports = {
    name: 'gallery-paste',
    checks: ['K27'],
    async run({ page, h, check }) {
        const project = h.config.projectId;
        const names = () => h.psql(`SELECT original_name FROM file_upload WHERE project_id = '${project}' AND deleted_at IS NULL AND (original_name LIKE 'Vlozeny-obrazek-%' OR original_name = 'k27-schranka.png') ORDER BY uploaded_at, original_name`).split('\n').filter(Boolean);
        const cleanup = () => h.psql(`DELETE FROM file_upload WHERE project_id = '${project}' AND (original_name LIKE 'Vlozeny-obrazek-%' OR original_name = 'k27-schranka.png')`);
        let id = null;
        cleanup();

        await check('gallery page: the dropzone says Ctrl+V; a pasted picture uploads as Vlozeny-obrazek-….png', async () => {
            await page.goto(`${h.config.base}/project/${project}/gallery`, { waitUntil: 'networkidle2' });
            await page.waitForSelector('[data-controller~="gallery-uploader"]');
            const hint = await page.$eval('[data-gallery-uploader-target="dropzone"]', (el) => el.textContent.replace(/\s+/g, ' '));
            assert.match(hint, /vložte obrázek ze schránky \(Ctrl\+V \/ ⌘V\)/);
            assert.equal(await paste(page), true, 'the gallery takes the paste');
            await page.waitForFunction(() => [...document.querySelectorAll('.gallery-toast')].some((n) => /Obrázek byl nahrán/.test(n.textContent)), { timeout: 20000 });
            await page.waitForFunction(() => [...document.querySelectorAll('.gal')].some((el) => /Vlozeny-obrazek-/.test(el.textContent)), { timeout: 15000 });
            const stored = names();
            assert.equal(stored.length, 1, stored.join(', '));
            assert.match(stored[0], PASTED);
        });

        await check('gallery page: a real file name is kept; text pastes and pastes into a field are left alone', async () => {
            assert.equal(await paste(page, { name: 'k27-schranka.png' }), true);
            await page.waitForFunction(() => [...document.querySelectorAll('.gal')].some((el) => /k27-schranka/.test(el.textContent)), { timeout: 20000 });
            assert.equal(await paste(page, { picture: false, text: 'jen text' }), false, 'no picture → not taken');
            await page.waitForSelector('[data-gallery-filter-target="search"]');
            assert.equal(await paste(page, { selector: '[data-gallery-filter-target="search"]', text: 'hledat' }), false, 'a field keeps its paste');
            await h.sleep(1500);
            assert.equal(names().length, 2, names().join(', '));
        });

        await check('calendar „Z galerie“: a paste lands in the open modal\'s gallery; once closed, it takes none', async () => {
            id = await h.createCalendar(page);
            await h.gotoStep(page, 2);
            await page.click('[data-preset="photoLeft"]');
            await page.waitForSelector('.cal-ws[data-cal-shown-step="3"]');
            await h.save(page);
            // the designer places the photos — „Z galerie“ is offered only then
            const s = await h.state(page);
            const layout = { ...s.design.layout, styles: { ...s.design.layout.styles, photo: { ...s.design.layout.styles.photo, source: 'self' } } };
            await h.seed(page, { design: { layout, step: 5 } });
            await h.gotoStep(page, 5);
            const week = (await h.cal(page, (c) => c.pages())).find((p) => p.kind === 'week');
            await page.click(`[data-page-thumb="${week.index}"]`);
            await page.waitForSelector('[data-photo-gallery]', { visible: true, timeout: 5000 });
            await page.click('[data-photo-gallery]');
            await page.waitForSelector('#calScanGalleryModal.show', { timeout: 8000 });
            await page.waitForSelector('#calScanGalleryModal [data-gallery-uploader-target="dropzone"]', { timeout: 20000 });
            await h.sleep(300);
            assert.equal(await paste(page), true);
            await page.waitForFunction(() => [...document.querySelectorAll('#calScanGalleryModal .gallery-asset__select')].filter((b) => /^Vlozeny-obrazek-/.test(b.dataset.imageGalleryNameParam || '')).length === 2, { timeout: 20000 });
            assert.equal(names().filter((n) => PASTED.test(n)).length, 2);
            if (h.config.shots) await h.shot(page, 'k27-calendar-modal');

            await page.keyboard.press('Escape');
            await page.waitForFunction(() => !document.querySelector('#calScanGalleryModal.show'), { timeout: 5000 });
            assert.equal(await paste(page), false, 'a closed modal\'s gallery takes no paste');
            await h.sleep(1500);
            assert.equal(names().length, 3);
        });

        await check('cleanup', async () => {
            if (id) await h.deleteCalendar(page, id);
            cleanup();
        });
    },
};
