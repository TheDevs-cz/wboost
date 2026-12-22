import { Controller } from "@hotwired/stimulus";

import { percentToSlider, sliderToPercent } from './canvas_geometry.js';
import { designHeight } from './canvas_viewport.js';

// Fabric's native default line-height multiplier. New textboxes are created
// with this value and legacy boxes with no explicit lineHeight fall back to it,
// so the field is never blank and the export renders identically.
export const DEFAULT_LINE_HEIGHT = 1.16;

/**
 * Font / size / colour / alignment / decoration / max-length / line-height
 * controls for the active textbox. These fields live inside the floating text
 * popover; the popover's visibility is owned by canvas-floating-toolbar, so this
 * controller only populates the fields when a textbox is selected.
 */
export default class extends Controller {
    static outlets = ["canvas-editor"];
    static targets = [
        "fontFamily", "fontSize", "fontColor", "swatch", "colorPicker",
        "textAlign", "textDecoration", "maxLength", "maxLengthHint", "lineHeight",
        // Mini-toolbar font size slider (hidden for anything but a text).
        "quickSize", "sizeSlider", "sizeValue",
    ];

    static values = {
        defaultFontFamily: { type: String, default: "" },
    };

    canvasEditorOutletConnected(outlet) {
        // Keep the "znaků na řádek" hint in sync while the designer resizes the
        // box (width → wrap capacity) or edits its text — the field-driven
        // recompute below covers font/size/limit changes, these cover the
        // canvas-side geometry changes.
        this._refreshHint = () => {
            const active = outlet.canvas.getActiveObject();
            if (active && (active.type || '').toLowerCase() === 'textbox') this._updateMaxLengthHint();
        };
        outlet.canvas.on('object:resizing', this._refreshHint);
        outlet.canvas.on('object:scaling', this._refreshHint);
        outlet.canvas.on('object:modified', this._refreshHint);
        outlet.canvas.on('text:changed', this._refreshHint);

        this.updateFromSelection({ detail: { activeObject: outlet.canvas.getActiveObject() } });
    }

    canvasEditorOutletDisconnected(outlet) {
        if (!this._refreshHint || !outlet.canvas) return;
        outlet.canvas.off('object:resizing', this._refreshHint);
        outlet.canvas.off('object:scaling', this._refreshHint);
        outlet.canvas.off('object:modified', this._refreshHint);
        outlet.canvas.off('text:changed', this._refreshHint);
    }

    updateFromSelection(event) {
        const activeObject = event.detail.activeObject;
        const isTextbox = activeObject && (activeObject.type || '').toLowerCase() === 'textbox';

        this._syncSizeSlider(isTextbox ? activeObject : null);
        if (!isTextbox) {
            return;
        }

        if (this.hasFontSizeTarget) {
            this.fontSizeTarget.value = activeObject.fontSize;
        }
        if (this.hasFontColorTarget) {
            this.fontColorTarget.value = activeObject.fill || '#000000';
        }
        this._syncColorUi(activeObject.fill || '#000000');
        if (this.hasTextAlignTarget) {
            this.textAlignTarget.value = activeObject.textAlign;
        }
        if (this.hasFontFamilyTarget) {
            this.fontFamilyTarget.value = activeObject.fontFamily || this.defaultFontFamilyValue;
        }
        if (this.hasTextDecorationTarget) {
            // Read the modern boolean props — `textDecoration` was removed from
            // Fabric ages ago, so reading it always yielded 'none' and the
            // dropdown never reflected an underlined/struck-through selection.
            this.textDecorationTarget.value = activeObject.underline ? 'underline'
                : activeObject.linethrough ? 'line-through'
                : activeObject.overline ? 'overline'
                : 'none';
        }
        if (this.hasMaxLengthTarget) {
            this.maxLengthTarget.value = activeObject.maxLength || '';
        }
        if (this.hasLineHeightTarget) {
            this.lineHeightTarget.value = activeObject.lineHeight ?? DEFAULT_LINE_HEIGHT;
        }
        this._updateMaxLengthHint();
    }

