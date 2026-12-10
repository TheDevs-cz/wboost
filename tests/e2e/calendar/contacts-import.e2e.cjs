/*
 * „Důležité kontakty“ from Excel (feedback K35, docs/architecture/calendars.md § "Import from a
 * spreadsheet" → Contacts).
 *
 * Designer, step 4 page panel: „Nahrát z Excelu“ + „Stáhnout vzor“ in the contacts section; a
 * row-per-line table (kontakty-radky.xlsx) opens the review IN PLACE of the sections — „3 skupiny,
 * 9 řádků“, the cut label listed — and „Nahradit kontakty“ swaps the page's groups (the waste page's
 * texts stay), phone numbers in threes; the same file with „Přidat k současným“ has nothing to add;
 * a row-per-institution table (kontakty-instituce.csv) is recognised by its header and extends the
 * group of the same name. Step 5 „Upravit obsah stránky“ carries the same bar (Zrušit brings the
 * fields back). The client on `/k/{token}` imports too; Historie lists the groups.
 */
const assert = require('assert/strict');
const path = require('path');

const FIX = path.join(__dirname, '../../Fixtures/calendar/import');
const P = '[data-page-content="sp:contacts"]';
const R = '[data-import-review="contacts"]';

const sp = (kind, o = {}) => ({ kind, on: true, layout: 0, position: 'front', nextYear: false, name: '', asset: null, text: null, fileName: null, pos: 0, ...o });
const group = (page, heading, lines, pos) => ({ page, heading, lines: lines.map(([label, value]) => ({ label, value })), highlight: false, pos });
const contacts = (state) =>
    Object.entries(state.content.pageGroups)
        .filter(([, g]) => g.page === 'sp:contacts')
        .sort((a, b) => a[1].pos - b[1].pos)
        .map(([, g]) => [g.heading, g.highlight, g.lines.map((l) => [l.label, l.value])]);

async function showPage(page, h, key) {
    const index = (await h.cal(page, (c) => c.pages())).findIndex((p) => p.key === key);
    await page.$eval(`[data-page-thumb="${index}"]`, (el) => el.click());
    await page.waitForFunction((i) => document.querySelector(`[data-page-thumb="${i}"]`)?.getAttribute('aria-current') === 'true', {}, index);
}

async function upload(page, scope, file) {
    const input = await page.waitForSelector(`${scope} [data-import-file="contacts"]`);
    await input.uploadFile(path.join(FIX, file));
    await page.waitForSelector(`${R} [data-import-apply]`, { timeout: 20000 });
}

const text = (page, selector) => page.$eval(selector, (el) => el.textContent.replace(/\s+/g, ' ').trim());

