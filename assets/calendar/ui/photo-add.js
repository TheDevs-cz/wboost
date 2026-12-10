// A click on the empty photo box of a page adds a photo (feedback K32, decision D6). Used by
// step 5 (`ui/step5-overlay.js`, the drag surface over the photo frame and a surface over the photo
// of the cover / intro / contacts page) and step 4 (`ui/step4.js`, an overlay over the page in the
// middle). Not step 3 — there a click selects the style element.
//
//   `emptyPhoto(ctx, page)`  `{ box, kind: 'week' | 'content', key }` when the page shows an EMPTY
//                            photo box — a week page with the photo element on and no photo, or a
//                            cover / intro / contacts page whose layout has a photo and no photo
//                            is set (box: `specialPhotoBox`) — else `null`. Box in mm, bleed part
//                            included; the caller clips it to what it draws.
//   `bindPhotoAdd(el, ctx, { page })`
//       makes `el` the button of the empty box while `emptyPhoto` says so (`page()` = the shown
//       page): `role="button"`, `tabindex`, aria-label „Přidat fotku“, `.cal-padd` on el; a click /
//       Enter / Space opens the choice — the designer with the project's gallery gets a two-item
//       menu „Nahrát z počítače“ / „Z galerie“ (popover `[data-cal-popover="photo-add"]`, options
//       `[data-photo-add="file|gallery"]`), everyone else the file picker directly; a picture file
//       dropped on it is uploaded too (`.drop` while one hovers). Returns `{ sync(), destroy() }` —
//       `sync()` after every re-render (the box may have been filled or emptied).
//   `addPhotoFile(ctx, page, file)` / `addPhotoFromGallery(ctx, page)` — the two ways in; a week
//       photo goes through `setPagePhoto` (centred at 100 %, an empty caption starts from the file
//       name, K18), a content photo is written into `pageContent.<key>.photo` like the photo field
//       of `ui/pagecontent.js`.
//   Files: `ui/photo-files.js` (JPG, PNG, WebP and HEIC / HEIF / AVIF, by type or extension).
//
// Who may: both roles, whatever „Kdo doplní fotky“ says (D6 — the setting is the empty box's text
// and the client's to-do, it blocks nobody).

import { pageContentOf } from '../model/content.js';
import { isElementVisible } from '../model/elements.js';
import { cropItem } from '../model/photo-crop.js';
import { specialPhotoBox } from '../render/special.js';
import { h, icon } from './dom.js';
import { hasGallery, pickGalleryAsset } from './gallery-pick.js';
import { contentKey } from './pagecontent.js';
import { PHOTO_ACCEPT, PHOTO_FORMAT_MESSAGE, isPhotoFile } from './photo-files.js';
import { closePopover, openPopover } from './popover.js';
import { setPagePhoto, uploadAsset } from './tools/photos.js';

export function emptyPhoto(ctx, page) {
    const { doc } = ctx.store.getState();
    if (!page || !doc.design.layout) return null;
    if (page.kind === 'week') {
        if (!isElementVisible(doc.design, 'photo') || doc.content.pagePhotos[page.key]) return null;
        return { box: doc.design.layout.boxes.photo, kind: 'week', key: page.key };
    }
    const key = contentKey(page);
    const box = key ? specialPhotoBox(doc, page) : null;
    if (!box || pageContentOf(doc.content, key).photo) return null;
    return { box, kind: 'content', key };
}

/** Puts an uploaded / picked asset into the photo box of the page (found again by its key). */
function place(ctx, page, info) {
    const { store } = ctx;
    // the page may have moved while the file uploaded
    const current = store.pages().find((p) => p.key === page.key) || null;
    if (!current || !info) return false;
    if (current.kind === 'week') {
        setPagePhoto(ctx, current, info);
        return true;
    }
    const key = contentKey(current);
    if (!key) return false;
    store.putItem('pageContent', key, { ...pageContentOf(store.getState().doc.content, key), photo: cropItem(info.id, null) }, current.title);
    return true;
}

export async function addPhotoFile(ctx, page, file) {
    if (!file || !page) return false;
    if (!isPhotoFile(file)) {
        ctx.toast(PHOTO_FORMAT_MESSAGE, true);
        return false;
    }
    if (ctx.env.maxFileSize && file.size > ctx.env.maxFileSize) {
        ctx.toast('Soubor je větší než 10 MB.', true);
        return false;
    }
    const info = await uploadAsset(ctx, file, 'photo');
    return place(ctx, page, info);
}

