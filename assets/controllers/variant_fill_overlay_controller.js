import { Controller } from "@hotwired/stimulus";
import { Textbox, cache, util } from "fabric";
import { makeDraggable, isDragged, resetDrag } from "./popover_drag.js";
import { fillStateHash, settleSourceFor } from "./fill_state_hash.js";
import { liveComponentFor } from "./live_component.js";
import { FillViewport } from "./fill_viewport.js";
import { FillHistory } from "./fill_history.js";
import { FillElementMove } from "./fill_element_move.js";
import { NEUTRAL_PLACEMENT } from "./image_placement.js";
import { applyPlan, canApply, inactiveIds, parseRows, plan, pristineImageState, slotIndex } from "./fill_rows.js";
import { FillRowSheet, rowGroups } from "./fill_row_sheet.js";
import { placeIcons } from "./fill_icon_layout.js";

/**
 * Click-into-preview placeholder overlay of the fill pages — the ONE editing
 * surface of both the single-variant fill page and the group fill page.
 *
 * SURFACES. The controller draws over one or more `surface` targets, each a
 * preview of one dimension carrying its own geometry (`data-canvas-width`,
 * `data-layout` = FillTextPlaceholders::layoutData()) and its own boxes. The
 * single page has exactly one (the zoomable `.fill-stage`); the group page
 * has one per member dimension, and the SAME placeholder gets a box on every
 * surface. Boxes are positioned per surface: `scale = previewWidth /
 * canvasWidth` of that surface, frames in that dimension's canvas px.
 *
 * Every text + image placeholder is drawn at its designer frame with an
 * always-visible icon cluster. Image boxes then TRACK the picked image's
 * visible bbox as the image-fill controller reports it
 * (`variant-image-fill:frame-changed` → imageFrameChanged, single page) — a
 * contain-fitted or user-moved image can sit far from its frame's corner,
 * and the icons must stay on the artwork. Icon cluster:
 *  - pencil → text: opens the floating text popover; image: opens the gallery modal;
 *  - eye    → toggles "hide this element" (only when the slot is hidable).
 * The "Oblasti k vyplnění" switch shows/hides only the dashed borders (via the
 * `fill-highlight-on` CSS class); the icon clusters stay. Only "Náhled"
 * (`fill-preview-on`) hides the icons. Both switches start off.
 *
 * POPOVERS are per INPUT, not per box: on the group page the pencil on any
 * dimension opens the one popover of that input, anchored to the box it was
 * clicked from (`_anchorBox`), and what the user types lands in every
 * dimension because there is only one mirror field per input.
 *
 * Editing writes through the mirrors without disturbing the overlay:
 *  - text value → the popover input mirrors into a `[data-text-mirror]` field
 *    via syncText (dispatch input → the page's re-render + the form POST value:
 *    a Live-bound hidden field on the single page, the form's own hidden
 *    field on the group page);
 *  - hide → toggleHide flips the controlled checkbox (`data-hide-mirror` for text,
 *    `data-image-hide` for image) and dispatches change so the page reacts.
 *
 * ONE PENCIL PER CONTAINER (container sheet, 2026-11-09). A container the
 * server marks as a sheet owner (FillContainerSheets — top-level, ≥ 2
 * editable fields) gets ONE `fill-box--container` box at the union of its
 * members' live frames, whose pencil opens the CONTAINER SHEET: the same
 * `panel` element in `fill-sheet-open` mode, showing only that container's
 * cards (by `data-inputid`) under its head + section headings, ordered with
 * CSS `order` — never moved in the DOM, so every editor keeps its one
 * instance and the mirrors / history / hash see nothing new. Member boxes
 * lose their tools; a click on one opens the sheet at that field. The sheet
 * floats beside the container box (fixed, clamped on-screen; docked to the
 * bottom on phones) and closes like a popover (×, Uložit, Ctrl/⌘+Enter,
 * Escape, a click outside).
 *
 * THE "VŠECHNA POLE" PANEL docks the popovers container (`panel` target) into
 * a modal listing every popover + image card as a stacked form — the SAME
 * editor instances (a WYSIWYG keeps its state), just laid out statically,
 * gated by the `fill-panel-open` class on the form. No second copy of any
 * field exists.
 *
 * The overlay + popovers + modals live in a `data-live-ignore` subtree on the
 * single page so a Live re-render never wipes open state. Progressive
 * enhancement: without `.fill-js` (added on connect) the popovers are a plain
 * stacked editable list.
 *
 * Enter inside a text field must NOT submit the form (that would download the
 * PNG / ZIP); only the Export button downloads. blockEnter handles that.
 *
 * CONTAINER REFLOW (live-tracking boxes). Text placeholders grouped into a
 * container by the designer reflow vertically at render time — the server PNG
 * moves them. The overlay mirrors that PER SURFACE: it measures each filled
 * text's wrapped height with an offscreen Fabric Textbox (same Fabric build +
 * break-word patch + fonts as the export render) and runs the shared
 * window.WBoostContainerLayout algorithm over that dimension's designed
 * frames, so the boxes/pencils track exactly where the render puts the
 * text. When a container's content can't fit its max height the export
 * would be rejected (API contract) — the overlay shows an inline error and
 * disables the Export button instead of letting the POST produce a broken PNG.
 *
 * USER-MOVED ELEMENTS ("Uživatel může posunout", M3). A surface carrying
 * `data-movable` (FillMovableElements rows) gets the ✥ move tool — the
 * gestures live in fill_element_move.js (`this._mover`); this controller
 * bakes the offsets (mirrors + the running drag) into its geometry exactly
 * like the render does: BEFORE the container phase A, every deep member of
 * a moved root translated (WBoostElementMove.deltas), so the boxes, the
 * reflow, the collision push and the overflow gate all follow a move live.
 * Group / document pages (M4): moves are PER SURFACE (one size / page) —
 * the mover runs scoped (its mirrors carry `data-variant-id`), each
 * surface bakes only its own offsets, and group-fill re-renders, echoes
 * and clears the ghosts of that one surface.
 *
 * REPEATABLE ROWS (container-rows P4). The page carries every row slot
 * (`max`, materialised server-side) and `data-fill-rows` on the panel
 * (FillRepeatableRows: per row the id of every role in every slot). Only the
 * ACTIVE rows (`rowCounts[<row>]`) show — boxes, sheet sections, "Všechna
 * pole" cards (`is-row-inactive`). The container sheet's "Řádek n"
 * sections carry ↑ / ↓ / − and the row ends with "+ Přidat řádek"; a "+
 * Řádek" chip sits under the last active row on the preview. Every action
 * is a slot permutation of the whole fill state (fill_rows.js) applied as
 * ONE history step (FillHistory#transact). "+" is gated by max AND by a
 * probe layout with one more row (the real measured heights; the server's
 * designed capacity is the fallback when nothing can be measured).
 */
export default class extends Controller {
    static targets = [
        "stage", "surface", "preview", "previewSource", "box", "popover", "modal", "spinner",
        "zoomLabel", "exportButton", "overflowAlert", "panel", "panelButton", "imageThumb",
        "previewButton", "fitButton", "undoButton", "redoButton",
    ];
    static values = {
        fonts: Array,
    };

    connect() {
        this._openId = null;
        this._anchorBox = null;
        this._modalTrigger = null;
        this._panelOpen = false;
        this._panelTrigger = null;
        this._sheetId = null;
        this._sheetBox = null;
        this._sheetMembers = [];
        this._previewOn = false;
        this._zoom = 1;
        this._userZoomed = false;
        this.element.classList.add("fill-js");

        // Let the user drag each text popover by its title grip (it sometimes
        // covers the text it edits). The drag flag makes _positionPopover leave
        // the manually-placed popover alone; it's reset when the popover closes.
        this.popoverTargets.forEach((popover) => {
            const handle = popover.querySelector('[data-popover-drag-handle]');
            if (handle) makeDraggable(handle, popover);
        });

        // Wrap-parity with the export render (see class docblock).
        if (window.WBoostFabricBreakWord) {
            window.WBoostFabricBreakWord.enable(Textbox);
        }
        // „Pozadí textu“: the padding / lanes are part of a text's box, so
        // the overlay's re-measured frames must include them.
        if (window.WBoostFabricTextBackground) {
            window.WBoostFabricTextBackground.enable(Textbox);
        }
        this._imageFrames = {};
        this._surfaces = this._collectSurfaces();
        this._connectRows();
        this._connectMover();
        this._loadFontsThenLayout();

        this._boundReposition = () => this.reposition();
        this._boundFit = () => this._fitToScreen();
        this._boundKeydown = (event) => this._onKeydown(event);
        this._boundOutside = (event) => this._maybeCloseOnOutside(event);
        // Remember where each press STARTED so a text-selection drag that begins
        // inside the popover but releases outside (its click lands on an outside
        // ancestor) is not mistaken for an outside click. Capture phase so we see
        // it even when openPopover stops the bubbling click.
        this._boundPointerDown = (event) => { this._pressOrigin = event.target; };

        window.addEventListener("resize", this._boundFit);
        window.addEventListener("scroll", this._boundReposition, true);
        document.addEventListener("keydown", this._boundKeydown);
        document.addEventListener("pointerdown", this._boundPointerDown, true);
        document.addEventListener("click", this._boundOutside);

        // Hide the live-preview spinner once the next server render lands
        // (single page only; the group page's previews are swapped by
        // group-fill). The signal is Live's `render:finished` hook — NOT a
        // `data-src` mutation: on the image branch the typed text usually
        // lives in an overlay slice, so the backdrop's bytes (and attribute)
        // come back identical and a morph touches nothing, and the same holds
        // for a text-only settle whose pixels did not change. Before this the
        // veil sat there until its 20 s safety net (the "stuck on the
        // spinner" report). The observers stay: the previewSource one also
        // swaps the ignored <img>, and both are the belt for a Live version
        // without the hook.
        if (this.hasPreviewSourceTarget) {
            this._applyPreviewSrc();
            this._previewObserver = new MutationObserver(() => {
                this._applyPreviewSrc();
                this._settleRendered();
            });
            this._previewObserver.observe(this.previewSourceTarget, {
                attributes: true,
                attributeFilter: ["data-src", "data-state-hash"],
            });
        }

        const backdrop = document.getElementById("variant-backdrop-source");
        if (backdrop) {
            this._backdropObserver = new MutationObserver(() => this._settleRendered());
            this._backdropObserver.observe(backdrop, {
                attributes: true,
                attributeFilter: ["data-src", "data-state-hash"],
            });
        }

        this._onRenderFinished = () => this._settleRendered();
        // A failed re-render (Live shows its own error) — nothing fresher is
        // coming, so the veil must not outlive it.
        this._onResponseError = () => this._hideSpinner();
        this._disposed = false;
        liveComponentFor(this.element).then((component) => {
            if (!component || this._disposed) return;
            this._liveComponent = component;
            component.on("render:finished", this._onRenderFinished);
            component.on("response:error", this._onResponseError);
        });

        if ("ResizeObserver" in window) {
            this._resizeObserver = new ResizeObserver(() => this._fitToScreen());
            this.previewTargets.forEach((preview) => this._resizeObserver.observe(preview));
            // A cluster changes size without a reposition(): a tool shown
            // later ("Upravit velikost a polohu", ✥ of an unhidden element),
            // the icons coming back from "Náhled". Its own shift is a
            // translate, which never resizes it — no loop.
            this._iconObserver = new ResizeObserver(() => this._separateIcons());
            this.boxTargets.forEach((box) => {
                const tools = box.querySelector(".fill-box__tools");
                if (tools) this._iconObserver.observe(tools);
            });
        }
        // A preview <img> that (re)loads changes its on-screen size only on
        // the first load, but re-fitting is cheap and keeps the boxes honest
        // on the group page, where every render swaps the src.
        this._imagePreviews = this.previewTargets.filter((preview) => preview.tagName === "IMG");
        this._imagePreviews.forEach((preview) => preview.addEventListener("load", this._boundFit));

        this._connectViewport();
        this._fitToScreen();

        // Zpět / Znovu over the whole fill state (fill_history.js).
        this._history = new FillHistory({
            root: this.element,
            readState: () => this._historyState(),
            applyState: (state) => this._applyHistoryState(state),
            onChange: (info) => this._updateHistoryButtons(info),
        });
    }

    disconnect() {
        this._disposed = true;
        if (this._history) {
            this._history.destroy();
            this._history = null;
        }
        if (this._view) {
            this._view.destroy();
            this._view = null;
        }
        if (this._mover) {
            this._mover.destroy();
            this._mover = null;
        }
        if (this._onOffsetInput) this.element.removeEventListener("input", this._onOffsetInput);
        if (this._onSurfaceSettled) this.element.removeEventListener("group-fill:settled", this._onSurfaceSettled);
        if (this._onRowCountInput) this.element.removeEventListener("input", this._onRowCountInput);
        if (this._liveComponent) {
            this._liveComponent.off("render:finished", this._onRenderFinished);
            this._liveComponent.off("response:error", this._onResponseError);
            this._liveComponent = null;
        }
        window.removeEventListener("resize", this._boundFit);
        window.removeEventListener("scroll", this._boundReposition, true);
        document.removeEventListener("keydown", this._boundKeydown);
        document.removeEventListener("pointerdown", this._boundPointerDown, true);
        document.removeEventListener("click", this._boundOutside);
        (this._imagePreviews || []).forEach((preview) => preview.removeEventListener("load", this._boundFit));
        if (this._resizeObserver) this._resizeObserver.disconnect();
        if (this._iconObserver) this._iconObserver.disconnect();
        if (this._previewObserver) this._previewObserver.disconnect();
        if (this._backdropObserver) this._backdropObserver.disconnect();
        if (this._spinnerTimeout) clearTimeout(this._spinnerTimeout);
        if (this._spinnerShowTimer) clearTimeout(this._spinnerShowTimer);
    }

