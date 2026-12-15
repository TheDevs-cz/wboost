/*
 * Node harness for the fill pages' icon placement
 * (assets/controllers/fill_icon_layout.js) — used by
 * tests/Services/SocialNetwork/FillIconLayoutTest.php.
 *
 * Input (stdin, JSON): { module, items: [{rect, box, area}], bounds, obstacles }
 * Output (stdout, JSON): [{dx, dy}] per item.
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const input = JSON.parse(fs.readFileSync(0, 'utf8'));

(async () => {
    // An ES module with a .js name and no package.json "type" here.
    const copy = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'fill-icons-')), 'fill_icon_layout.mjs');
    fs.copyFileSync(input.module, copy);
    const { placeIcons } = await import(pathToFileURL(copy).href);
    process.stdout.write(JSON.stringify(placeIcons(input.items, input.bounds, input.obstacles)));
})();