    updateFontSize(event) {
        const activeObject = this._getActiveTextbox();
        if (!activeObject) return;
        // Store a NUMBER: the raw input value is a string, which Fabric mostly
        // survives (multiplication coerces) but serializes as-is into the
        // canvas JSON — and from there leaks into the API's textStyle payload
        // that consumers mirror for their own text measurement.
        const fontSize = parseFloat(event.target.value);
        if (!(fontSize > 0)) return;
        this._setFontSize(activeObject, fontSize);
        this._syncSizeSlider(activeObject);
        this.canvasEditorOutlet.markUnsaved();
    }

    _setFontSize(textbox, fontSize) {
        const canvas = this.canvasEditorOutlet.canvas;
        textbox.set({ fontSize });
        textbox.setCoords();
        // The container (if any) moves what is below the resized text.
        canvas.fire('wboost:text-resized', { target: textbox });
        canvas.renderAll();
        // Bigger glyphs → fewer characters per line; keep the hint honest.
        this._updateMaxLengthHint();
    }

    // --- Font size slider in the mini-toolbar (2026-12-22) ------------------
    // Same undo contract as the image slider: a live drag only repaints, the
    // release / keyboard step is ONE `object:modified`.

    /** Log scale: 8 px … a quarter of the canvas height, widened to hold the
     *  current size. */
    _sizeRange(fontSize) {
        const height = designHeight(this.canvasEditorOutlet.canvas) || 1000;
        return { min: Math.min(8, fontSize), max: Math.max(height / 4, 72, fontSize) };
    }

    _syncSizeSlider(textbox) {
        if (!this.hasQuickSizeTarget || !this.hasSizeSliderTarget || !this.hasCanvasEditorOutlet) return;
        const el = this.quickSizeTarget;
        if (el.classList.contains('d-none') === Boolean(textbox)) {
            el.classList.toggle('d-none', !textbox);
            // The mini-toolbar changed height: re-anchor it to the element.
            this.dispatch('geometry-live');
        }
        if (!textbox) return;
        const fontSize = Number(textbox.fontSize) || 0;
        const label = `${Math.round(fontSize)} px`;
        if (this.hasSizeValueTarget) this.sizeValueTarget.textContent = label;
        this.sizeSliderTarget.setAttribute('aria-valuetext', label);
        if (this._slideRange || !(fontSize > 0)) return;
        const { min, max } = this._sizeRange(fontSize);
        this.sizeSliderTarget.value = String(percentToSlider(fontSize, min, max));
    }

    slideSize(event) {
        const textbox = this._getActiveTextbox();
        if (!textbox) return;
        // The range is fixed for the gesture, or the thumb would run away.
        if (!this._slideRange) this._slideRange = this._sizeRange(Number(textbox.fontSize) || 24);
        const { min, max } = this._slideRange;
        const fontSize = Math.max(1, Math.round(sliderToPercent(Number(event.target.value), min, max)));
        this._setFontSize(textbox, fontSize);
        if (this.hasFontSizeTarget) this.fontSizeTarget.value = fontSize;
        this._syncSizeSlider(textbox);
        this.dispatch('geometry-live');
    }

    commitSize(event) {
        const textbox = this._getActiveTextbox();
        if (!textbox) return;
        if (!this._slideRange) this.slideSize(event);
        this._slideRange = null;
        this.canvasEditorOutlet.markUnsaved();
        this.canvasEditorOutlet.canvas.fire('object:modified', { target: textbox });
    }

    /** Released: give the keyboard back to the canvas (Delete, arrows). */
    releaseSize(event) {
        const slider = event.target;
        setTimeout(() => {
            slider.blur();
            this.dispatch('geometry-live');
        }, 0);
    }

    updateFontColor(event) {
        let color = event.target.value.trim();

        // Add '#' if it's missing and the input is a valid hex color
        if (color && !color.startsWith('#')) {
            color = '#' + color;
        }

        // Validate hex color format (supports 3 or 6 character hex codes)
        const isValidHex = /^#([0-9A-F]{3,6})$/i.test(color);
        if (!isValidHex) return;

        this._applyFill(color, { syncHexInput: false });
    }

    /** Brand-manual swatch click (color rides as a Stimulus action param). */
    pickColor(event) {
        const color = event.params ? event.params.color : null;
        if (!color) return;
        this._applyFill(color);
    }