    /**
     * One entry per `surface` target: its preview element, its boxes, its
     * canvas width + reflow payload, and the per-surface measurement state.
     * A box belongs to the surface that contains it.
     */
    _collectSurfaces() {
        const surfaces = this.surfaceTargets.map((el) => {
            let layout = null;
            if (el.dataset.layout) {
                try {
                    layout = JSON.parse(el.dataset.layout);
                } catch (err) {
                    layout = null;
                }
            }
            let movable = null;
            if (el.dataset.movable) {
                try {
                    movable = JSON.parse(el.dataset.movable);
                } catch (err) {
                    movable = null;
                }
            }
            return {
                el,
                variantId: el.dataset.variantId || null,
                canvasWidth: parseFloat(el.dataset.canvasWidth) || 0,
                layout,
                movable: movable && typeof movable === "object" && !Array.isArray(movable) ? movable : {},
                unit: el.dataset.unit || null,
                deltas: {},
                preview: el.querySelector('[data-variant-fill-overlay-target~="preview"]'),
                boxes: [],
                computed: {},
                measureBoxes: new Map(),
            };
        });
        this.boxTargets.forEach((box) => {
            const surface = surfaces.find((candidate) => candidate.el.contains(box));
            if (surface) surface.boxes.push(box);
        });
        return surfaces;
    }

    // --- User-moved elements (fill_element_move.js) -------------------------

    /** The move tool — only when a surface carries movable elements. */
    _connectMover() {
        const surfaces = this._surfaces || [];
        if (!surfaces.some((surface) => Object.keys(surface.movable).length > 0)) return;
        const unitHost = surfaces.find((surface) => surface.el.dataset.unit);
        this._mover = new FillElementMove({
            root: this.element,
            unit: unitHost ? unitHost.el.dataset.unit : "px",
            // Group / document pages: one set of mirrors per size / page.
            scoped: this.element.querySelector("[data-offset-mirror][data-variant-id]") !== null,
            host: {
                surfaces: () => this._surfaces || [],
                scaleFor: (surface) => this._scaleFor(surface),
                zoom: () => this._zoom || 1,
                frameOf: (id, surface) => this._movableFrame(id, surface),
                isHidden: (id) => this._isHidden(id),
                changed: (row, info) => this._offsetsChanged(row, info),
                echoLive: (row, surface) => this._echoLive(row, surface),
            },
        });
        // Group / document page: a size's / page's settle render landed —
        // its ghosts are where the real pixels now are.
        this._onSurfaceSettled = (event) => {
            const variantId = event.detail && event.detail.variantId;
            if (this._mover && variantId) this._mover.clearGhosts(variantId);
        };
        this.element.addEventListener("group-fill:settled", this._onSurfaceSettled);
        // A mirror written by anyone else (undo / redo, a Live morph) — the
        // boxes and the "Poloha" fields follow.
        this._onOffsetInput = (event) => {
            if (event.target && event.target.matches && event.target.matches("[data-offset-mirror]")) {
                this._scheduleRecompute();
            }
        };
        this.element.addEventListener("input", this._onOffsetInput);
        this._offsetsSignature = JSON.stringify(this._mover.allOffsets());
    }

    /** Offsets the next render of `surface` bakes (mirrors + a running
     *  drag), id → {x, y} — the surface's own on a group / document page. */
    _offsets(surface = null) {
        return this._mover ? this._mover.offsets(this._mover.scopeOf(surface)) : {};
    }

    /** Can the text echo repaint this element live right now? The single
     *  page's echo base is always there; the group / document page fetches
     *  a size's base on first use (group-fill#echoReady) — until then the
     *  drag shows a ghost instead. */
    _echoLive(row, surface) {
        if (!row.echo) return false;
        const groupFill = this.application.getControllerForElementAndIdentifier(this.element, "group-fill");
        if (groupFill && typeof groupFill.echoReady === "function") {
            return Boolean(surface && surface.variantId && groupFill.echoReady(surface.variantId));
        }
        return true;
    }

    /**
     * The mover changed an element's position — a drag frame (`draft`) or a
     * committed edit. Boxes + reflow follow at once; the text echo repaints a
     * live-capable element (`fill-move:draft`); a commit shows the settle
     * veil like any other edit.
     */
    _offsetsChanged(row, { draft = false, committed = false, surface = null, echo = undefined } = {}) {
        this._offsetsSignature = JSON.stringify(this._mover ? this._mover.allOffsets() : {});
        // A drag frame lays out synchronously (pure geometry — the measured
        // heights are cached) so the band, the ghost and the boxes move in
        // the same frame as the pointer.
        if (draft) this._recomputeLayout(); else this._scheduleRecompute();
        this.element.dispatchEvent(new CustomEvent("fill-move:draft", {
            bubbles: true,
            detail: {
                offsets: draft ? this._offsets(surface) : null,
                id: row.id,
                echo: echo === undefined ? Boolean(row.echo) : Boolean(echo),
                // Group / document page: whose echo / render this is.
                variantId: surface && this._mover && this._mover.scoped ? surface.variantId : null,
            },
        }));
        if (committed) this._scheduleSpinner();
    }

    /** One movable element's LIVE frame on a surface (canvas px, current
     *  offset included): the box carrying its tool. */
    _movableFrame(id, surface) {
        if (!surface) return null;
        const box = surface.boxes.find((candidate) => candidate.dataset.inputid === id && !candidate.dataset.sheetMember);
        return box ? this._boxFrame(box, surface) : null;
    }

    /** A move-only CONTAINER box: the server's frame moved by the offset,
     *  grown by its members' reflowed frames on this surface. */
    _moveBoxFrame(box, surface) {
        const x = parseFloat(box.dataset.frameX);
        const y = parseFloat(box.dataset.frameY);
        const w = parseFloat(box.dataset.frameWidth);
        const h = parseFloat(box.dataset.frameHeight);
        if ([x, y, w, h].some((v) => Number.isNaN(v))) return null;
        const offset = this._offsets(surface)[box.dataset.inputid] || { x: 0, y: 0 };
        let left = x + offset.x;
        let top = y + offset.y;
        let right = left + w;
        let bottom = top + h;
        (box.dataset.moveMembers || "").split(" ").filter(Boolean).forEach((memberId) => {
            const frame = (surface.computed && surface.computed[memberId]) || null;
            if (!frame || !(frame.height > 0)) return;
            left = Math.min(left, frame.x);
            top = Math.min(top, frame.y);
            right = Math.max(right, frame.x + frame.width);
            bottom = Math.max(bottom, frame.y + frame.height);
        });
        return { x: left, y: top, width: right - left, height: bottom - top };
    }

    /** Any box's live frame — container sheet box, move-only container box,
     *  or a field box. */
    _boxFrame(box, surface) {
        if (box.dataset.sheetBox) return this._sheetFrame(box, surface);
        if (box.dataset.moveBox && box.dataset.moveMembers !== undefined) return this._moveBoxFrame(box, surface);
        return this._frameOf(box, surface);
    }