module.exports = {
    name: 'contacts-import',
    checks: ['K35'],
    async run({ browser, page, h, check }) {
        let id = null;
        let clientUrl = null;

        await check('setup: Důležité kontakty switched on with one group of their own and a waste text block', async () => {
            id = await h.createCalendar(page);
            await h.gotoStep(page, 2);
            await page.click('button[data-preset="photoLeft"]');
            await page.waitForSelector('.cal-ws[data-cal-shown-step="3"]');
            await h.gotoStep(page, 4);
            await h.save(page);
            const s = await h.state(page);
            if (s.design.year !== 2027) throw new Error(`SKIPPED — the import fixtures are 2027 tables, this calendar is ${s.design.year}`);
            await h.seed(page, {
                design: { features: { ...s.design.features, specialPages: true } },
                content: [
                    { c: 'specialPages', id: 'contacts', v: sp('contacts', { layout: 1, pos: 0 }) },
                    { c: 'pageGroups', id: 'knihovna', v: group('sp:contacts', 'Knihovna', [['Otevřeno', 'Út 14–18']], 0) },
                    { c: 'pageGroups', id: 'dvur', v: group('sp:waste', 'Sběrný dvůr', [['', 'So 8–12']], 1) },
                ],
            });
            await h.openCalendar(page, id);
            if ((await page.$eval('.cal-ws', (el) => el.dataset.calShownStep)) !== '4') await h.gotoStep(page, 4);
            await page.waitForSelector('.cal-b5 [data-page-thumb="0"]');
            clientUrl = JSON.parse(await page.$eval('[data-calendar-workspace-target="bootstrap"]', (el) => el.textContent)).env.clientUrl;
        });
        if (!id) return;

        await check('step 4: the contacts section offers „Nahrát z Excelu“ and the vzor', async () => {
            await showPage(page, h, 'sp:contacts');
            await page.waitForSelector(`${P} [data-import-file="contacts"]`);
            assert.match(await page.$eval(`${P} [data-import-template="contacts"]`, (a) => a.href), new RegExp(`/calendar/${id}/import/template/contacts$`));
        });

        await check('step 4: a row-per-line table → review in place of the fields, „Nahradit kontakty“ swaps the groups', async () => {
            await upload(page, P, 'kontakty-radky.xlsx');
            assert.equal(await page.$eval(P, (el) => el.hidden), true, 'the fields wait under the review');
            assert.equal(await page.$eval(`${R} select[data-import-shape]`, (el) => el.value), 'lines');
            assert.deepEqual(await page.$$eval(`${R} select[data-import-col]`, (els) => els.map((el) => [el.dataset.importCol, el.value])), [['group', '0'], ['label', '1'], ['value', '2'], ['highlight', '3']]);
            assert.equal(await page.$eval(`${R} [data-import-mode] button[aria-pressed="true"]`, (el) => el.dataset.value), 'replace');
            assert.equal(await text(page, `${R} [data-import-summary] li:first-child`), '3 skupiny, 9 řádků — nahradí 1 současnou skupinu');
            assert.match(await text(page, `${R} [data-import-target="n:tisnova volani"]`), /Tísňová volání — 2 řádky · zvýrazněná/);
            assert.deepEqual(await page.$$eval(`${R} [data-import-issues="notes"] [data-import-issue]`, (els) => els.map((el) => el.dataset.importIssue)), ['9']);
            assert.equal(await text(page, `${R} [data-import-apply]`), 'Načíst 3 skupiny');
            await h.shot(page, 'k35-review-step4-1440');
            await page.click(`${R} [data-import-apply]`);
            await page.waitForFunction((sel) => !document.querySelector(sel), { timeout: 5000 }, R);
            await h.waitToast(page, /Načteno 3 skupiny, 9 řádků/);
            const s = await h.state(page);
            assert.deepEqual(contacts(s), [
                ['Obecní úřad Testov', false, [['Telefon', '558 123 456'], ['Mobil starosty', '736 123 456'], ['E-mail', 'podatelna@testov.cz'], ['Úřední hodiny', 'Po a St 8–17'], ['Infolinka', '0800 123 456']]],
                ['Tísňová volání', true, [['Hasiči', '150'], ['Záchranná služba', '155']]],
                ['Zdravotnictví', false, [['Praktický lékař MUDr. Jana Nováková, Tes', '558 765 432'], ['', 'Ordinační hodiny Po–Pá 7–11']]],
            ]);
            assert.equal(s.content.pageGroups.knihovna, undefined, 'the page\'s own group is replaced');
            assert.ok(s.content.pageGroups.dvur, 'the waste page keeps its texts');
            assert.equal(await page.$eval(P, (el) => el.hidden), false);
            assert.equal((await page.$$(`${P} [data-group]`)).length, 3);
            assert.equal(await page.$eval(`${P} [data-group] [data-line-value]`, (el) => el.value), '558 123 456', 'the first imported group is open');
            await page.waitForFunction(() => [...document.querySelectorAll('.cal-m4c svg text')].some((t) => t.textContent === 'Tísňová volání'), { timeout: 5000 });
            await h.save(page);
        });

        await check('step 4: „Přidat k současným“ — the same file adds nothing; an institution table extends the group of the same name', async () => {
            await upload(page, P, 'kontakty-radky.xlsx');
            await page.click(`${R} [data-import-mode] button[data-value="add"]`);
            assert.equal(await text(page, `${R} [data-import-summary] li:first-child`), 'Nic nového — všechny řádky už v kontaktech jsou');
            assert.equal(await page.$eval(`${R} [data-import-apply]`, (el) => el.disabled), true);
            await page.click(`${R} [data-import-cancel]`);
            await page.waitForFunction((sel) => !document.querySelector(sel), {}, R);

            await upload(page, P, 'kontakty-instituce.csv');
            assert.equal(await page.$eval(`${R} select[data-import-shape]`, (el) => el.value), 'rows');
            assert.equal(await text(page, `${R} [data-import-fields]`), 'Řádky skupiny ze sloupců: Telefon, E-mail, Adresa, Web');
            await page.click(`${R} [data-import-mode] button[data-value="add"]`);
            assert.equal(await text(page, `${R} [data-import-summary] li:first-child`), '2 nové skupiny, 1 skupina se doplní');
            assert.match(await text(page, `${R} [data-import-target="n:obecni urad testov"]`), /doplní současnou skupinu/);
            assert.equal(await text(page, `${R} [data-import-apply]`), 'Načíst 3 skupiny');
            await h.shot(page, 'k35-review-institutions');
            await page.click(`${R} [data-import-apply]`);
            await page.waitForFunction((sel) => !document.querySelector(sel), { timeout: 5000 }, R);
            const groups = contacts(await h.state(page));
            assert.deepEqual(groups.map((g) => g[0]), ['Obecní úřad Testov', 'Tísňová volání', 'Zdravotnictví', 'Pošta Testov', 'Základní škola']);
            assert.deepEqual(groups[0][2].slice(5), [['Adresa', 'Náves 1, 739 99 Testov'], ['Web', 'www.testov.cz']], 'only the lines it did not have');
            await h.save(page);
        });

        await check('390 px: the review fits the page panel', async () => {
            await page.setViewport({ width: 390, height: 844 });
            try {
                await showPage(page, h, 'sp:contacts');
                await upload(page, P, 'kontakty-instituce.csv');
                const over = await page.$eval(R, (el) => el.scrollWidth - el.clientWidth);
                assert.ok(over <= 1, `the review is ${over}px wider than its box`);
                await h.shot(page, 'k35-review-390');
                await page.click(`${R} [data-import-cancel]`);
            } finally {
                await page.setViewport({ width: 1440, height: 900 });
            }
        });

        await check('step 5: „Upravit obsah stránky“ carries the same bar; Zrušit brings the fields back', async () => {
            await h.gotoStep(page, 5);
            await showPage(page, h, 'sp:contacts');
            await page.waitForSelector('[data-cal-action="page-content"]:not([hidden])');
            await page.click('[data-cal-action="page-content"]');
            const POP = '[data-cal-popover="page-content"]';
            await page.waitForSelector(`${POP} ${P}`);
            await upload(page, POP, 'kontakty-radky.xlsx');
            assert.ok(await page.$(`${POP} ${R}`), 'the review opens inside the popover');
            await h.shot(page, 'k35-review-step5');
            await page.click(`${R} [data-import-cancel]`);
            await page.waitForFunction((sel) => !document.querySelector(sel), {}, R);
            assert.equal(await page.$eval(`${POP} ${P}`, (el) => el.hidden), false);
            await page.keyboard.press('Escape');
            assert.equal(contacts(await h.state(page)).length, 5, 'nothing written');
        });

        await check('client link: the client downloads its vzor and replaces the contacts; Historie lists them', async () => {
            const context = await browser.createBrowserContext();
            const client = await h.newPage(context);
            try {
                await client.goto(clientUrl, { waitUntil: 'networkidle2' });
                await h.waitReady(client);
                assert.equal(await h.cal(client, (c) => c.state().mode), 'client');
                if ((await client.$eval('.cal-ws', (el) => el.dataset.calShownStep)) !== '5') await h.gotoStep(client, 5);
                await showPage(client, h, 'sp:contacts');
                await client.waitForSelector('[data-cal-action="page-content"]:not([hidden])');
                await client.$eval('[data-cal-action="page-content"]', (el) => el.click());
                const POP = '[data-cal-popover="page-content"]';
                await client.waitForSelector(`${POP} ${P}`);
                assert.match(await client.$eval(`${POP} [data-import-template="contacts"]`, (a) => a.href), /\/k\/[^/]+\/import\/template\/contacts$/);
                await upload(client, POP, 'kontakty-radky.xlsx');
                assert.equal(await text(client, `${R} [data-import-summary] li:first-child`), '3 skupiny, 9 řádků — nahradí 5 současných skupin');
                await client.click(`${R} [data-import-apply]`);
                await client.waitForFunction((sel) => !document.querySelector(sel), { timeout: 5000 }, R);
                await h.save(client);
                assert.equal(contacts(await h.state(client)).length, 3);
                assert.equal(client.problems.length, 0, client.problems.join(' | '));
            } finally {
                await context.close();
            }
            const lines = h.psql(`SELECT description FROM calendar_history WHERE calendar_id = '${id}' AND author_kind = 'client' ORDER BY created_at DESC`).split('\n');
            assert.ok(lines.some((l) => /Přidal skupinu „Tísňová volání“/.test(l)), lines.slice(0, 6).join(' | '));
            assert.ok(lines.some((l) => /Odebral skupinu „Pošta Testov“/.test(l)), lines.slice(0, 6).join(' | '));
        });

        await check('cleanup', async () => {
            await h.deleteCalendar(page, id);
        });
    },
};