    /** The free hex picker (color_picker_controller) — `input` fires while
     *  dragging, so the canvas previews the color live. */
    pickCustomColor(event) {
        this._applyFill(event.target.value);
    }

    /** The hex picker closed with a new colour (`change`) — one undo step. */
    commitColor() {
        const activeObject = this._getActiveTextbox();
        if (activeObject) this.canvasEditorOutlet.canvas.fire('object:modified', { target: activeObject });
    }

    _applyFill(color, { syncHexInput = true } = {}) {
        const activeObject = this._getActiveTextbox();
        if (!activeObject) return;
        activeObject.set({ fill: color });
        this.canvasEditorOutlet.canvas.renderAll();
        this.canvasEditorOutlet.markUnsaved();

        if (syncHexInput && this.hasFontColorTarget) {
            this.fontColorTarget.value = color;
        }
        this._syncColorUi(color);
    }

    /** Mirror the current fill into the swatch ring + native picker so all
     *  three color affordances agree. */
    _syncColorUi(color) {
        const normalized = (color || '').toLowerCase();
        this.swatchTargets.forEach((swatch) => {
            const swatchColor = (swatch.dataset.canvasTextToolbarColorParam || '').toLowerCase();
            swatch.classList.toggle('is-active', swatchColor !== '' && swatchColor === normalized);
        });
        // The hex picker's value is #rrggbb — skip rgb()/named/short-hex.
        if (this.hasColorPickerTarget && /^#[0-9a-f]{6}$/i.test(normalized)) {
            this.colorPickerTarget.value = normalized;
        }
    }

    updateLineHeight(event) {
        const activeObject = this._getActiveTextbox();
        if (!activeObject) return;

        const lineHeight = parseFloat(event.target.value);
        if (!(lineHeight > 0)) return;

        activeObject.set({ lineHeight });
        activeObject.setCoords();
        this.canvasEditorOutlet.canvas.fire('wboost:text-resized', { target: activeObject });
        this.canvasEditorOutlet.canvas.renderAll();
        this.canvasEditorOutlet.markUnsaved();
    }

    updateTextAlign(event) {
        const activeObject = this._getActiveTextbox();
        if (!activeObject) return;
        activeObject.set({ textAlign: event.target.value });
        this.canvasEditorOutlet.canvas.renderAll();
        this.canvasEditorOutlet.markUnsaved();
    }

    updateFontFamily(event) {
        const activeObject = this._getActiveTextbox();
        if (!activeObject) return;
        activeObject.set({ fontFamily: event.target.value });
        this.canvasEditorOutlet.canvas.renderAll();
        this.canvasEditorOutlet.markUnsaved();
        // A different face has different advance widths → recompute capacity.
        this._updateMaxLengthHint();
    }

    updateTextDecoration(event) {
        const activeObject = this._getActiveTextbox();
        if (!activeObject) return;

        // Reset all text decorations
        activeObject.set({
            underline: false,
            linethrough: false,
            overline: false,
        });

        switch (event.target.value) {
            case 'underline':
                activeObject.set({ underline: true });
                break;
            case 'line-through':
                activeObject.set({ linethrough: true });
                break;
            case 'overline':
                activeObject.set({ overline: true });
                break;
            default:
                break;
        }

        this.canvasEditorOutlet.canvas.renderAll();
        this.canvasEditorOutlet.markUnsaved();
    }

    updateMaxLength(event) {
        const activeObject = this._getActiveTextbox();
        if (!activeObject) return;

        const maxLength = parseInt(event.target.value, 10);
        if (maxLength > 0) {
            activeObject.maxLength = maxLength;
            // `maxLength` is purely a FILL-TIME character limit — it must NEVER
            // touch the box geometry or its interaction flags. The old code
            // resized the box to fit `'W' × maxLength` and set
            // `hasControls:false` / `lockScalingX/Y:true`, which (a) threw away
            // the designer's manual width, (b) grew the box far off-canvas for
            // large limits — dragging the selection and the floating toolbar
            // off-screen — and (c) made the box impossible to resize. Width is
            // the designer's concern (drag the side handles → text re-wraps);
            // the limit only truncates what a user may type when filling.
            //
            // It never touches the TEXT either (2026-12-22). Cutting it on
            // `change` looked safe ("the value is committed"), but a number
            // field fires `change` on every ▲▼ click and ↑↓ key, so stepping
            // through values ate the designer's letters for good, and raising
            // the limit never brought them back. A text longer than the limit
            // is only reported in the hint below.
        } else {
            // Remove max length restriction if the input is empty or zero
            activeObject.maxLength = undefined;
        }

        this.canvasEditorOutlet.canvas.renderAll();
        this.canvasEditorOutlet.markUnsaved();
        this._updateMaxLengthHint();
    }

