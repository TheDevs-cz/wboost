// Paging through the pages of steps 4 and 5 with the keyboard and the mouse wheel (feedback K31).
// Used by `ui/step5.js` (designer and client) and `ui/step4.js` (a numbered page in the middle).
//
// `bindPagePaging({ stage, go, to, count, wheel? }): { destroy() }`
//   stage   element the wheel pages over (the page and the room around it)
//   go      `(delta) => void` — previous / next page (clamped by the caller)
//   to      `(index) => void` — a page by its index (Home / End)
//   count   `() => number` — the number of pages
//   wheel   `() => boolean` — whether the wheel pages right now (default: on wide screens only;
//           at ≤ 960 px the page scrolls with the document and the wheel must scroll it)
//
// Keys (on `window`): ← previous, → next — no modifier; PageUp / PageDown / Home / End (previous,
// next, first, last) only where the wheel pages too (elsewhere they scroll, as in any document).
// Ignored while typing (`input, select, textarea, contenteditable`, sliders, menus), while a
// popover or the photo editor (`.cal-pop`, except the read-only warning explanation) or a dialog is
// open, or the inline photo editor of a content photo (`.cal-pe-inline`) — paging would close them
// and drop a draft — and for an event someone already handled.
//
// Wheel: one page per gesture. The delta of a gesture is summed; at `STEP` px it pages once and
// the gesture is spent until the wheel has been quiet for `QUIET` ms (trackpads fire dozens of
// events per swipe, momentum included). Ctrl + wheel (pinch zoom) and a wheel with a button held
// (a photo being dragged) are left alone. The listener is non-passive only on `stage`.

const STACKED = '(max-width: 960px)';
const STEP = 40;
const QUIET = 250;
const LINE = 16;

const ARROWS = { ArrowLeft: -1, ArrowRight: 1 };
const SCROLL_KEYS = { PageUp: -1, PageDown: 1 };

function typing(target) {
    return Boolean(target && target.closest && target.closest('input, select, textarea, [contenteditable=""], [contenteditable="true"], [role="slider"], [role="menu"], [role="listbox"]'));
}

/** A floating editor or a dialog is open: the input belongs to it. */
export function pagingBlocked() {
    return Boolean(document.querySelector('.cal-pop:not([data-cal-popover="warning"]), .cal-pe-inline, .modal.show, dialog[open], [role="menu"]:not([hidden])'));
}

export function bindPagePaging({ stage, go, to, count, wheel = () => !window.matchMedia(STACKED).matches }) {
    function onKeyDown(event) {
        if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
        if (typing(event.target) || pagingBlocked()) return;
        const key = event.key;
        if (key in ARROWS) go(ARROWS[key]);
        // the keys that scroll a document page through only where the wheel does: on a phone and
        // on a zoomed page they keep scrolling
        else if (!wheel()) return;
        else if (key in SCROLL_KEYS) go(SCROLL_KEYS[key]);
        else if (key === 'Home') to(0);
        else if (key === 'End') to(Math.max(0, count() - 1));
        else return;
        event.preventDefault();
    }

    let sum = 0;
    let spent = false;
    let quiet = 0;
    function onWheel(event) {
        if (event.defaultPrevented || event.ctrlKey || event.buttons !== 0 || !wheel() || pagingBlocked()) return;
        const unit = event.deltaMode === 1 ? LINE : event.deltaMode === 2 ? window.innerHeight : 1;
        const delta = (Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY) * unit;
        event.preventDefault();
        clearTimeout(quiet);
        quiet = setTimeout(() => {
            sum = 0;
            spent = false;
        }, QUIET);
        if (spent) return;
        // a change of direction starts the sum again
        sum = Math.sign(sum) === Math.sign(delta) ? sum + delta : delta;
        if (Math.abs(sum) < STEP) return;
        spent = true;
        go(sum > 0 ? 1 : -1);
    }

    window.addEventListener('keydown', onKeyDown);
    stage.addEventListener('wheel', onWheel, { passive: false });
    return {
        destroy() {
            clearTimeout(quiet);
            window.removeEventListener('keydown', onKeyDown);
            stage.removeEventListener('wheel', onWheel);
        },
    };
}
