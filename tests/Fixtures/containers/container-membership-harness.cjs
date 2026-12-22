/*
 * Node harness for the editor's container membership + scaling plans
 * (assets/controllers/container_membership.js, container_scale.js), used by
 * tests/Golden/ContainerMembershipTest.php to run the REAL modules.
 *
 * Input (stdin, JSON): { dir: "<assets/controllers>", op: "classify"|"add"|"scale",
 *   containers, selection?, targetId?, inputIds?, objects?, ratio?, anchor? }
 */
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const input = JSON.parse(fs.readFileSync(0, 'utf8'));

(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'membership-'));
    const load = (name) => {
        const copy = path.join(tmp, `${name}.mjs`);
        fs.copyFileSync(path.join(input.dir, `${name}.js`), copy);
        return import(pathToFileURL(copy).href);
    };
    const membership = await load('container_membership');
    const scale = await load('container_scale');
    let out;
    if (input.op === 'classify') {
        out = membership.classifyContainerSelection(input.containers, input.selection);
    } else if (input.op === 'add') {
        const ok = membership.addMembers(input.containers, input.targetId, input.inputIds);
        out = { ok, containers: input.containers };
    } else {
        const helpers = {
            scaleShadow: (v, r) => ({ ...v, blur: v.blur * r }),
            scaleTextBackground: (v, r) => ({ ...v, gap: v.gap * r }),
        };
        out = {
            objects: input.objects.map((o) => scale.scaledObject(scale.snapshotObject(o), input.ratio, input.anchor, helpers)),
            definitions: scale.scaledDefinitions(input.containers, input.ratio),
        };
    }
    fs.rmSync(tmp, { recursive: true, force: true });
    process.stdout.write(JSON.stringify(out));
})().catch((error) => {
    process.stderr.write(String(error && error.stack ? error.stack : error));
    process.exit(1);
});