    /**
     * Live guidance under the "Max. délka" field. Because the character limit
     * no longer resizes the box (that produced the off-canvas jumps), the
     * designer needs a way to understand how the limit relates to the box they
     * drew: this estimates how many characters fit on ONE line at the current
     * font + box width and warns when the limit is bigger (the fill will wrap
     * to multiple lines). Purely informational — it never mutates the canvas.
     */
    _updateMaxLengthHint() {
        if (!this.hasMaxLengthHintTarget) return;
        const el = this.maxLengthHintTarget;
        const box = this._getActiveTextbox();

        // The canvas JSON is whatever was saved — Fabric restores every key as
        // given, so `maxLength` may be any string. Only a whole number reaches
        // the markup below (2026-11-13: a string holding markup ran there).
        const maxLength = box && /^[0-9]{1,9}$/.test(String(box.maxLength ?? '')) ? parseInt(String(box.maxLength), 10) : 0;

        if (!box || !maxLength) {
            el.classList.add('d-none');
            el.textContent = '';
            return;
        }

        const perLine = this._perLineCapacity(box);
        if (!perLine) {
            el.classList.add('d-none');
            el.textContent = '';
            return;
        }

        el.classList.remove('d-none');
        // Code points, like the server's mb_strlen.
        const length = Array.from(box.text || '').length;
        if (length > maxLength) {
            el.className = 'form-text small mt-1 text-warning';
            el.innerHTML = `<span class="i i-alert s14 me-1" aria-hidden="true"></span>`
                + `Text na plátně má ${length} znaků, limit je ${maxLength} — zkraťte text, nebo zvyšte limit.`;
        } else if (maxLength > perLine) {
            el.className = 'form-text small mt-1 text-warning';
            el.innerHTML = `<span class="i i-alert s14 me-1" aria-hidden="true"></span>`
                + `Na řádek se při této velikosti vejde ~${perLine} znaků — delší text se zalomí na více řádků.`;
        } else {
            el.className = 'form-text small mt-1 text-muted';
            el.innerHTML = `<span class="i i-info s14 me-1" aria-hidden="true"></span>`
                + `Limit ${maxLength} znaků se při této velikosti vejde na jeden řádek (~${perLine}).`;
        }
    }

    /**
     * Rough estimate of how many characters fit on one line of `textbox` at its
     * current font + design width. Uses a private offscreen 2D context — never
     * the live Fabric canvas context (mutating that was part of the old
     * max-length bug) — and an average glyph advance over a mixed sample.
     */
    _perLineCapacity(textbox) {
        const width = textbox.width;
        if (!(width > 0) || !(textbox.fontSize > 0)) return null;

        const ctx = this._measureContext();
        ctx.font = `${textbox.fontSize}px ${this._cssFontFamily(textbox.fontFamily)}`;
        const sample = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        const avg = ctx.measureText(sample).width / sample.length;
        if (!(avg > 0)) return null;

        return Math.max(1, Math.floor(width / avg));
    }

    /** Lazily-created offscreen measuring context (isolated from Fabric). */
    _measureContext() {
        if (!this._mctx) {
            this._mctx = document.createElement('canvas').getContext('2d');
        }
        return this._mctx;
    }

    /** Quote the family so multi-word / parenthesised faces (rich-text bold/
     *  italic families like `Rubik (Rubik Bold)`) form a valid CSS font. */
    _cssFontFamily(family) {
        return family ? `"${family}"` : 'sans-serif';
    }

    _getActiveTextbox() {
        if (!this.hasCanvasEditorOutlet) return null;
        const activeObject = this.canvasEditorOutlet.canvas.getActiveObject();
        if (!activeObject || (activeObject.type || '').toLowerCase() !== 'textbox') return null;
        return activeObject;
    }
}