    _onKeydown(event) {
        if (this._mover && this._mover.handleKey(event)) return;
        if (event.key === "Escape") {
            // A Bootstrap modal (the group page's image picker) owns its own
            // Escape; ours must not also close the panel underneath it.
            if (document.querySelector(".modal.show")) return;
            if (this.modalTargets.some((modal) => modal.classList.contains("is-open"))) {
                this._closeAllModals();
                return;
            }
            if (this._panelOpen) {
                this.closePanel();
                return;
            }
            if (this._sheetId !== null) {
                this.closeSheet();
                return;
            }
            if (this._openId === null && this._previewOn) {
                this.togglePreview();
                return;
            }
            this.closePopover();
            return;
        }
        // Ctrl/Cmd+Enter = "Uložit" from the keyboard: plain Enter inserts a
        // newline in every (multi-line) editor, so the confirm needs a modifier.
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && this._sheetId !== null) {
            if (this.hasPanelTarget && this.panelTarget.contains(event.target)) {
                event.preventDefault();
                this.closeSheet();
            }
            return;
        }
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && this._openId !== null) {
            const popover = this._popoverFor(this._openId);
            if (popover && popover.contains(event.target)) {
                event.preventDefault();
                this.closePopover();
            }
            return;
        }
        if (event.key === "Tab") {
            const modal = this.modalTargets.find((m) => m.classList.contains("is-open"));
            if (modal) this._trapFocus(event, modal);
        }
    }

    // --- Show-areas toggle (dashed borders only, gated in CSS) --------------

    toggleHighlight(event) {
        this.element.classList.toggle("fill-highlight-on", event.target.checked);
    }

    /**
     * Field-name tags, on their own switch — independent of the borders above,
     * mirroring the admin editor's pair. Named areas are useful while filling
     * and pure noise while judging the result, and that is a different decision
     * from wanting the dashed frames.
     *
     * An OVERFLOWING box keeps its tag either way: that one is a validation
     * signal (it names the container that will 400 the export), not a hint.
     */
    toggleCaptions(event) {
        this.element.classList.toggle("fill-captions-on", event.target.checked);
    }

    /**
     * "Náhled": a clean preview in one click, as if both switches above were
     * off AND no box overflowed — CSS on `fill-preview-on` hides borders,
     * icon clusters and tags. The switches keep their
     * state, so leaving restores the editing chrome exactly. The overflow
     * signal survives outside the artwork (the alert + the dimension header
     * badge), and the export stays gated.
     */
    togglePreview() {
        this._previewOn = !this._previewOn;
        if (this._previewOn) {
            this.closePopover();
            this.closeSheet();
            if (this._mover) this._mover.deselect();
        }
        this.element.classList.toggle("fill-preview-on", this._previewOn);
        this.previewButtonTargets.forEach((button) => {
            // The pressed look comes from aria-pressed (fill.css).
            button.setAttribute("aria-pressed", this._previewOn ? "true" : "false");
            const icon = button.querySelector(".i");
            if (icon) {
                icon.classList.toggle("i-eye", !this._previewOn);
                icon.classList.toggle("i-eye-off", this._previewOn);
            }
            const label = button.querySelector("[data-preview-label]");
            if (label) label.textContent = this._previewOn ? "Ukončit náhled" : "Náhled";
        });
    }

    // --- "Všechna pole" panel ----------------------------------------------------
    // The popovers container docks into a modal: every text popover + image
    // card stacked as one form. Same DOM, same editor instances — only the
    // layout changes (CSS on `fill-panel-open`). A floating popover is
    // closed first so the panel never shows a popover twice.

    togglePanel(event) {
        if (this._panelOpen) {
            this.closePanel();
        } else {
            this.openPanel(event);
        }
    }

    openPanel(event) {
        if (!this.hasPanelTarget || this._panelOpen) return;
        this.closePopover();
        this.closeSheet();
        this._closeAllModals();
        this._panelOpen = true;
        this._panelTrigger = event?.currentTarget ?? null;
        this.element.classList.add("fill-panel-open");
        this.panelTarget.setAttribute("role", "dialog");
        this.panelTarget.setAttribute("aria-modal", "true");
        this.panelButtonTargets.forEach((button) => button.setAttribute("aria-expanded", "true"));

        // Every plain field grows to its value (the floating popover does this
        // on open; docked, they are all "open" at once).
        this.panelTarget.querySelectorAll("textarea").forEach((field) => this._autoGrow(field));

        // Focus the first EDITABLE field (a WYSIWYG counts); the floating
        // chrome is display:none here and would swallow the focus silently.
        const first = Array.from(this.panelTarget.querySelectorAll(
            'textarea, [contenteditable="true"], select, input[type="text"]:not(.visually-hidden), button.btn:not(.fill-popover__chrome)',
        )).find((field) => field.offsetParent !== null);
        if (first) first.focus({ preventScroll: true });
    }

    closePanel(event) {
        if (event) event.preventDefault();
        if (!this._panelOpen) return;
        this._panelOpen = false;
        this.element.classList.remove("fill-panel-open");
        if (this.hasPanelTarget) {
            this.panelTarget.removeAttribute("role");
            this.panelTarget.removeAttribute("aria-modal");
        }
        this.panelButtonTargets.forEach((button) => button.setAttribute("aria-expanded", "false"));
        if (this._panelTrigger && typeof this._panelTrigger.focus === "function") {
            this._panelTrigger.focus({ preventScroll: true });
        }
        this._panelTrigger = null;
    }

    // --- Zoom + pan (whole preview, single page) ---------------------------------
    // The stage is placed by ONE transform, `translate(x, y) scale(z)`, inside a
    // `.fill-viewport` that never scrolls natively (fill_viewport.js owns the
    // pan, its clamp and every input). The preview + overlay boxes scale
    // together, so they stay aligned with no re-measuring: reposition()
    // computes the box scale from the UNSCALED width (divides by this._zoom),
    // lays the boxes out in unscaled coords and the transform scales them. The
    // popovers live OUTSIDE the stage (position:fixed, viewport coords) and are
    // re-anchored on every view change. No `stage` target (the group page) =
    // no zoom, no pan, z stays 1.
    //
    // Why no native scroll (2026-11-09): an `overflow: auto` viewport lets
    // ANYTHING inside the stage widen the scroll range — an invisible echo
    // canvas still at design size doubled it on prod ("scrolls into nowhere"),
    // a frame bleeding off the canvas added a phantom scrollbar at fit, and
    // chrome hanging past the canvas edge would add more. With a transform pan
    // only the clamp decides where the artwork can go.
    //
    // On a WIDE screen the initial zoom is auto-fit so the WHOLE canvas fits the
    // visible part of the screen — width AND height — and the viewport grows
    // with the artwork only up to that visible band, so by default nothing
    // moves or scrolls anywhere. Zooming in pans INSIDE the band.
    //
    // On a NARROW screen (the stacked layout) the fit is by width only and the
    // viewport keeps the FIT height whatever the zoom: zooming in pans inside
    // that box instead of growing the page under the user. See _isNarrow.
    //
    // We keep re-fitting on load/resize until the user zooms manually
    // (_userZoomed); after that we leave it alone.

    zoomIn() {
        this._applyZoom((this._zoom || 1) + 0.25);
    }

    zoomOut() {
        this._applyZoom((this._zoom || 1) - 0.25);
    }

    zoomReset() {
        this._applyZoom(1);
    }

    /** "Přizpůsobit obrazovce": back to the automatic fit (the state the page
     *  loads in) with the artwork centred — the fit then follows resizes
     *  again until the next manual zoom. */
    zoomFit() {
        this._userZoomed = false;
        this._fitToScreen();
        if (this._view) this._view.centre();
        this._updateFitButton();
    }

    _updateFitButton() {
        this.fitButtonTargets.forEach((button) => {
            button.setAttribute("aria-pressed", this._userZoomed ? "false" : "true");
        });
    }

    /** Button / keyboard zoom: round steps, anchored on the viewport centre. */
    _applyZoom(z) {
        this._userZoomed = true;
        // Low floor so a tall canvas can be zoomed out far enough to see all of it
        // (the old hard 50 % floor was the "can't go below 50 %" complaint).
        this._zoom = Math.min(3, Math.max(0.1, Math.round(z * 100) / 100));
        this._updateZoomLabel();
        this._updateFitButton();
        this.reposition();
    }

    /** The pan viewport (single page only — it needs the `stage` target). */
    _connectViewport() {
        if (!this.hasStageTarget || !this.stageTarget.parentElement) return;
        const viewport = this.stageTarget.parentElement;
        this._view = new FillViewport({
            viewport,
            stage: this.stageTarget,
            onChange: () => {
                this._reanchorOpenPopover();
                // Fixed-position chrome outside the stage (the image adjust
                // panel) re-anchors on this — a transform pan fires no scroll.
                this.element.dispatchEvent(new CustomEvent("fill-viewport:change"));
            },
            onZoom: (z) => {
                // Wheel / pinch: continuous, anchored under the cursor/fingers.
                this._userZoomed = true;
                this._zoom = z;
                this._updateZoomLabel();
                this._updateFitButton();
                this.reposition();
            },
            extraBounds: () => this._selectedPictureBounds(),
            isInteractive: (event) => this._pressBelongsToContent(event),
            ownsArrows: () => {
                if (this._mover && this._mover.active) return true;
                const fill = this._imageFill();
                return Boolean(fill && fill.hasActivePicture());
            },
            onKey: (key) => {
                if (key === "+" || key === "=") { this.zoomIn(); return true; }
                if (key === "-") { this.zoomOut(); return true; }
                if (key === "0") { this.zoomFit(); return true; }
                return false;
            },
        });
    }

    /** The image-fill controller sharing this element (image branch only). */
    _imageFill() {
        return this.application.getControllerForElementAndIdentifier(this.element, "variant-image-fill");
    }

    /** The selected picture's box in UNSCALED stage px (the pan clamp widens
     *  to it so its handles stay reachable), or null. */
    _selectedPictureBounds() {
        const fill = this._imageFill();
        const box = fill && fill.activePictureBounds();
        if (!box || !this.hasStageTarget || !fill.canvas) return null;
        // The canvas element's offset inside the stage, in unscaled px.
        const z = this._zoom || 1;
        const stageRect = this.stageTarget.getBoundingClientRect();
        const canvasRect = fill.canvas.lowerCanvasEl.getBoundingClientRect();
        const dx = (canvasRect.left - stageRect.left) / z;
        const dy = (canvasRect.top - stageRect.top) / z;
        return { left: box.left + dx, top: box.top + dy, right: box.right + dx, bottom: box.bottom + dy };
    }

    /** A touch press that must stay with the content (drag a picture, tap a
     *  tool) instead of panning the view. */
    _pressBelongsToContent(event) {
        const target = event.target;
        if (target && typeof target.closest === "function"
            && target.closest("button, a, input, textarea, select, .fill-box__tools, .fill-box__tool, .fill-adjust-handle, .fill-box.is-moving")) {
            return true;
        }
        const fill = this._imageFill();
        return Boolean(fill && fill.hitsPicture(event));
    }

    /** Image-fill says the selected picture's box settled or went away: ease
     *  the view back inside the (now tighter) bounds. */
    viewBoundsChanged() {
        if (this._view) this._view.clamp(true);
    }

    /** Zoom at which the WHOLE canvas fits the visible viewport box (capped at
     *  100 %) — width and height both, so the full artwork is on screen with no
     *  panning. Measures the preview's on-screen size so it works no matter
     *  which branch drew it (img / Fabric canvas). */
    _fitZoom() {
        if (!this.hasPreviewTarget || !this.hasStageTarget) return this._zoom || 1;
        const container = this.stageTarget.parentElement;
        const availW = container ? container.clientWidth : window.innerWidth;
        // null (narrow screens) = height is not a constraint: fit by width,
        // rather than shrinking the artwork into a sliver.
        const availH = container ? this._availableHeight(container) : window.innerHeight;
        const rect = this.previewTarget.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || availW <= 0) return this._zoom || 1;
        if (availH !== null && availH <= 0) return this._zoom || 1;

        // rect already reflects the current zoom, so rescale it to the available
        // box. Floor (not round) so it errs small — but forgive sub-pixel
        // measuring noise (a 714.4 px raster in a 714 px box is a fit, not 99 %).
        const fitH = availH === null ? Infinity : availH / rect.height;
        const z = (this._zoom || 1) * Math.min(availW / rect.width, fitH);
        return Math.min(1, Math.max(0.1, Math.floor(z * 100 + 0.1) / 100));
    }

    /** Narrow screens = the stacked layout (mirrors the `.fill-body` media
     *  query in app.css). Everything above the preview — title, breadcrumb,
     *  the two toggles, the zoom row, publish and export — stacks into several
     *  hundred px of chrome, so "the space left below the preview's top" is a
     *  sliver of the screen and fitting into it would shrink the artwork into
     *  a strip. There the fit is by WIDTH and the page scrolls to reach it. */
    _isNarrow() {
        return typeof window.matchMedia === "function"
            && window.matchMedia("(max-width: 767.98px)").matches;
    }

    /** Visible height below the viewport's top edge (document-space, so the
     *  current scroll position doesn't skew it), minus the layout chrome that
     *  sits under the viewport (the card's and the page's bottom padding), so
     *  fitting into this height leaves the PAGE itself scroll-free too; the
     *  floor keeps a usable preview area on tiny windows.
     *
     *  `null` on narrow screens: there is no height to fit into — the preview
     *  is sized by WIDTH (see _isNarrow). */
    _availableHeight(viewport) {
        if (this._isNarrow()) return null;
        const top = viewport.getBoundingClientRect().top + window.scrollY;
        return Math.max(220, Math.floor(window.innerHeight - top - this._chromeBelow(viewport)));
    }

    /** Bottom padding + border + margin of every ancestor between the viewport
     *  and <body> — the space the page keeps below the preview (Nocturne: the
     *  card's 12 + 1 px and the content column's 72 px). Summed from styles,
     *  NOT from document.scrollHeight: that includes the viewport itself and
     *  feeds back into the height it is used to compute. */
    _chromeBelow(viewport) {
        let total = 0;
        for (let el = viewport; el && el !== document.body; el = el.parentElement) {
            const style = window.getComputedStyle(el);
            if (el !== viewport) total += parseFloat(style.paddingBottom) || 0;
            total += (parseFloat(style.borderBottomWidth) || 0) + (parseFloat(style.marginBottom) || 0);
        }
        return Math.max(16, Math.ceil(total));
    }

    /** The viewport never scrolls, so it needs an explicit height (the stage
     *  is out of flow). Wide: the artwork's current height, capped to the
     *  visible band — at fit it hugs the artwork, zooming in grows it up to
     *  the band and pans beyond. Narrow: the artwork's height at the FIT zoom,
     *  whatever the zoom — zooming pans inside that box, the page never grows. */
    _sizeViewport() {
        const viewport = this.hasStageTarget ? this.stageTarget.parentElement : null;
        if (!viewport || !this._view) return;
        const unscaledH = this.stageTarget.offsetHeight;
        if (!(unscaledH > 0)) return;
        const available = this._availableHeight(viewport);
        const fitZ = this._fitZ || this._zoom || 1;
        // Never below the fit height: zooming OUT leaves the box (and the page
        // layout) alone instead of collapsing it around a tiny artwork.
        const height = available === null
            ? unscaledH * fitZ
            : Math.min(available, unscaledH * Math.max(this._zoom || 1, fitZ));
        viewport.style.height = `${Math.max(1, Math.ceil(height))}px`;
        viewport.style.maxHeight = "";
    }

    /** Set the auto zoom so the whole canvas fits the screen (until user zooms). */
    _fitToScreen() {
        const fitZ = this._fitZoom();
        this._fitZ = fitZ;
        if (!this._userZoomed) {
            this._zoom = fitZ;
            this._updateZoomLabel();
        }
        this.reposition();
        if (!this._userZoomed && this._view) this._view.centre();
    }

    _updateZoomLabel() {
        if (this.hasZoomLabelTarget) {
            this.zoomLabelTarget.textContent = `${Math.round((this._zoom || 1) * 100)} %`;
        }
    }

    /** Push the zoom into the pan viewport (which re-clamps the pan and writes
     *  the transform), after sizing the viewport for it. */
    _updateZoomBox() {
        if (!this.hasStageTarget) return;
        const z = this._zoom || 1;
        if (!this._view) {
            this.stageTarget.style.setProperty("--fill-zoom", z);
            return;
        }
        this._sizeViewport();
        if (Math.abs(this._view.zoom - z) > 1e-6) {
            this._view.setZoom(z);
        } else {
            this._view.clamp(false);
        }
    }

    // --- Text popover open / close ------------------------------------------

    openPopover(event) {
        if (event) event.stopPropagation();
        const inputId = event.params?.inputid;
        if (!inputId) return;

        this._closeAllModals();
        if (this._panelOpen) this.closePanel();
        this.closeSheet();

        // Anchor: the box the pencil sits in (any dimension's), else the
        // input's first box (a layers-panel row has no box of its own).
        const trigger = event.currentTarget;
        const box = (trigger && typeof trigger.closest === "function" && trigger.closest(".fill-box")) || this._boxFor(inputId);

        if (this._openId === inputId) {
            // Same input, another dimension's pencil: re-anchor rather than
            // toggle closed — the user is pointing at where to edit, not
            // dismissing.
            if (box && box !== this._anchorBox) {
                this._anchorBox = box;
                const open = this._popoverFor(inputId);
                if (open) {
                    resetDrag(open);
                    this._positionPopover(open, box);
                }
                return;
            }
            this.closePopover();
            return;
        }

        this.closePopover();

        const popover = this._popoverFor(inputId);
        if (!popover) return;

        this._openId = inputId;
        this._anchorBox = box;
        popover.classList.add("is-open");

        // Grow the textarea to fit its current value BEFORE positioning — the
        // popover's height feeds the above/below flip decision. Rich popovers
        // have a contenteditable editor instead of a textarea.
        const field = popover.querySelector('input[type="text"], textarea, [contenteditable="true"]');
        if (field) this._autoGrow(field);

        this._positionPopover(popover, box);

        if (field) field.focus();
    }

    /** Resize an auto-growing textarea to fit its content (height = scrollHeight).
     *  Layout-based (scrollHeight ignores the stage's CSS zoom transform), so it
     *  stays correct at any zoom level. No-op for a plain input. */
    _autoGrow(field) {
        if (!field || field.tagName !== "TEXTAREA") return;
        field.style.height = "auto";
        field.style.height = `${field.scrollHeight}px`;
    }

    closePopover() {
        if (this._openId === null) return;
        const popover = this._popoverFor(this._openId);
        if (popover) { popover.classList.remove("is-open"); resetDrag(popover); }
        this._openId = null;
        this._anchorBox = null;
    }

    /** Explicit close button inside a popover. */
    close(event) {
        if (event) event.preventDefault();
        this.closePopover();
    }

    _maybeCloseOnOutside(event) {
        if (this._sheetId !== null) {
            this._maybeCloseSheetOnOutside(event);
            return;
        }
        if (this._openId === null) return;
        const popover = this._popoverFor(this._openId);
        const boxes = this._boxesFor(this._openId);
        const inside = (node) =>
            Boolean(node) && ((popover && popover.contains(node)) || boxes.some((box) => box.contains(node)));
        // Keep the popover open when the click's target OR the press that produced
        // it started inside the popover/box — the latter covers a text-selection
        // drag inside the WYSIWYG editor that releases beyond the popover edge.
        if (inside(event.target) || inside(this._pressOrigin)) return;
        this.closePopover();
    }

    // --- Container sheet (one pencil per container) ------------------------
    // The `panel` element in a third presentation (after the floating
    // popovers and the docked "Všechna pole"): only ONE container's cards,
    // shown as a floating sheet next to the container box. Which containers
    // own a sheet, and in what order the sheet lists its fields + nested
    // sections, is decided server-side (FillContainerSheets — the pencil
    // level is one constant there); this controller only follows
    // `data-sheet-entries`.

    openSheet(event) {
        if (event) event.stopPropagation();
        const sheetId = event?.params?.sheet;
        if (!sheetId || !this.hasPanelTarget) return;
        const focusId = event.params?.focus || null;
        const trigger = event.currentTarget;
        const host = trigger && typeof trigger.closest === "function" ? trigger.closest(".fill-box") : null;
        const box = this._sheetBoxFor(sheetId, host);

        if (this._sheetId === sheetId) {
            // Another dimension's / member's box re-anchors; the container's
            // own pencil a second time closes, like a popover's.
            if (focusId) {
                if (box && box !== this._sheetBox) {
                    this._sheetBox = box;
                    this._positionSheet();
                }
                this._focusSheetField(focusId);
                return;
            }
            if (box && box !== this._sheetBox) {
                this._sheetBox = box;
                this._positionSheet();
                return;
            }
            this.closeSheet();
            return;
        }

        const head = this._sheetHead(sheetId);
        if (!head) return;

        this._closeAllModals();
        if (this._panelOpen) this.closePanel();
        this.closePopover();
        this.closeSheet();

        let entries = [];
        try {
            entries = JSON.parse(head.dataset.sheetEntries || "[]");
        } catch (err) {
            entries = [];
        }

        const panel = this.panelTarget;
        const members = [head];
        head.style.order = "0";
        entries.forEach((entry, index) => {
            const element = entry.kind === "section"
                ? this._sheetSection(sheetId, entry.id)
                : (entry.kind === "rowAdd" ? this._sheetRowAdd(sheetId, entry.id) : this._sheetCard(entry.id));
            if (!element) return;
            element.style.order = String(index + 1);
            element.style.setProperty("--sheet-depth", String(entry.depth || 0));
            members.push(element);
        });
        members.forEach((element) => element.classList.add("is-in-sheet"));

        this._rowSheet = new FillRowSheet(panel, rowGroups(entries, (entry) => (
            entry.kind === "section" ? this._sheetSection(sheetId, entry.id) : this._sheetCard(entry.id)
        )), {
            onMove: (row, slot, to) => this._rowAction({ params: { row, slot, to } }, "move"),
            onStep: (row, slot, action) => this._rowAction({ params: { row, slot } }, action),
        });

        // Like a popover: its grip moves the sheet off whatever it covers.
        makeDraggable(head.querySelector("[data-popover-drag-handle]"), panel);

        this._sheetId = sheetId;
        this._sheetBox = box;
        this._sheetMembers = members;
        this._sheetLabelledBy = panel.getAttribute("aria-labelledby");
        this.element.classList.add("fill-sheet-open");
        panel.setAttribute("role", "dialog");
        panel.setAttribute("aria-labelledby", `fill-sheet-title-${sheetId}`);
        this._sheetBoxes(sheetId).forEach((sheetBox) => sheetBox.classList.add("is-sheet-open"));

        // Every plain field grows to its value (as in the docked panel).
        members.forEach((element) => {
            element.querySelectorAll("textarea").forEach((field) => this._autoGrow(field));
        });
        panel.scrollTop = 0;
        this._positionSheet();

        if (focusId) {
            this._focusSheetField(focusId);
        } else {
            const first = this._sheetFocusable(members.slice(1));
            if (first) first.focus({ preventScroll: true });
        }
    }

    closeSheet(event) {
        if (event && typeof event.preventDefault === "function") event.preventDefault();
        if (this._sheetId === null) return;
        const sheetId = this._sheetId;
        if (this._rowSheet) {
            this._rowSheet.destroy();
            this._rowSheet = null;
        }
        (this._sheetMembers || []).forEach((element) => {
            element.classList.remove("is-in-sheet", "is-sheet-target");
            element.style.removeProperty("order");
            element.style.removeProperty("--sheet-depth");
        });
        this._sheetBoxes(sheetId).forEach((box) => box.classList.remove("is-sheet-open"));
        this.element.classList.remove("fill-sheet-open");
        if (this.hasPanelTarget) {
            const panel = this.panelTarget;
            resetDrag(panel);
            panel.style.removeProperty("top");
            panel.style.removeProperty("left");
            panel.removeAttribute("role");
            if (this._sheetLabelledBy) {
                panel.setAttribute("aria-labelledby", this._sheetLabelledBy);
            } else {
                panel.removeAttribute("aria-labelledby");
            }
        }
        // Keyboard users land back on the pencil that opened it.
        const pencil = this._sheetBox && this._sheetBox.querySelector(".fill-box__tool--edit");
        const focusInside = this.hasPanelTarget && this.panelTarget.contains(document.activeElement);
        this._sheetId = null;
        this._sheetBox = null;
        this._sheetMembers = [];
        if (focusInside && pencil && pencil.offsetParent !== null) pencil.focus({ preventScroll: true });
    }

    /** Scroll the sheet to one field's card and focus its editor. */
    _focusSheetField(inputId) {
        const card = this._sheetCard(inputId);
        if (!card || !this.hasPanelTarget) return;
        if (this._rowSheet) this._rowSheet.reveal(card);
        const panel = this.panelTarget;
        const head = this._sheetHead(this._sheetId);
        const headHeight = head ? head.offsetHeight : 0;
        const top = card.offsetTop - headHeight - 8;
        if (top < panel.scrollTop || card.offsetTop + card.offsetHeight > panel.scrollTop + panel.clientHeight) {
            panel.scrollTop = Math.max(0, top);
        }
        (this._sheetMembers || []).forEach((element) => element.classList.remove("is-sheet-target"));
        card.classList.add("is-sheet-target");
        const field = this._sheetFocusable([card]);
        if (field) field.focus({ preventScroll: true });
    }

    /** The first editable control among the given cards (a WYSIWYG counts). */
    _sheetFocusable(cards) {
        for (const card of cards) {
            const field = Array.from(card.querySelectorAll(
                'textarea, [contenteditable="true"], select, button.btn:not(.fill-popover__chrome), button.fill-richtext-swatch',
            )).find((candidate) => candidate.offsetParent !== null);
            if (field) return field;
        }
        return null;
    }

    /**
     * Beside the container box when there is room (right, else left), top
     * aligned with it; otherwise below / above it like a popover; always
     * clamped fully on-screen. Phones: CSS docks it to the bottom edge.
     */
    _positionSheet() {
        if (this._sheetId === null || !this.hasPanelTarget) return;
        const panel = this.panelTarget;
        if (window.matchMedia && window.matchMedia("(max-width: 700px)").matches) {
            panel.style.removeProperty("top");
            panel.style.removeProperty("left");
            return;
        }
        if (isDragged(panel)) return;
        const box = this._sheetBox;
        if (!box || box.style.display === "none") return;
        const rect = box.getBoundingClientRect();
        const margin = 12;
        const sheet = panel.getBoundingClientRect();
        const viewW = window.innerWidth;
        const viewH = window.innerHeight;

        let left;
        let top = rect.top;
        if (rect.right + margin + sheet.width <= viewW - margin) {
            left = rect.right + margin;
        } else if (rect.left - margin - sheet.width >= margin) {
            left = rect.left - margin - sheet.width;
        } else {
            left = rect.left;
            top = rect.bottom + margin;
            if (top + sheet.height > viewH - margin) {
                const above = rect.top - sheet.height - margin;
                if (above >= margin) top = above;
            }
        }
        top = Math.max(margin, Math.min(top, viewH - sheet.height - margin));
        left = Math.max(margin, Math.min(left, viewW - sheet.width - margin));
        panel.style.top = `${top}px`;
        panel.style.left = `${left}px`;
    }

    _maybeCloseSheetOnOutside(event) {
        // An image picker / colour picker opened FROM the sheet lives outside
        // it; the sheet stays open under them.
        if (this.modalTargets.some((modal) => modal.classList.contains("is-open"))
            || document.querySelector(".modal.show")) return;
        const boxes = this._sheetBoxes(this._sheetId);
        const inside = (node) => Boolean(node) && (
            (this.hasPanelTarget && this.panelTarget.contains(node))
            || boxes.some((box) => box.contains(node))
            || (typeof node.closest === "function" && node.closest(".fill-modal, .modal, .color-picker-pop, .fill-row-chip")));
        if (inside(event.target) || inside(this._pressOrigin)) return;
        this.closeSheet();
    }

    /** The container box of a sheet: the clicked one, else the container
     *  box on the clicked member's surface, else the first visible one. */
    _sheetBoxFor(sheetId, host) {
        if (host && host.dataset.sheetBox === sheetId) return host;
        const surface = host ? (this._surfaces || []).find((candidate) => candidate.el.contains(host)) : null;
        const own = surface ? surface.boxes.find((box) => box.dataset.sheetBox === sheetId) : null;
        if (own) return own;
        const boxes = this.boxTargets.filter((box) => box.dataset.sheetBox === sheetId);
        return boxes.find((box) => box.style.display !== "none") || boxes[0] || null;
    }

    /** Every box of a sheet on every surface: container + member boxes. */
    _sheetBoxes(sheetId) {
        if (sheetId === null) return [];
        return this.boxTargets.filter((box) => box.dataset.sheetBox === sheetId || box.dataset.sheetMember === sheetId);
    }

    _sheetHead(sheetId) {
        if (!this.hasPanelTarget || sheetId === null) return null;
        return Array.from(this.panelTarget.children).find((element) => element.dataset.fillSheet === sheetId) || null;
    }

    _sheetSection(sheetId, sectionId) {
        return Array.from(this.panelTarget.children).find((element) =>
            element.dataset.fillSheetSection === sheetId && element.dataset.sectionId === sectionId) || null;
    }

    _sheetRowAdd(sheetId, rowId) {
        return Array.from(this.panelTarget.children).find((element) =>
            element.dataset.fillSheetRowAdd === sheetId && element.dataset.rowId === rowId) || null;
    }

    /** A field's "Všechna pole" card (text / shape popover, image card) —
     *  by `data-inputid`, never by position. */
    _sheetCard(inputId) {
        return Array.from(this.panelTarget.children).find((element) =>
            element.dataset.inputid === inputId && !element.classList.contains("fill-popover--container")) || null;
    }

    _sheetMemberIds(box) {
        return (box.dataset.sheetMembers || "").split(" ").filter(Boolean);
    }

    /** A container box's frame: the union of its members' LIVE frames on
     *  this surface (reflowed texts, tracked pictures, shapes). Null when no
     *  member is placed here — the box hides. */
    _sheetFrame(box, surface) {
        let left = Infinity;
        let top = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        this._sheetMemberIds(box).forEach((id) => {
            if (this._inactiveRowIds && this._inactiveRowIds.has(id)) return;
            let frame = (surface.computed && surface.computed[id]) || (this._imageFrames && this._imageFrames[id]) || null;
            if (!frame) {
                const memberBox = surface.boxes.find((candidate) => candidate.dataset.inputid === id && !candidate.dataset.sheetBox);
                if (memberBox) frame = this._frameOf(memberBox, surface);
            }
            if (!frame) return;
            left = Math.min(left, frame.x);
            top = Math.min(top, frame.y);
            right = Math.max(right, frame.x + frame.width);
            bottom = Math.max(bottom, frame.y + frame.height);
        });
        if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
        return { x: left, y: top, width: right - left, height: bottom - top };
    }

    // --- Image gallery modal ------------------------------------------------

    /**
     * The slot's picker: the page's own `.fill-modal` (single page), or a
     * Bootstrap modal carrying `data-image-modal` (the group page's pickers,
     * which the group-fill controller feeds). Either way it opens above the
     * panel, so picking from a docked image card works too.
     */
    openImageModal(event) {
        if (event) event.stopPropagation();
        const inputId = event.params?.inputid;
        if (!inputId) return;
        this.closePopover();

        const modal = this._modalFor(inputId);
        if (modal) {
            this._modalTrigger = event?.currentTarget ?? null;
            modal.classList.add("is-open");

            // Move focus into the dialog (its labelled container is tabindex=-1).
            const dialog = modal.querySelector(".fill-modal__dialog");
            const target = dialog?.querySelector("button, input, select, a[href]") || dialog;
            if (target) target.focus();
            return;
        }

        const bootstrapModal = document.querySelector(`.modal[data-image-modal="${inputId}"]`);
        if (bootstrapModal && window.bootstrap && window.bootstrap.Modal) {
            window.bootstrap.Modal.getOrCreateInstance(bootstrapModal).show();
        }
    }

    /** Close button inside a modal (or a thumbnail pick that should dismiss it). */
    closeModal(event) {
        if (event) event.preventDefault();
        const modal = event?.currentTarget?.closest(".fill-modal");
        if (modal) {
            modal.classList.remove("is-open");
        } else {
            this._closeAllModals();
        }
        this._restoreModalFocus();
    }

    /** Click on the modal backdrop (but not its dialog) closes it. */
    closeModalBackdrop(event) {
        if (event.target === event.currentTarget) {
            event.currentTarget.classList.remove("is-open");
            this._restoreModalFocus();
        }
    }

    _closeAllModals() {
        let any = false;
        this.modalTargets.forEach((m) => {
            if (m.classList.contains("is-open")) any = true;
            m.classList.remove("is-open");
        });
        if (any) this._restoreModalFocus();
    }

    _restoreModalFocus() {
        if (this._modalTrigger && typeof this._modalTrigger.focus === "function") {
            this._modalTrigger.focus();
        }
        this._modalTrigger = null;
    }

    /** Keep Tab focus inside the open modal dialog. */
    _trapFocus(event, modal) {
        const dialog = modal.querySelector(".fill-modal__dialog") || modal;
        const focusable = Array.from(
            dialog.querySelectorAll(
                'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
            ),
        ).filter((el) => el.offsetParent !== null);
        if (focusable.length === 0) return;

        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement;

        if (event.shiftKey && (active === first || !dialog.contains(active))) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
        }
    }

    /** The image-fill controller (single page) filled a slot: the panel's
     *  image card shows the picked picture. */
    imagePicked(event) {
        const { inputId, url } = event.detail || {};
        if (!inputId) return;
        this.imageThumbTargets
            .filter((thumb) => thumb.dataset.inputid === inputId)
            .forEach((thumb) => {
                thumb.style.backgroundImage = url ? `url('${url}')` : "none";
            });
    }

    // --- Hide toggle (separate eye icon, text + image) -----------------------

    toggleHide(event) {
        if (event) event.stopPropagation();
        const inputId = event.params?.inputid;
        if (!inputId) return;

        // Text hide is a server re-render (show the spinner); image hide is a
        // client-side Fabric op (instant, no spinner). An image slot that
        // FLOWS in a container has both: its picture checkbox AND a Live
        // mirror (the backdrop texts around it move) — flipped together.
        const textMirror = this.element.querySelector(`[data-hide-mirror="${inputId}"]`);
        const imageBox = this.element.querySelector(`[data-image-hide="${inputId}"]`);
        const primary = imageBox || textMirror;
        if (!primary) return;

        const hidden = !primary.checked;
        [imageBox, textMirror].forEach((checkbox) => {
            if (!checkbox || checkbox.checked === hidden) return;
            checkbox.checked = hidden;
            checkbox.dispatchEvent(new Event("change", { bubbles: true }));
        });
        this._reflectHide(inputId, hidden);
        // Hidden container members collapse — reflow the boxes right away.
        this._scheduleRecompute();

        if (textMirror) this._showSpinner();
    }

    _reflectHide(inputId, hidden) {
        const label = hidden ? "Zobrazit prvek" : "Schovat prvek";
        this.element.querySelectorAll(`[data-hide-toggle="${inputId}"]`).forEach((btn) => {
            btn.classList.toggle("is-active", hidden);
            btn.setAttribute("aria-pressed", hidden ? "true" : "false");
            btn.setAttribute("title", label);
            btn.setAttribute("aria-label", label);
            const icon = btn.querySelector(".i");
            if (icon) {
                icon.classList.toggle("i-eye", !hidden);
                icon.classList.toggle("i-eye-off", hidden);
            }
        });
    }

    // --- Image frame tracking (live artwork position) -------------------------

    /** The image-fill controller reports where a slot's image actually sits
     *  (visible bbox = object bounds ∩ designer frame, canvas px) on every
     *  pick, drag, resize and rotation — anchor that slot's box + icons to
     *  the artwork instead of the designed frame. A null frame (hidden slot,
     *  or the image dragged fully outside its frame) reverts to the designed
     *  frame so the icons stay findable at the slot. Single page only (one
     *  surface); the group page's pictures are placed through its own ghosts. */
    imageFrameChanged(event) {
        const { inputId, frame } = event.detail || {};
        if (!inputId) return;
        if (frame) {
            this._imageFrames[inputId] = frame;
        } else {
            delete this._imageFrames[inputId];
        }
        this.reposition();
    }

    // --- Text mirroring + Enter guard ----------------------------------------

    syncText(event) {
        const inputId = event.params?.inputid;
        if (!inputId) return;
        const field = event.target;

        // Hard-cap at maxlength. The attribute already blocks typing/paste, but
        // enforce it here too so the mirror (which drives the preview AND the
        // export POST) can never carry an over-length value, whatever path
        // filled the field.
        const max = parseInt(field.getAttribute("maxlength"), 10);
        if (Number.isInteger(max) && max > 0 && field.value.length > max) {
            field.value = field.value.slice(0, max);
        }

        // Grow the field to fit the new value, then re-anchor the popover (its
        // height just changed, which affects the above/below flip).
        this._autoGrow(field);
        this._reanchorOpenPopover();

        const mirror = this.element.querySelector(`[data-text-mirror="${inputId}"]`);
        if (!mirror) return;
        mirror.value = field.value;
        mirror.dispatchEvent(new Event("input", { bubbles: true }));
        this._updateCounter(inputId, field);
        // Local echo of the container reflow: the boxes move immediately, the
        // debounced server render confirms ~600 ms later.
        this._scheduleRecompute();
        // The preview re-renders after the debounce — show the spinner once the
        // user pauses (not on every keystroke, which would flash the veil).
        this._scheduleSpinner();
    }

    /** The whole-text font select of a plain input ("Uživatel může přepínat
     *  písmo"): write the pick into its mirror (the same debounced settle
     *  path as text), re-measure the reflow locally — a different face wraps
     *  differently — and show the spinner. */
    syncFont(event) {
        const inputId = event.params?.inputid;
        if (!inputId) return;
        const mirror = this.element.querySelector(`[data-font-mirror="${inputId}"]`);
        if (!mirror) return;
        mirror.value = event.target.value;
        mirror.dispatchEvent(new Event("input", { bubbles: true }));
        this._scheduleRecompute();
        this._scheduleSpinner();
    }

    /** A recolourable shape's swatch (colour = the Stimulus param; "" = the
     *  designed colour) or its free picker (colour = the input's value):
     *  write the pick into the shape's mirror — the Live model on the single
     *  page, the group-fill `changed` hook on the group page — mark the
     *  picked swatch and show the spinner (a shape colour is a server
     *  render, nothing echoes it locally). */
    pickShapeColor(event) {
        const inputId = event.params?.inputid;
        if (!inputId) return;
        const fromPicker = Boolean(event.target && event.target.hasAttribute && event.target.hasAttribute("data-shape-picker"));
        const color = fromPicker ? event.target.value.toLowerCase() : (event.params?.color || "");
        const mirror = this.element.querySelector(`[data-shape-color-mirror="${inputId}"]`);
        if (!mirror || mirror.value === color) return;

        mirror.value = color;
        mirror.dispatchEvent(new Event("input", { bubbles: true }));

        this._markShapeColor(inputId, color, { updatePicker: !fromPicker });
        this._scheduleSpinner();
    }

    /** Mark the swatch showing `color` ("" = the designed one, the first). */
    _markShapeColor(inputId, color, { updatePicker = true } = {}) {
        const swatches = this.element.querySelectorAll(`[data-shape-swatch="${inputId}"]`);
        const shown = color || (swatches[0] ? swatches[0].dataset.color : "");
        swatches.forEach((swatch) => {
            const active = swatch.dataset.color === shown;
            swatch.classList.toggle("is-active", active);
            swatch.setAttribute("aria-pressed", active ? "true" : "false");
        });
        if (updatePicker) {
            this.element.querySelectorAll(`[data-shape-picker="${inputId}"]`).forEach((picker) => {
                picker.value = shown;
            });
        }
    }

    /** A rich-text WYSIWYG (rich_text_editor_controller) changed its value.
     *  The editor already wrote the mirror + dispatched its `input` (the
     *  page's debounce running); this hook adds the same local echo syncText
     *  gives plain fields: instant container reflow + the render spinner.
     *  Re-anchor the open popover too — the editor auto-grows with its content. */
    richTextChanged() {
        this._reanchorOpenPopover();
        this._scheduleRecompute();
        this._scheduleSpinner();
    }

    _reanchorOpenPopover() {
        if (this._sheetId !== null) this._positionSheet();
        if (this._openId === null) return;
        const popover = this._popoverFor(this._openId);
        if (popover) this._positionPopover(popover, this._anchorBox);
    }

    _updateCounter(inputId, field) {
        const counter = this.element.querySelector(`[data-fill-counter="${inputId}"]`);
        if (!counter) return;
        const max = field.getAttribute("maxlength");
        if (!max) return;
        counter.textContent = `${field.value.length} / ${max} znaků`;
    }

    // --- Repeatable rows (fill_rows.js, container-rows P4) ------------------

    _connectRows() {
        this._rows = parseRows(this.hasPanelTarget ? this.panelTarget.dataset.fillRows : null);
        this._rowIds = Object.keys(this._rows);
        this._inactiveRowIds = null;
        this._rowState = {};
        if (this._rowIds.length === 0) return;
        this._labelRowCards();
        // A count written by anyone else (undo / redo, a Live morph) — the
        // rows, boxes and gates follow.
        this._onRowCountInput = (event) => {
            if (event.target && event.target.matches && event.target.matches("[data-row-count-mirror]")) {
                this._scheduleRecompute();
            }
        };
        this.element.addEventListener("input", this._onRowCountInput);
        // The first layout pass (_loadFontsThenLayout) syncs the rows.
    }

    /** "Řádek n" on every row field's "Všechna pole" card (the sheet shows
     *  section headings instead). Static: a slot keeps its position; row
     *  actions move VALUES between slots, never ids. */
    _labelRowCards() {
        if (!this.hasPanelTarget) return;
        const index = slotIndex(this._rows);
        Array.from(this.panelTarget.children).forEach((card) => {
            const hit = card.dataset.inputid ? index.get(card.dataset.inputid) : null;
            if (!hit || card.classList.contains("fill-popover--container")) return;
            const row = this._rows[hit.row];
            if (!row || row.max < 2) return;
            const name = card.querySelector(".fill-popover__name");
            if (!name || name.parentNode.querySelector(".fill-popover__row")) return;
            const badge = document.createElement("span");
            badge.className = "fill-popover__row";
            badge.textContent = `Řádek ${hit.slot + 1}`;
            name.after(badge);
        });
    }

    /**
     * Show the active rows only (boxes follow in reposition), refresh every
     * row control (↑ / ↓ / − per section, "+ Přidat řádek" + its reason,
     * the sheet's field count). Runs after every layout pass.
     */
    _syncRows() {
        if (!this._rowIds || this._rowIds.length === 0) return;
        const inactive = new Set();
        const state = {};
        this._rowIds.forEach((rowId) => {
            const row = this._rows[rowId];
            const count = this._rowCount(rowId, row);
            inactiveIds(row, count).forEach((id) => inactive.add(id));
            state[rowId] = { count, add: this._rowAddState(rowId, row, count) };
        });
        this._inactiveRowIds = inactive;
        this._rowState = state;

        if (this._openId && inactive.has(this._openId)) this.closePopover();
        if (!this.hasPanelTarget) return;
        const panel = this.panelTarget;

        Array.from(panel.children).forEach((element) => {
            const id = element.dataset.inputid || element.dataset.sectionId || null;
            element.classList.toggle("is-row-inactive", id !== null && inactive.has(id));
        });

        panel.querySelectorAll(".fill-sheet__section[data-row]").forEach((section) => {
            const row = this._rows[section.dataset.row];
            const rowState = state[section.dataset.row];
            if (!row || !rowState) return;
            const slot = parseInt(section.dataset.slot, 10);
            section.querySelectorAll("[data-row-action]").forEach((button) => {
                button.disabled = !canApply(row, rowState.count, button.dataset.rowAction, slot);
            });
        });
        if (this._rowSheet) this._rowSheet.refresh();

        panel.querySelectorAll("[data-fill-sheet-row-add]").forEach((holder) => {
            const rowState = state[holder.dataset.rowId];
            const button = holder.querySelector('[data-row-action="add"]');
            if (!rowState || !button) return;
            const ok = rowState.add.ok;
            // aria-disabled, not `disabled`: the reason must stay readable
            // (a disabled button gets no tooltip / focus in every browser).
            button.setAttribute("aria-disabled", ok ? "false" : "true");
            button.classList.toggle("is-disabled", !ok);
            button.title = ok ? "Přidat další řádek" : rowState.add.reason;
            const reason = holder.querySelector("[data-row-add-reason]");
            if (reason) {
                reason.textContent = ok ? "" : rowState.add.reason;
                reason.hidden = ok;
            }
        });

        panel.querySelectorAll("[data-fill-sheet]").forEach((head) => {
            const counter = head.querySelector(".fill-sheet__count");
            if (!counter) return;
            let entries = [];
            try {
                entries = JSON.parse(head.dataset.sheetEntries || "[]");
            } catch (err) {
                entries = [];
            }
            const fields = entries.filter((entry) => entry.kind === "field" && !inactive.has(entry.id)).length;
            counter.textContent = `${fields} ${fields >= 1 && fields <= 4 ? "pole" : "polí"}`;
        });

        if (this._sheetId !== null) this._positionSheet();
    }

    /** May one more row be added? Max first, then the height gate. */
    _rowAddState(rowId, row, count) {
        if (count >= row.max) {
            return { ok: false, reason: `Víc řádků šablona nedovoluje (nejvýš ${row.max}).` };
        }
        const fits = this._rowFits(rowId, count + 1);
        if (fits === false || (fits === null && count + 1 > (row.capacity || row.max))) {
            return { ok: false, reason: "Další řádek se už do oblasti nevejde." };
        }
        return { ok: true, reason: "" };
    }

    /**
     * The height gate: lay out every surface carrying the row with `count`
     * rows (the real measured heights, the slot's current — pristine —
     * values) and compare its overflow with the current one. A group's
     * dimensions share the count, so the smallest size decides; a document
     * page's row lives on its page only. Null when nothing could be measured.
     */
    _rowFits(rowId, count) {
        const layoutModule = window.WBoostContainerLayout;
        if (!layoutModule) return null;
        let probed = false;
        let fits = true;
        this._probeCounts = { [rowId]: count };
        try {
            (this._surfaces || []).forEach((surface) => {
                const data = surface.layout;
                if (!fits || !data || !data.inputs || !data.repeatRows || !data.repeatRows[rowId]) return;
                probed = true;
                const overflow = this._layoutSurface(surface, data, layoutModule, true);
                const now = typeof surface.overflow === "number" ? surface.overflow : 0;
                if (overflow !== null && overflow > now + 0.5) fits = false;
            });
        } finally {
            this._probeCounts = null;
        }
        return probed ? fits : null;
    }

    /** The "+ Řádek" chip: under the row's last ACTIVE slot on this surface,
     *  only while another row may be added. */
    _placeRowChip(chip, surface, scale) {
        const rowId = chip.dataset.rowChip;
        const row = this._rows[rowId];
        const rowState = this._rowState[rowId];
        if (!row || !rowState || !rowState.add.ok) {
            chip.hidden = true;
            return;
        }
        const slot = rowState.count - 1;
        let left = Infinity;
        let right = -Infinity;
        let bottom = -Infinity;
        Object.values(row.roles || {}).forEach((ids) => {
            const id = ids[slot];
            const frame = (surface.computed && surface.computed[id]) || null;
            if (!frame || frame.height <= 0) return;
            left = Math.min(left, frame.x);
            right = Math.max(right, frame.x + frame.width);
            bottom = Math.max(bottom, frame.y + frame.height);
        });
        if (!Number.isFinite(left)) {
            chip.hidden = true;
            return;
        }
        chip.hidden = false;
        chip.style.left = `${((left + right) / 2) * scale}px`;
        chip.style.top = `${bottom * scale}px`;
    }

    addRow(event) {
        this._rowAction(event, "add");
    }

    removeRow(event) {
        this._rowAction(event, "remove");
    }

    /** One row action = one permutation of the fill state = ONE undo step. */
    _rowAction(event, action) {
        if (event && event.preventDefault) {
            event.preventDefault();
            event.stopPropagation();
        }
        const rowId = event?.params?.row;
        const row = this._rows && this._rows[rowId];
        if (!row || !this._history) return;
        const slot = Number.isInteger(event.params.slot) ? event.params.slot : null;
        const count = this._rowCount(rowId, row);
        if (action === "add" && !this._rowAddState(rowId, row, count).ok) return;
        const to = Number.isInteger(event.params.to) ? event.params.to : null;
        const rowPlan = plan(row, count, action, slot, to);
        if (!rowPlan) return;

        const trigger = event.currentTarget || null;
        const chipSheet = trigger && trigger.dataset ? trigger.dataset.rowChipSheet || null : null;
        let focusSlot = Math.min(slot ?? 0, rowPlan.count - 1);
        if (action === "add") focusSlot = count;
        else if (action === "up") focusSlot = slot - 1;
        else if (action === "down") focusSlot = slot + 1;
        else if (action === "move") focusSlot = to;

        this._history.transact((state) => applyPlan(state, row, rowPlan, {
            pristineImage: (path, role, value) => pristineImageState(path, value, NEUTRAL_PLACEMENT),
        })).then(() => {
            if (this._rowSheet) this._rowSheet.permute(rowId, rowPlan.sources);
            this._recomputeLayout();
            this._afterRowAction(rowId, row, action, focusSlot, chipSheet);
        });
    }

    /** Keep the user where they act: a new row's first field, the moved
     *  row's same button, the removed row's place. The canvas chip opens
     *  the container sheet at the new row. */
    _afterRowAction(rowId, row, action, focusSlot, chipSheet) {
        const firstField = () => {
            for (const ids of Object.values(row.roles || {})) {
                const card = this.hasPanelTarget ? this._sheetCard(ids[focusSlot]) : null;
                if (card && !card.classList.contains("fill-popover--container")) return ids[focusSlot];
            }
            return null;
        };
        if (chipSheet && this._sheetId !== chipSheet) {
            const box = this._sheetBoxFor(chipSheet, null);
            const focus = firstField();
            this.openSheet({ params: { sheet: chipSheet, focus }, currentTarget: box, stopPropagation() {} });
            return;
        }
        if (this._sheetId === null || !this.hasPanelTarget) return;
        if (action === "add") {
            const focus = firstField();
            if (focus) this._focusSheetField(focus);
            return;
        }
        const section = Array.from(this.panelTarget.querySelectorAll(".fill-sheet__section[data-row]"))
            .find((element) => element.dataset.row === rowId && parseInt(element.dataset.slot, 10) === focusSlot);
        const button = section
            ? section.querySelector(action === "remove" ? '[data-row-action="remove"]' : "[data-row-grip]")
            : null;
        if (button && !button.disabled) {
            button.focus({ preventScroll: false });
            return;
        }
        const add = Array.from(this.panelTarget.querySelectorAll("[data-fill-sheet-row-add]"))
            .find((holder) => holder.dataset.rowId === rowId);
        const addButton = add ? add.querySelector("button") : null;
        if (addButton) addButton.focus({ preventScroll: false });
    }

    // --- Zpět / Znovu (fill_history.js) ---------------------------------------

    undo(event) {
        if (event) event.preventDefault();
        if (this._history) this._history.undo();
    }

    redo(event) {
        if (event) event.preventDefault();
        if (this._history) this._history.redo();
    }

    _updateHistoryButtons({ canUndo, canRedo }) {
        this.undoButtonTargets.forEach((button) => { button.disabled = !canUndo; });
        this.redoButtonTargets.forEach((button) => { button.disabled = !canRedo; });
    }

    /** The page's picture state owner: the single page's Fabric controller
     *  or the group / document page's placement controller (both expose
     *  historyState() / applyHistoryState()). */
    _imageHistorySource() {
        const app = this.application;
        for (const identifier of ["variant-image-fill", "group-fill"]) {
            const controller = app.getControllerForElementAndIdentifier(this.element, identifier);
            if (controller && typeof controller.historyState === "function") return controller;
        }
        return null;
    }

    /** Fields owned by the picture controller (restored by it, not here). */
    _isImageField(name) {
        return name.startsWith("images[") || name.startsWith("imagePlacements[");
    }

    /**
     * Every NAMED control of the fill form, keyed by name (a repeated name
     * gets `#n`), minus the page plumbing (`_…` tokens, the draft id, the
     * export format). Generic on purpose: a new kind of fill field is in
     * the history the day it gets a name.
     */
    _historyFields() {
        const imageSource = this._imageHistorySource();
        const fields = new Map();
        const seen = {};
        Array.from(this.element.elements || []).forEach((element) => {
            const name = element.name;
            if (!name || name.startsWith("_") || name === "draftVersionId" || name === "format") return;
            const type = (element.type || "").toLowerCase();
            if (["button", "submit", "reset", "file", "image"].includes(type)) return;
            if (imageSource && this._isImageField(name)) return;
            seen[name] = (seen[name] || 0) + 1;
            fields.set(seen[name] > 1 ? `${name}#${seen[name]}` : name, element);
        });
        return fields;
    }

    _historyFieldValue(element) {
        const type = (element.type || "").toLowerCase();
        if (type === "checkbox" || type === "radio") return element.checked ? (element.value || "on") : null;
        return element.value;
    }

    _historyState() {
        const fields = {};
        this._historyFields().forEach((element, key) => { fields[key] = this._historyFieldValue(element); });
        const imageSource = this._imageHistorySource();
        return { fields, images: imageSource ? imageSource.historyState() : null };
    }

    /**
     * Put a history step back THROUGH THE USER-EDIT PATH: each differing
     * field is written and gets the event a user edit fires (`change` for a
     * checkbox, `input` otherwise) — the Live model / group renderer, the
     * text echo and the settle hash react as to typing — and its editor UI
     * (textarea, WYSIWYG, checklist, font select, eye, swatches) is
     * re-synced from the value. Pictures go through their own controller.
     */
    async _applyHistoryState(state) {
        let serverEdit = false;
        const wanted = (state && state.fields) || {};
        this._historyFields().forEach((element, key) => {
            if (!(key in wanted)) return;
            const want = wanted[key];
            const type = (element.type || "").toLowerCase();
            if (type === "checkbox" || type === "radio") {
                const checked = want !== null;
                if (element.checked === checked) return;
                element.checked = checked;
                this._syncFieldUi(element);
                element.dispatchEvent(new Event("change", { bubbles: true }));
            } else {
                const value = want === null || want === undefined ? "" : String(want);
                if (element.value === value) return;
                element.value = value;
                this._syncFieldUi(element);
                element.dispatchEvent(new Event("input", { bubbles: true }));
            }
            serverEdit = true;
        });

        const imageSource = this._imageHistorySource();
        if (imageSource && state && state.images) {
            await imageSource.applyHistoryState(state.images);
        }
        this.element.querySelectorAll("[data-image-hide]").forEach((checkbox) => {
            const inputId = checkbox.getAttribute("data-image-hide");
            this._reflectHide(inputId, checkbox.checked);
            // A flowing slot's Live mirror is unnamed (not in the history):
            // it follows the restored picture checkbox.
            const mirror = this.element.querySelector(`[data-slot-hide-mirror="${inputId}"]`);
            if (mirror && mirror.checked !== checkbox.checked) {
                mirror.checked = checkbox.checked;
                mirror.dispatchEvent(new Event("change", { bubbles: true }));
                serverEdit = true;
            }
        });

        this._reanchorOpenPopover();
        this._scheduleRecompute();
        if (serverEdit) {
            // The settle veil, unless the pixels already on screen ARE this
            // state (undo + redo inside one debounce) — then no render may
            // come to take it down.
            const source = settleSourceFor(this.element);
            const serverHash = source ? source.getAttribute("data-state-hash") : null;
            if (serverHash === null || serverHash !== fillStateHash(this.element)) this._scheduleSpinner();
        }
        this.element.dispatchEvent(new CustomEvent("fill-history:restored", { bubbles: true }));
    }

    /** Re-sync the visible editor of one restored field from its value. */
    _syncFieldUi(element) {
        const textId = element.getAttribute("data-text-mirror");
        if (textId !== null) {
            const popover = this._popoverFor(textId);
            if (!popover) return;
            for (const identifier of ["rich-text-editor", "checklist-editor"]) {
                const host = popover.querySelector(`[data-controller~="${identifier}"]`);
                const controller = host && this.application.getControllerForElementAndIdentifier(host, identifier);
                if (controller && typeof controller.loadMirrorValue === "function") {
                    controller.loadMirrorValue(element.value);
                    return;
                }
            }
            const field = popover.querySelector("textarea.fill-popover__input");
            if (field) {
                field.value = element.value;
                this._autoGrow(field);
                this._updateCounter(textId, field);
            }
            return;
        }
        const fontId = element.getAttribute("data-font-mirror");
        if (fontId !== null) {
            const popover = this._popoverFor(fontId);
            const select = popover && popover.querySelector("select.fill-popover__font");
            if (select) select.value = element.value;
            return;
        }
        const hideId = element.getAttribute("data-hide-mirror");
        if (hideId !== null) {
            this._reflectHide(hideId, element.checked);
            return;
        }
        const shapeId = element.getAttribute("data-shape-color-mirror");
        if (shapeId !== null) {
            this._markShapeColor(shapeId, element.value);
            return;
        }
        if (element.hasAttribute("data-offset-mirror") && this._mover) this._mover.sync({ force: true });
    }

    // --- Live-preview spinner (single page; the group page has one per frame) --

    /** Show after a short idle so fast typing never flashes the veil per key. */
    _scheduleSpinner() {
        if (!this.hasSpinnerTarget) return;
        if (this._spinnerShowTimer) clearTimeout(this._spinnerShowTimer);
        this._spinnerShowTimer = setTimeout(() => this._showSpinner(), 300);
    }

    _showSpinner() {
        if (this._spinnerShowTimer) {
            clearTimeout(this._spinnerShowTimer);
            this._spinnerShowTimer = null;
        }
        if (!this.hasSpinnerTarget) return;
        this.spinnerTarget.classList.add("is-active");
        // Safety net: never let the spinner spin forever if a render signal is
        // missed (e.g. an unchanged data-src).
        if (this._spinnerTimeout) clearTimeout(this._spinnerTimeout);
        this._spinnerTimeout = setTimeout(() => this._hideSpinner(), 20000);
    }

    /** A settle render landed (Live's render:finished, or a source-span
     *  mutation as the belt). The veil goes only when the server pixels
     *  reflect the mirrors as they are NOW — the render's `data-state-hash`
     *  equals the client's (fill_state_hash.js, the echo's rest rule). A stale
     *  settle raced by typing keeps it up; Live guarantees one more render for
     *  the final state. No hash (pre-echo markup) counts as a match. */
    _settleRendered() {
        if (this._mover) {
            // A Live morph may have rewritten the offset mirrors (the server's
            // normalisation) without an input event — follow it.
            const signature = JSON.stringify(this._mover.allOffsets());
            if (signature !== this._offsetsSignature) {
                this._offsetsSignature = signature;
                this._scheduleRecompute();
            }
            this._mover.sync();
        }
        const source = settleSourceFor(this.element);
        const serverHash = source ? source.getAttribute("data-state-hash") : null;
        if (serverHash !== null && serverHash !== fillStateHash(this.element)) return;
        this._hideSpinner();
        // The pixels on screen ARE the current state: the move ghosts go.
        if (this._mover) this._mover.clearGhosts();
    }

    _hideSpinner() {
        if (this._spinnerShowTimer) {
            clearTimeout(this._spinnerShowTimer);
            this._spinnerShowTimer = null;
        }
        if (this._spinnerTimeout) {
            clearTimeout(this._spinnerTimeout);
            this._spinnerTimeout = null;
        }
        if (this.hasSpinnerTarget) this.spinnerTarget.classList.remove("is-active");
    }

    /**
     * Enter in a fill field must not submit the form (only Export downloads).
     * Every text field is MULTI-LINE (a <textarea>; values keep their "\n"),
     * so a plain Enter inserts a newline natively — a textarea never submits
     * its form. Ctrl/Cmd+Enter confirms the popover: handled once for every
     * editor (textarea, WYSIWYG, checklist) in `_onKeydown`. A single-line
     * <input> routed here keeps the old Enter = close.
     */
    blockEnter(event) {
        if (event.key !== "Enter" || event.target instanceof HTMLTextAreaElement) return;
        event.preventDefault();
        this.closePopover();
    }

    // --- Positioning ---------------------------------------------------------

    reposition() {
        this._updateZoomBox();
        const z = this._zoom || 1;

        (this._surfaces || []).forEach((surface) => {
            const scale = this._scaleFor(surface);
            const previewRect = surface.preview ? surface.preview.getBoundingClientRect() : null;
            const previewWidth = previewRect ? previewRect.width / z : 0;
            const previewHeight = previewRect ? previewRect.height / z : 0;
            // "Near an edge" in UNSCALED stage px for a ~16 screen-px margin:
            // the clusters are counter-scaled to a constant on-screen size.
            const edge = 18 / z;

            surface.boxes.forEach((box) => {
                const frame = this._inactiveRowIds && !box.dataset.sheetBox && this._inactiveRowIds.has(box.dataset.inputid)
                    ? null
                    : this._boxFrame(box, surface);
                if (!frame) {
                    box.style.display = "none";
                    return;
                }
                box.style.display = "";
                const left = frame.x * scale;
                const top = frame.y * scale;
                const right = (frame.x + frame.width) * scale;
                box.style.left = `${left}px`;
                box.style.top = `${top}px`;
                box.style.width = `${frame.width * scale}px`;
                box.style.height = `${frame.height * scale}px`;

                this._placeChrome(box, { left, top, right, bottom: top + frame.height * scale }, previewWidth, previewHeight, edge);
            });
            if (this._rowIds && this._rowIds.length > 0) {
                surface.el.querySelectorAll("[data-row-chip]").forEach((chip) => this._placeRowChip(chip, surface, scale));
            }
        });
        this._separateIcons();

        if (this._mover) this._mover.reposition();
        this._reanchorOpenPopover();
    }

    /**
     * Edge-aware chrome (pencil / eye cluster + name tag): anchor it to the
     * part of the box that is ON the canvas, never to the box itself. A frame
     * may run off the artwork (the designer bled a photo past the top edge:
     * box top < 0), and the stage's viewport clips everything past the canvas
     * — so "inside the box" alone still left the pencil half cut off. The
     * visible rect's insets go to CSS vars the cluster + tag offset by
     * (fill.css), and the inside / flip-left decisions are taken against it.
     */
    _placeChrome(box, rect, previewWidth, previewHeight, edge) {
        if (!(previewWidth > 0)) {
            box.classList.remove("fill-box--tools-inside", "fill-box--tools-left");
            return;
        }
        const height = previewHeight > 0 ? previewHeight : Infinity;
        const visible = {
            left: Math.max(rect.left, 0),
            top: Math.max(rect.top, 0),
            right: Math.min(rect.right, previewWidth),
            bottom: Math.min(rect.bottom, height),
        };
        box.style.setProperty("--fill-vis-top", `${visible.top - rect.top}px`);
        box.style.setProperty("--fill-vis-left", `${visible.left - rect.left}px`);
        box.style.setProperty("--fill-vis-right", `${rect.right - visible.right}px`);

        const nearTop = visible.top < edge;
        const nearRight = previewWidth - visible.right < edge;
        const nearLeft = visible.left < edge;
        // Flip the cluster to the left corner when the right one is at the
        // edge; tuck it INSIDE when it would still hang off (top, or both sides).
        box.classList.toggle("fill-box--tools-left", nearRight && !nearLeft);
        box.classList.toggle("fill-box--tools-inside", nearTop || (nearRight && nearLeft));
    }

    /**
     * No icon may cover another (fill_icon_layout.js decides who yields and
     * where to). Runs after every box + chip has its place: reads all rects
     * first, then writes — one layout pass per call. Screen px relative to
     * the preview; the shift goes to `--fill-shift-x/y` in the stage's
     * unscaled px (fill.css `translate`). Frozen while an element is dragged:
     * icons hopping around the pointer would be noise; the release re-runs it.
     */
    _separateIcons() {
        if (this._mover && this._mover.dragging) return;
        const z = this._zoom || 1;

        (this._surfaces || []).forEach((surface) => {
            if (!surface.preview) return;
            const origin = surface.preview.getBoundingClientRect();
            if (!(origin.width > 0) || !(origin.height > 0)) return;
            const local = (rect) => ({ x: rect.left - origin.left, y: rect.top - origin.top, width: rect.width, height: rect.height });

            const entries = [];
            surface.boxes.forEach((box) => {
                const tools = box.querySelector(".fill-box__tools");
                if (!tools) return;
                const rect = local(tools.getBoundingClientRect());
                if (!(rect.width > 0)) return; // hidden box / every tool hidden / "Náhled"
                const shift = box._iconShift || { dx: 0, dy: 0 };
                rect.x -= shift.dx * z;
                rect.y -= shift.dy * z;
                const frame = local(box.getBoundingClientRect());
                // A movable element may be off the canvas: its icons wait at
                // the nearest edge, or it could never be dragged back.
                const home = { dx: 0, dy: 0 };
                if (box.querySelector("[data-move-tool]")) {
                    home.dx = Math.min(Math.max(rect.x, 0), Math.max(0, origin.width - rect.width)) - rect.x;
                    home.dy = Math.min(Math.max(rect.y, 0), Math.max(0, origin.height - rect.height)) - rect.y;
                    rect.x += home.dx;
                    rect.y += home.dy;
                }
                const left = Math.max(frame.x, 0);
                const top = Math.max(frame.y, 0);
                // The DESIGNED size, so typing never swaps two icons' places.
                const designed = parseFloat(box.dataset.frameWidth) * parseFloat(box.dataset.frameHeight);
                const perCanvasPx = surface.canvasWidth > 0 ? origin.width / surface.canvasWidth : 1;
                entries.push({
                    box,
                    rect,
                    home,
                    frame: {
                        x: left,
                        y: top,
                        width: Math.max(0, Math.min(frame.x + frame.width, origin.width) - left),
                        height: Math.max(0, Math.min(frame.y + frame.height, origin.height) - top),
                    },
                    area: Number.isFinite(designed) ? designed : (frame.width * frame.height) / (perCanvasPx * perCanvasPx),
                });
            });
            const chips = Array.from(surface.el.querySelectorAll("[data-row-chip]"))
                .map((chip) => local(chip.getBoundingClientRect()))
                .filter((rect) => rect.width > 0);

            placeIcons(
                entries.map(({ rect, frame, area }) => ({ rect, box: frame, area })),
                { width: origin.width, height: origin.height },
                chips,
            ).forEach((shift, index) => {
                const { box, home } = entries[index];
                const dx = shift.dx + home.dx;
                const dy = shift.dy + home.dy;
                box._iconShift = { dx: dx / z, dy: dy / z };
                box.style.setProperty("--fill-shift-x", `${dx / z}px`);
                box.style.setProperty("--fill-shift-y", `${dy / z}px`);
            });
        });
    }

    /** Display px per canvas px on one surface. Divides by zoom: the box
     *  positions are in the stage's UNSCALED coords; the CSS transform then
     *  scales them along with the preview. */
    _scaleFor(surface) {
        if (!surface.preview || !surface.canvasWidth) return 1;
        const rect = surface.preview.getBoundingClientRect();
        const width = rect.width / (this._zoom || 1);
        return width > 0 ? width / surface.canvasWidth : 1;
    }

    _positionPopover(popover, box) {
        // The user dragged it somewhere deliberately — keep it put (fixed, so it
        // stays in the viewport regardless of scroll/zoom) until it's closed.
        if (isDragged(popover)) return;
        if (!box) return;
        const boxRect = box.getBoundingClientRect();
        const margin = 8;

        // The popover is position:fixed OUTSIDE the zoom-scaled stage and the
        // scrolling viewport (so no ancestor can clip it): position it directly
        // in viewport coordinates, preferring below the box, flipping above it
        // when there is more room there, and ALWAYS clamping it fully on-screen.
        let top = boxRect.bottom + margin;
        let left = boxRect.left;

        popover.style.top = `${top}px`;
        popover.style.left = `${left}px`;

        const pRect = popover.getBoundingClientRect();

        // Prefer below the box; flip above when below would overflow the
        // viewport bottom and there is room above.
        if (top + pRect.height > window.innerHeight - margin) {
            const aboveTop = boxRect.top - pRect.height - margin;
            if (aboveTop >= margin) top = aboveTop;
        }

        // Whatever the anchor, the popover must stay fully on-screen — even
        // when the box itself is scrolled out of the viewport.
        top = Math.max(margin, Math.min(top, window.innerHeight - pRect.height - margin));
        left = Math.max(margin, Math.min(left, window.innerWidth - pRect.width - margin));

        popover.style.top = `${top}px`;
        popover.style.left = `${left}px`;
    }

    _applyPreviewSrc() {
        if (!this.hasPreviewTarget || this.previewTarget.tagName !== "IMG") return;
        const src = this.previewSourceTarget.getAttribute("data-src");
        if (src && this.previewTarget.getAttribute("src") !== src) {
            this.previewTarget.addEventListener("load", this._boundReposition, { once: true });
            this.previewTarget.setAttribute("src", src);
        }
    }

    // --- Container reflow (live-tracking boxes) -------------------------------

    /** Load the project fonts, then (re)measure — glyph widths measured with a
     *  fallback face would put the boxes at wrong reflowed positions. An
     *  immediate first pass runs anyway so the overlay isn't frameless while
     *  fonts download. Mirrors the editor's loadFonts + font-cache flush. */
    _loadFontsThenLayout() {
        this._recomputeLayout();
        const families = this.hasFontsValue ? this.fontsValue : [];
        Promise.all(
            families.map((family) => document.fonts.load(`16px "${family}"`).catch(() => {})),
        )
            .then(() => (document.fonts && document.fonts.ready) || null)
            .then(() => {
                try {
                    cache.clearFontCache();
                } catch (err) {
                    // Non-fatal — remeasure below still improves on the fallback.
                }
                (this._surfaces || []).forEach((surface) => surface.measureBoxes.clear());
                this._recomputeLayout();
            });
    }

    /** Coalesce bursts (every keystroke) into one recompute. setTimeout, NOT
     *  requestAnimationFrame: rAF never fires in a hidden tab (Chrome pauses
     *  it), which would freeze the boxes for anything driving the page
     *  headlessly/backgrounded. */
    _scheduleRecompute() {
        if (this._recomputeQueued) return;
        this._recomputeQueued = true;
        setTimeout(() => {
            this._recomputeQueued = false;
            this._recomputeLayout();
        }, 30);
    }

    /**
     * Mirror of the export render's text pipeline, run once PER SURFACE:
     * transform each input's current value the way ResolveTextOverrides does
     * (truncate to maxLength, uppercase), measure the wrapped height with an
     * offscreen Fabric Textbox in that dimension's designed box, then run the
     * SAME two-phase shared container layout the server render runs — over
     * geometry POJOs built from that dimension's designed frames (fillable
     * texts) and decorative-member frames (icons/separators the server ships
     * in `decorations`), so nesting, uniform gaps and attachments all mirror
     * the render exactly. Results land in the surface's computed frames
     * (consumed by _frameOf → reposition) and in the overflow UI state — the
     * worst overflow of any dimension gates the export.
     */
    _recomputeLayout() {
        const layoutModule = window.WBoostContainerLayout;
        if (!layoutModule) {
            // No reflow mirror: the rows still show / hide (the gate falls
            // back to the server's designed capacity).
            this._syncRows();
            return;
        }

        let worstOverflow = null;

        (this._surfaces || []).forEach((surface) => {
            const data = surface.layout;
            if (!data || !data.inputs) return;
            const surfaceOverflow = this._layoutSurface(surface, data, layoutModule);
            surface.overflow = surfaceOverflow;
            // Group page: flag WHICH dimension overflows in its card header —
            // the signal that stays on the screen in "Náhled" mode.
            const badge = surface.el.closest(".card")?.querySelector("[data-fill-overflow-badge]");
            if (badge) badge.classList.toggle("d-none", surfaceOverflow === null);
            if (surfaceOverflow !== null && (worstOverflow === null || surfaceOverflow > worstOverflow)) {
                worstOverflow = surfaceOverflow;
            }
        });

        this._setOverflowState(worstOverflow);
        this._publishSlots();
        this._syncRows();
        this.reposition();
    }

    /**
     * Hand every surface's laid-out image SLOTS (container members, plan
     * P2a) to the page's picture owner — the single page's Fabric controller
     * moves the live picture + its frame clip, the group / document page's
     * placement controller its ghost + toolbar frame. Per surface (by
     * `data-variant-id`): inputId → `{ dy, collapsed }`, the frame's shift
     * from its designed top and whether the flow collapsed it (a hidden
     * container, a hidden host text — NOT the slot's own hide, which its
     * owner already knows). Sent only when something changed.
     */
    _publishSlots() {
        const surfaces = {};
        (this._surfaces || []).forEach((surface) => {
            const variantId = surface.el.dataset.variantId || "";
            if (surface.slots && Object.keys(surface.slots).length > 0) surfaces[variantId] = surface.slots;
        });
        const signature = JSON.stringify(surfaces);
        if (signature === this._slotsSignature) return;
        this._slotsSignature = signature;
        for (const identifier of ["variant-image-fill", "group-fill"]) {
            const controller = this.application.getControllerForElementAndIdentifier(this.element, identifier);
            if (controller && typeof controller.slotsLaidOut === "function") controller.slotsLaidOut(surfaces);
        }
    }

    /** One surface's reflow pass; returns its worst container overflow in
     *  canvas px (null = everything fits). */
    _layoutSurface(surface, data, layoutModule, probe = false) {
        const inputs = data.inputs;
        const computed = {};

        // User moves, baked BEFORE phase A like the render's bake
        // (ElementOffsets::bake): inputId → [dx, dy], a moved container's
        // whole deep tree included. Empty without movable elements.
        const moveModule = window.WBoostElementMove;
        const deltas = this._mover && moveModule && typeof moveModule.deltas === "function"
            ? moveModule.deltas(data.containers || [], this._offsets(surface))
            : {};
        surface.deltas = deltas;
        const dxOf = (inputId) => (deltas[inputId] ? deltas[inputId][0] : 0);
        const dyOf = (inputId) => (deltas[inputId] ? deltas[inputId][1] : 0);

        Object.keys(inputs).forEach((inputId) => {
            const def = inputs[inputId];
            if (!def.frame) return;
            let height = def.frame.height;
            if (!def.locked && def.style) {
                height = this._measureHeight(surface, inputId, this._currentValue(inputId, def), def);
            }
            computed[inputId] = { x: def.frame.x + dxOf(inputId), y: def.frame.y + dyOf(inputId), width: def.frame.width, height };
        });

        // Phase A over DESIGNED geometry (the anchor snapshot), phase B over
        // the measured heights + fill-time hides — the render's exact split.
        // A hidden CONTAINER hides its whole tree (the server's expansion,
        // shipped as `containerHides`), collapsing exactly like hidden members.
        const containerHidden = this._containerHiddenIds(data);
        const textPojos = {};
        const pojos = [];
        Object.keys(inputs).forEach((inputId) => {
            const def = inputs[inputId];
            if (!def.frame) return;
            const pojo = {
                type: 'textbox',
                inputId,
                _designedTop: def.frame.y + dyOf(inputId),
                top: def.frame.y + dyOf(inputId),
                left: def.frame.x + dxOf(inputId),
                width: def.frame.width,
                height: def.frame.height,
                scaleX: 1,
                scaleY: 1,
                visible: true,
            };
            textPojos[inputId] = pojo;
            pojos.push(pojo);
        });
        // Fillable image SLOTS ride along as fixed boxes too (`slot: true`,
        // plan P2a) — their final top / visibility is read back below.
        const slotPojos = {};
        Object.keys(data.decorations || {}).forEach((inputId) => {
            const decoration = data.decorations[inputId];
            if (!decoration || !decoration.frame) return;
            const isSlot = decoration.slot === true;
            const pojo = {
                type: 'image',
                imagePlaceholder: isSlot,
                inputId,
                _designedTop: decoration.frame.y + dyOf(inputId),
                top: decoration.frame.y + dyOf(inputId),
                left: decoration.frame.x + dxOf(inputId),
                width: decoration.frame.width,
                height: decoration.frame.height,
                scaleX: 1,
                scaleY: 1,
                visible: true,
                _containerHidden: containerHidden.has(inputId),
            };
            pojos.push(pojo);
            if (isSlot) slotPojos[inputId] = { pojo, frame: decoration.frame };
        });

        const containers = this._mover && moveModule && typeof moveModule.movedContainers === "function"
            ? moveModule.movedContainers(data.containers || [], this._offsets(surface))
            : data.containers || [];
        const prepared = layoutModule.prepareFabricContainers(pojos, containers, {
            canvasHeight: typeof data.canvasHeight === 'number' ? data.canvasHeight : null,
        });

        Object.keys(textPojos).forEach((inputId) => {
            const pojo = textPojos[inputId];
            if (computed[inputId]) {
                pojo.height = computed[inputId].height;
            }
            if (this._isHidden(inputId) || containerHidden.has(inputId)) {
                pojo.visible = false;
            }
        });
        // Decorations hide AFTER phase A too (a fill-time hide, not a design
        // one) — the render applies the same expansion to them; a slot also
        // by its own eye (the render collapses a hidden member slot the same
        // way, after its designed-geometry snapshot).
        pojos.forEach((pojo) => {
            if (pojo._containerHidden) pojo.visible = false;
        });
        Object.keys(slotPojos).forEach((inputId) => {
            if (this._isImageHidden(inputId)) slotPojos[inputId].pojo.visible = false;
        });

        const results = layoutModule.applyFabricLayout(prepared);

        let worstOverflow = null;
        const overflowIds = new Set();

        results.filter((result) => !result.nested).forEach((result) => {
            const flow = result.textFlow || [];
            flow.forEach((entry, i) => {
                if (!computed[entry.inputId]) return;
                if (entry.top !== null) {
                    computed[entry.inputId].y = entry.top;
                } else {
                    // Hidden member: collapse the box to a zero-height line at
                    // its would-be flow position so the eye stays reachable.
                    const nextVisible = flow.slice(i + 1).find((e) => e.top !== null);
                    computed[entry.inputId].y = nextVisible ? nextVisible.top : result.contentBottom;
                    computed[entry.inputId].height = 0;
                }
            });

            if (result.overflowPx > 0.5) {
                flow.forEach((entry) => {
                    if (computed[entry.inputId]) overflowIds.add(entry.inputId);
                });
                if (worstOverflow === null || result.overflowPx > worstOverflow) {
                    worstOverflow = result.overflowPx;
                }
            }
        });

        // A probe (the "+ Přidat řádek" gate) only wants the overflow — the
        // surface's live geometry stays untouched.
        if (probe) return worstOverflow;

        // Slots: the box follows the moved frame; a collapsed slot (its own
        // hide, a hidden container, a hidden host text) becomes a zero-height
        // line where the flow closed over it, like a hidden text's box.
        const slots = {};
        Object.keys(slotPojos).forEach((inputId) => {
            const { pojo, frame } = slotPojos[inputId];
            const visible = pojo.visible !== false;
            // dx: a moved root carries its slots sideways too (M3).
            slots[inputId] = {
                dx: pojo.left - frame.x,
                dy: visible ? pojo.top - frame.y : 0,
                collapsed: !visible && !this._isImageHidden(inputId),
            };
            computed[inputId] = visible
                ? { x: pojo.left, y: pojo.top, width: frame.width, height: frame.height }
                : { x: pojo.left, y: this._collapsedSlotTop(inputId, frame, pojos, data.containers || [], layoutModule), width: frame.width, height: 0 };
        });
        surface.slots = slots;

        surface.computed = computed;
        surface.boxes.forEach((box) => {
            const overflowing = box.dataset.sheetBox
                ? this._sheetMemberIds(box).some((id) => overflowIds.has(id))
                : overflowIds.has(box.dataset.inputid);
            box.classList.toggle("fill-box--overflow", overflowing);
        });

        return worstOverflow;
    }

    /** The value the server would render: mirror value, capped + uppercased.
     *  Returns { text, runs } — `runs` is non-null only for a rich-text input
     *  whose mirror carries the {"runs":[...]} envelope; the shared module
     *  mirrors the server's truncate-then-uppercase pipeline so the measured
     *  wrap matches the render. */
    _currentValue(inputId, def) {
        const mirror = this.element.querySelector(`[data-text-mirror="${inputId}"]`);
        const raw = mirror ? mirror.value : "";
        const module = window.WBoostRichTextRuns;
        // The whole-text font choice ("" / no mirror = the designed face).
        const fontMirror = this.element.querySelector(`[data-font-mirror="${inputId}"]`);
        const fontFamily = fontMirror && fontMirror.value !== "" ? fontMirror.value : null;

        if (def.richText && module) {
            const blocksModule = window.WBoostRichTextBlocks;
            let runs = null;
            let lines = null;
            const trimmed = raw.trim();
            if (trimmed.startsWith("{")) {
                try {
                    const decoded = JSON.parse(trimmed);
                    if (decoded && Array.isArray(decoded.runs)) {
                        runs = module.normalize(decoded.runs);
                        if (def.lists && Array.isArray(decoded.lines)) {
                            lines = decoded.lines;
                        }
                    }
                } catch (err) {
                    // Not an envelope — treat as plain text below.
                }
            }
            if (runs === null) {
                runs = raw === "" ? [] : module.normalize([{ text: raw }]);
            }
            if (Number.isInteger(def.maxLength) && def.maxLength > 0) {
                runs = module.truncate(runs, def.maxLength);
            }
            if (def.uppercase) {
                runs = module.upper(runs);
            }
            // Re-fit the line types to the (possibly truncated) text — null
            // when no list lines survive, mirroring the server's RichText.
            lines = lines && blocksModule ? blocksModule.normalizeLines(runs, lines) : null;
            return {
                text: module.plainText(runs),
                runs: module.isStyled(runs) || lines ? runs : null,
                lines,
                fontFamily,
            };
        }

        let value = raw;
        if (Number.isInteger(def.maxLength) && def.maxLength > 0 && value.length > def.maxLength) {
            value = value.slice(0, def.maxLength);
        }
        if (def.uppercase) {
            value = value.toUpperCase();
        }
        return { text: value, runs: null, fontFamily };
    }

    _isHidden(inputId) {
        const mirror = this.element.querySelector(`[data-hide-mirror="${inputId}"]`);
        return Boolean(mirror && mirror.checked);
    }

    /** An image slot's own eye (the picture checkbox — every fill page has
     *  one per hidable slot). */
    _isImageHidden(inputId) {
        const checkbox = this.element.querySelector(`[data-image-hide="${inputId}"]`);
        return Boolean(checkbox && checkbox.checked);
    }

    /** Where a collapsed slot's zero-height box sits: the top of the first
     *  still-visible member laid out at or below its designed top (texts and
     *  other non-text members alike — the item that closed the gap), else
     *  its designed top. Approximate by design: it only parks the eye. */
    _collapsedSlotTop(inputId, frame, pojos, containers, layoutModule) {
        const owner = containers.find((c) => Array.isArray(c.memberInputIds) && c.memberInputIds.includes(inputId));
        const root = owner ? layoutModule.rootOf(containers, owner.id) : null;
        if (!root) return frame.y;
        const treeIds = new Set();
        const walk = (container, seen) => {
            if (!container || seen.has(container.id)) return;
            seen.add(container.id);
            (container.memberInputIds || []).forEach((id) => treeIds.add(id));
            layoutModule.childContainersOf(containers, container).forEach((child) => walk(child, seen));
        };
        walk(root, new Set());

        let best = null;
        pojos.forEach((pojo) => {
            if (pojo.visible === false || !treeIds.has(pojo.inputId) || pojo._designedTop < frame.y) return;
            if (best === null || pojo._designedTop < best.designedTop) best = { designedTop: pojo._designedTop, top: pojo.top };
        });
        return best ? best.top : frame.y;
    }

    /** Member inputIds of every hidden container of one surface — the
     *  `containerHides` map (container id → deep member ids, built by the
     *  server's expansion) filtered by the checked container mirrors. */
    _containerHiddenIds(data) {
        const hidden = new Set();
        const map = (data && data.containerHides) || {};
        Object.keys(map).forEach((containerId) => {
            if (!this._isHidden(containerId)) return;
            (map[containerId] || []).forEach((inputId) => hidden.add(inputId));
        });
        // Repeatable rows (container-rows P2): the server materialises `max`
        // rows and hides the unused ones — `repeatRows` (row id → {min, max,
        // default, slots: deep member ids per slot}) + the `rowCounts[<id>]`
        // mirror give the overlay the render's exact hide set.
        const rows = (data && data.repeatRows) || {};
        Object.keys(rows).forEach((rowId) => {
            const row = rows[rowId] || {};
            const slots = Array.isArray(row.slots) ? row.slots : [];
            slots.slice(this._rowCount(rowId, row)).forEach((members) => {
                (members || []).forEach((inputId) => hidden.add(inputId));
            });
        });
        return hidden;
    }

    /** How many rows of a repeatable row the fill shows: its `rowCounts`
     *  mirror clamped to [min, max] (the server's normalisation), else the
     *  designer's default. */
    _rowCount(rowId, row) {
        if (this._probeCounts && Object.prototype.hasOwnProperty.call(this._probeCounts, rowId)) {
            return this._probeCounts[rowId];
        }
        const mirror = this.element.querySelector(`[data-row-count-mirror="${rowId}"]`);
        const parsed = mirror ? parseInt(mirror.value, 10) : NaN;
        const count = Number.isFinite(parsed) ? parsed : row.default;
        return Math.max(row.min || 1, Math.min(row.max || 1, count || 1));
    }

    /** Wrapped height of the value in the input's designed box on ONE surface
     *  (reused offscreen Textbox per surface + input — never added to a
     *  canvas, Fabric measures detached). `value` is { text, runs } from
     *  _currentValue: styled runs are applied as per-character styles (a bold
     *  face wraps wider!) via the shared module — and cleared again when the
     *  value flips back to plain, or the box would keep measuring with stale
     *  styling. */
    _measureHeight(surface, inputId, value, def) {
        try {
            let box = surface.measureBoxes.get(inputId);
            if (!box) {
                box = new Textbox("", {
                    width: def.frame.width,
                    fontFamily: def.style.fontFamily,
                    fontSize: def.style.fontSize,
                    lineHeight: def.style.lineHeight,
                    charSpacing: def.style.charSpacing,
                    splitByGrapheme: false,
                    // „Pozadí textu“: padding / gap / fixed height are part
                    // of the box the render reflows with.
                    textBackground: def.style.textBackground || null,
                });
                surface.measureBoxes.set(inputId, box);
            }

            // The user's font choice re-wraps the box exactly as the render
            // applies it (before the text); no pick = the designed face.
            const fontFamily = value.fontFamily || def.style.fontFamily;
            if (box.fontFamily !== fontFamily) {
                box.set({ fontFamily });
            }

            const module = window.WBoostRichTextRuns;
            const blocksModule = window.WBoostRichTextBlocks;

            // Lists → the value renders as a BLOCK STACK, not a single wrapped
            // textbox: mirror the server's stack layout with the same shared
            // module, measuring each fragment on the cached offscreen box
            // (paragraphs at full width, items at the indented width).
            if (value.lines && value.runs && blocksModule && module && def.listStyle) {
                const blocks = blocksModule.groupBlocks(value.runs, value.lines);
                // „Pozadí textu“: each element measures with its own
                // background (items indent through their left padding).
                const designedBackground = def.style.textBackground || null;
                const measure = (fragmentRuns, width, elementBackground) => {
                    box.set({ width, textBackground: elementBackground || designedBackground });
                    module.applyToTextbox(box, fragmentRuns, util.stylesFromArray);
                    return box.height;
                };
                // Same leading compensation the render template applies —
                // Fabric omits the last line's leading per Textbox, and each
                // stack element is one (see rich_text_blocks.js).
                const fontSizeMult = typeof box._fontSizeMult === "number" ? box._fontSizeMult : 1.13;
                const lineLeading = Math.max(0, def.style.fontSize * fontSizeMult * (def.style.lineHeight - 1));
                const background = designedBackground && window.WBoostFabricTextBackground
                    ? window.WBoostFabricTextBackground.normalize(designedBackground)
                    : null;
                const layout = blocksModule.layoutStack(
                    blocks,
                    def.listStyle,
                    { width: def.frame.width, lineLeading, background },
                    measure,
                );
                box.set({ width: def.frame.width, textBackground: designedBackground });
                return layout.height;
            }

            if (value.runs && module) {
                module.applyToTextbox(box, value.runs, util.stylesFromArray);
            } else if (module) {
                module.clearStyles(box);
                box.set({ text: value.text });
                box.initDimensions();
            } else {
                box.set({ text: value.text });
            }
            return box.height;
        } catch (err) {
            return def.frame.height;
        }
    }

    _setOverflowState(worstOverflow) {
        const overflowing = worstOverflow !== null;
        if (this.hasOverflowAlertTarget) {
            this.overflowAlertTarget.classList.toggle("d-none", !overflowing);
            if (overflowing) {
                this.overflowAlertTarget.textContent =
                    `Texty se nevejdou do vymezené oblasti (přesah ${Math.ceil(worstOverflow)} px). Zkraťte prosím zvýrazněné texty.`;
            }
        }
        this.exportButtonTargets.forEach((button) => {
            button.disabled = overflowing;
            button.title = overflowing
                ? "Zkraťte texty, které se nevejdou do vymezené oblasti"
                : "";
        });
    }

    // --- helpers -------------------------------------------------------------

    _frameOf(box, surface) {
        // Live frames win over the static designer frame baked into the data
        // attributes: image slots track their picked image's visible bbox,
        // text slots their container-reflowed / measured position.
        const image = this._imageFrames ? this._imageFrames[box.dataset.inputid] : null;
        if (image) return image;
        const computed = surface && surface.computed ? surface.computed[box.dataset.inputid] : null;
        if (computed) return computed;

        const x = parseFloat(box.dataset.frameX);
        const y = parseFloat(box.dataset.frameY);
        const w = parseFloat(box.dataset.frameWidth);
        const h = parseFloat(box.dataset.frameHeight);
        if ([x, y, w, h].some((v) => Number.isNaN(v))) return null;
        // A designed frame (shape, decorative image, a locked text without a
        // reflow entry) follows the user's move like the render's bake.
        const delta = surface && surface.deltas ? surface.deltas[box.dataset.inputid] : null;
        if (delta) return { x: x + delta[0], y: y + delta[1], width: w, height: h };
        return { x, y, width: w, height: h };
    }

    /** The input's first (visible) box — the anchor when no specific one was
     *  clicked (a layers-panel row). */
    _boxFor(inputId) {
        const boxes = this._boxesFor(inputId);
        return boxes.find((box) => box.style.display !== "none") || boxes[0] || null;
    }

    /** Every box of an input — one per surface carrying it. */
    _boxesFor(inputId) {
        return this.boxTargets.filter((b) => b.dataset.inputid === inputId);
    }

    _popoverFor(inputId) {
        return this.popoverTargets.find((p) => p.dataset.inputid === inputId) || null;
    }

    _modalFor(inputId) {
        return this.modalTargets.find((m) => m.dataset.imageModal === inputId) || null;
    }
}
