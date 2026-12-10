// The caption field of a week photo that writes as you type (feedback K33): the step-4 page panel
// („Popisek fotografie“, `ui/pagepanel.js`) and each row of „Fotky a popisky“ (`ui/tools/photos.js`).
// Step 5's caption popover has its own textarea (`ui/step5-overlay.js`, confirmed by „Uložit“).
//
// `captionField({ label, attrs, rows, onInput }): HTMLElement` — `.cal-capf` holding
//   a `<textarea>` (`el.input`; `maxlength` = `CAPTION_MAX` 500, `attrs` = its test hooks) — Enter
//   is a new line (a typed line break prints, K33), Ctrl / ⌘ + Enter leaves the field (the value is
//   already written) — and the counter `n / 500 znaků` (`[data-counter]`).
//   `el.setValue(text)` sets the value from the store (the caller skips it while the field has focus).

import { CAPTION_MAX } from '../model/photo-caption.js';
import { h } from './dom.js';

/** „Ctrl + Enter“, or „⌘ + Enter“ on a Mac. */
export const CONFIRM_KEYS = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform || navigator.userAgent || '') ? '⌘ + Enter' : 'Ctrl + Enter';

export function captionField({ label, attrs, rows = 2, onInput }) {
    const input = h('textarea', { rows: String(rows), placeholder: 'Popisek fotky', maxlength: String(CAPTION_MAX), autocomplete: 'off', 'aria-label': label, ...(attrs || {}) });
    const count = h('span', { class: 'cap cal-capc', 'data-counter': '', 'aria-live': 'polite' });
    const sync = () => {
        count.textContent = `${input.value.length} / ${CAPTION_MAX} znaků`;
    };
    input.addEventListener('input', () => {
        sync();
        if (onInput) onInput(input.value);
    });
    // an Enter typed out of habit at the end (it used to confirm) leaves no empty line in the print
    // — a tick later, and not when the focus went to this field's own replacement: a panel rebuild
    // while typing replaces the field (and may fire blur on the old one), its caret must keep a fresh
    // line break; a field removed because the user went elsewhere is still trimmed
    input.addEventListener('blur', () => {
        setTimeout(() => {
            const now = document.activeElement;
            if (now === input || (now && now.tagName === 'TEXTAREA' && now.getAttribute('aria-label') === input.getAttribute('aria-label'))) return;
            const trimmed = input.value.replace(/\s+$/, '');
            if (trimmed === input.value) return;
            input.value = trimmed;
            sync();
            if (onInput) onInput(trimmed);
        }, 0);
    });
    input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            input.blur();
        }
    });
    input.title = `Enter = nový řádek · ${CONFIRM_KEYS} = hotovo`;
    const el = h('span', { class: 'cal-capf' }, h('span', { class: 'inp sm area' }, input), count);
    el.input = input;
    el.setValue = (text) => {
        input.value = text;
        sync();
    };
    sync();
    return el;
}