export async function addPhotoFromGallery(ctx, page) {
    const info = await pickGalleryAsset(ctx, 'photo');
    return info ? place(ctx, page, info) : false;
}

/** A one-off file picker (outside `el`, so its click does not bubble back into the box). */
function pickFile(onFile) {
    const input = h('input', { type: 'file', class: 'sr', accept: PHOTO_ACCEPT, 'data-photo-add-input': true });
    document.body.append(input);
    input.addEventListener('change', () => {
        const file = input.files && input.files[0];
        input.remove();
        if (file) onFile(file);
    });
    input.addEventListener('cancel', () => input.remove());
    input.click();
}

export function bindPhotoAdd(el, ctx, { page }) {
    let busy = false;
    let active = false;

    const run = async (work) => {
        if (busy) return;
        busy = true;
        el.classList.add('busy');
        el.setAttribute('aria-busy', 'true');
        try {
            await work();
        } finally {
            busy = false;
            el.classList.remove('busy');
            el.removeAttribute('aria-busy');
            sync();
        }
    };
    const fromFile = (file) => {
        const shown = page();
        run(() => addPhotoFile(ctx, shown, file));
    };
    const fromGallery = () => {
        const shown = page();
        run(() => addPhotoFromGallery(ctx, shown));
    };

    function choose() {
        if (!active || busy) return;
        // the client (and a page without the gallery modal): the file picker directly
        if (ctx.env.mode !== 'designer' || !hasGallery()) {
            pickFile(fromFile);
            return;
        }
        let pop = null;
        const option = (key, glyph, label, sub, onPick) =>
            h(
                'button',
                {
                    type: 'button',
                    'data-photo-add': key,
                    onClick: () => {
                        pop.close();
                        onPick();
                    },
                },
                icon(glyph, 's20'),
                h('b', null, label),
                h('span', { class: 'cap' }, sub),
            );
        pop = openPopover({
            kind: 'photo-add',
            title: 'Přidat fotku',
            body: h(
                'div',
                { class: 'cal-pop-form' },
                h('div', { class: 'cal-5ch', style: { gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' } }, option('file', 'upload', 'Nahrát z počítače', 'JPG, PNG, WebP, HEIC', () => pickFile(fromFile)), option('gallery', 'image-search', 'Z galerie', 'fotky projektu', fromGallery)),
            ),
            anchor: el,
            closeLabel: 'Zavřít',
            returnFocus: () => (active ? el : null),
        });
    }

    const onClick = (event) => {
        if (!active || event.button !== 0) return;
        event.preventDefault();
        choose();
    };
    const onKey = (event) => {
        if (!active || (event.key !== 'Enter' && event.key !== ' ')) return;
        event.preventDefault();
        choose();
    };
    const hasFiles = (event) => Boolean(event.dataTransfer && [...(event.dataTransfer.types || [])].includes('Files'));
    const onDragOver = (event) => {
        if (!active || busy || !hasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        el.classList.add('drop');
    };
    const onDragLeave = () => el.classList.remove('drop');
    const onDrop = (event) => {
        el.classList.remove('drop');
        if (!active || busy || !hasFiles(event)) return;
        event.preventDefault();
        const file = event.dataTransfer.files && event.dataTransfer.files[0];
        if (file) fromFile(file);
    };

    el.addEventListener('click', onClick);
    el.addEventListener('keydown', onKey);
    el.addEventListener('dragover', onDragOver);
    el.addEventListener('dragleave', onDragLeave);
    el.addEventListener('drop', onDrop);

    function sync() {
        const target = emptyPhoto(ctx, page());
        const was = active;
        active = Boolean(target);
        el.classList.toggle('cal-padd', active);
        if (active) {
            el.setAttribute('role', 'button');
            el.setAttribute('tabindex', '0');
            el.setAttribute('aria-label', 'Přidat fotku');
            el.setAttribute('title', 'Přidat fotku — klikněte, nebo sem přetáhněte soubor');
            el.dataset.photoAddTarget = target.kind;
        } else if (was) {
            if (el.contains(document.activeElement)) el.blur();
            for (const name of ['role', 'tabindex', 'aria-label', 'title', 'data-photo-add-target']) el.removeAttribute(name);
        }
    }
    sync();

    return {
        sync,
        destroy() {
            el.removeEventListener('click', onClick);
            el.removeEventListener('keydown', onKey);
            el.removeEventListener('dragover', onDragOver);
            el.removeEventListener('dragleave', onDragLeave);
            el.removeEventListener('drop', onDrop);
            if (document.querySelector('[data-cal-popover="photo-add"]')) closePopover();
        },
    };
}
