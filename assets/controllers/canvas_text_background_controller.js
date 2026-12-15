import { Controller } from "@hotwired/stimulus";
import { GRADIENT_MAX_STOPS, buildGradient, describeFill, gradientStopColor, toHexColor } from "./canvas_shapes.js";

/**
 * „Pozadí textu“ — the text popover's background section
 * (`templates/editor/_text_background_section.html.twig`).
 *
 * Writes ONE custom prop, `textBackground` (CANVAS_CUSTOM_PROPERTIES), drawn
 * by the classic-script patch `assets/editor/fabric_text_background.js` on
 * every surface (editor, fill pages, headless render):
 *   { fill, padding: {top, right, bottom, left}, widthMode, gap, fixedHeight,
 *     userColor?: {colors, free} }
 * The value is treated as IMMUTABLE — every edit assigns a fresh object
 * through `set()` (the patch memoizes per value; `textBackground` is a text
 * layout property, so `set` re-wraps and re-measures the box).
 *
 * The background lives INSIDE the textbox's box, so switching it on or
 * changing a padding moves + widens the box by the padding delta: the glyphs
 * stay exactly where they are on the canvas and wrap at the same width —
 * only the background grows around them.
 *
 * Undo: discrete edits fire one synthetic `object:modified`; continuous ones
 * (number fields while typing, the colour drag) repaint on `input` and land
 * one undo step on `change`.
 */
export default class extends Controller {
    static outlets = ["canvas-editor"];
    static targets = [
        "section", "enabled", "body",
        "solidButton", "gradientButton", "solidSection", "gradientSection",
        "swatch", "fillColor", "fillPicker",
        "gradientStops", "gradientPreview", "gradientAdd", "gradientType", "gradientAngle", "gradientAngleValue", "gradientAngleRow",
        "padTop", "padRight", "padBottom", "padLeft",
        "widthMode", "boxWidthRow", "boxWidth", "gap",
        "fixedHeightEnabled", "fixedHeight",
        "userColor", "userColorList", "userColorSwatches", "userColorCustom", "userColorFree",
    ];

    canvasEditorOutletConnected(outlet) {
        this.updateFromSelection({ detail: { activeObject: outlet.canvas.getActiveObject() } });
    }

    updateFromSelection(event) {
        const text = event && event.detail ? event.detail.activeObject : null;
        const eligible = isTextbox(text);
        this.sectionTargets.forEach((section) => section.classList.toggle('d-none', !eligible));
        if (!eligible) return;
        this._sync(text);
    }

    // --- on / off -----------------------------------------------------------

    toggle(event) {
        const text = this._activeText();
        if (!text) return;
        if (event.target.checked) {
            const fontSize = Number(text.fontSize) || 40;
            const brand = this._brandColors();
            this._write(text, {
                fill: brand.length > 0 ? brand[0] : '#000000',
                padding: {
                    top: Math.round(fontSize * 0.3),
                    right: Math.round(fontSize * 0.5),
                    bottom: Math.round(fontSize * 0.3),
                    left: Math.round(fontSize * 0.5),
                },
                widthMode: 'line',
                gap: 0,
                fixedHeight: null,
            }, { keepText: true });
        } else {
            this._write(text, null, { keepText: true });
        }
        this._sync(text);
        this._commit(text, { history: true });
    }

    // --- padding, width, gap, height ----------------------------------------

    updatePadding(event) {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg) return;
        const read = (target, fallback) => {
            const n = Number(target.value);
            return target.value === '' || !Number.isFinite(n) ? fallback : Math.max(0, n);
        };
        const padding = {
            top: this.hasPadTopTarget ? read(this.padTopTarget, bg.padding.top) : bg.padding.top,
            right: this.hasPadRightTarget ? read(this.padRightTarget, bg.padding.right) : bg.padding.right,
            bottom: this.hasPadBottomTarget ? read(this.padBottomTarget, bg.padding.bottom) : bg.padding.bottom,
            left: this.hasPadLeftTarget ? read(this.padLeftTarget, bg.padding.left) : bg.padding.left,
        };
        this._write(text, { ...bg, padding }, { keepText: true });
        this._commit(text, { history: event.type === 'change' });
    }

    updateWidthMode() {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg || !this.hasWidthModeTarget) return;
        this._write(text, { ...bg, widthMode: this.widthModeTarget.value });
        this._sync(text);
        this._commit(text, { history: true });
    }

    /** „Celá šířka“: the lanes span the element — its width IS the fixed
     *  background width (a native Textbox width, so it rides every existing
     *  path: resize handles, group projection, the payload). */
    updateBoxWidth(event) {
        const text = this._activeText();
        if (!text || !this.hasBoxWidthTarget) return;
        const width = Number(this.boxWidthTarget.value);
        if (!Number.isFinite(width) || width < 1) return;
        text.set('width', width);
        this._commit(text, { history: event.type === 'change' });
    }

    updateGap(event) {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg || !this.hasGapTarget) return;
        // Negative = the bars overlap. A half-typed "-" reads as '' — wait
        // for the number; an emptied field means 0 once it is committed.
        if (this.gapTarget.value === '' && event.type !== 'change') return;
        const gap = Number(this.gapTarget.value);
        if (!Number.isFinite(gap)) return;
        this._write(text, { ...bg, gap });
        if (event.type === 'change') this.gapTarget.value = String(round(this._current(text).gap));
        this._commit(text, { history: event.type === 'change' });
    }

    toggleFixedHeight(event) {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg) return;
        // Switching on starts from the current height, so nothing jumps.
        const fixedHeight = event.target.checked ? Math.round(text.height) : null;
        this._write(text, { ...bg, fixedHeight });
        this._sync(text);
        this._commit(text, { history: true });
    }

    updateFixedHeight(event) {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg || !this.hasFixedHeightTarget) return;
        const height = Number(this.fixedHeightTarget.value);
        if (!Number.isFinite(height) || height < 1) return;
        this._write(text, { ...bg, fixedHeight: height });
        this._commit(text, { history: event.type === 'change' });
    }

    // --- fill: solid colour vs gradient -------------------------------------

    setFillMode(event) {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg) return;
        const mode = event.params ? event.params.mode : 'solid';
        this._setFillModeUi(mode);
        const fill = mode === 'gradient'
            ? this._gradientFromControls()
            : (this.hasFillColorTarget ? toHexColor(this.fillColorTarget.value) : '#000000');
        this._write(text, { ...bg, fill });
        this._commit(text, { history: true });
    }

    pickFillColor(event) {
        const color = event.params ? event.params.color : null;
        if (color) this._applySolidFill(color, { history: true });
    }

    pickCustomFill(event) {
        this._applySolidFill(event.target.value, { syncPicker: false });
    }

    commitColor() {
        const text = this._activeText();
        if (text) this._commit(text, { history: true });
    }

    updateFillHex(event) {
        const color = normalizeHexInput(event.target.value);
        if (color) this._applySolidFill(color, { syncHexInput: false });
    }

    _applySolidFill(color, { syncHexInput = true, syncPicker = true, history = false } = {}) {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg) return;
        const hex = toHexColor(color);
        this._setFillModeUi('solid');
        this._write(text, { ...bg, fill: hex });
        if (syncHexInput && this.hasFillColorTarget) this.fillColorTarget.value = hex;
        if (syncPicker && this.hasFillPickerTarget) this.fillPickerTarget.value = hex;
        this._syncSwatches(hex);
        this._commit(text, { history });
    }

    updateGradient(event) {
        this._applyGradient({ history: Boolean(event && event.type === 'change') });
        this._syncGradientAngleUi(
            this.hasGradientTypeTarget ? this.gradientTypeTarget.value : 'linear',
            this.hasGradientAngleTarget ? Number(this.gradientAngleTarget.value) : 90,
        );
    }

    updateGradientStop(event) {
        const index = Number(event.params ? event.params.index : NaN);
        const field = event.params ? event.params.field : null;
        const stop = this._gradientStops ? this._gradientStops[index] : null;
        if (!stop) return;
        if (field === 'color') {
            stop.color = toHexColor(event.target.value);
        } else if (field === 'opacity' || field === 'offset') {
            const raw = event.target.value;
            if (raw === '' || !Number.isFinite(Number(raw))) return;
            const percent = Math.min(100, Math.max(0, Math.round(Number(raw))));
            stop[field] = percent / 100;
            if (event.type === 'change') event.target.value = String(percent);
        } else {
            return;
        }
        const isChange = event.type === 'change';
        if (isChange && field === 'offset' && this._sortGradientStops()) {
            this._renderGradientStops();
        } else {
            this._syncGradientPreview();
        }
        this._applyGradient({ history: isChange });
    }

    addGradientStop() {
        const stops = this._gradientStops || [];
        if (stops.length >= GRADIENT_MAX_STOPS || stops.length < 2) return;
        let gapIndex = 0;
        let widest = -1;
        for (let i = 0; i < stops.length - 1; i += 1) {
            const gap = stops[i + 1].offset - stops[i].offset;
            if (gap > widest) { widest = gap; gapIndex = i; }
        }
        const left = stops[gapIndex];
        const right = stops[gapIndex + 1];
        stops.splice(gapIndex + 1, 0, {
            offset: Math.round(((left.offset + right.offset) / 2) * 100) / 100,
            color: mixHex(left.color, right.color, 0.5),
            opacity: Math.round(((left.opacity + right.opacity) / 2) * 100) / 100,
        });
        this._renderGradientStops();
        this._applyGradient({ history: true });
    }

    removeGradientStop(event) {
        const index = Number(event.params ? event.params.index : NaN);
        const stops = this._gradientStops || [];
        if (stops.length <= 2 || !stops[index]) return;
        stops.splice(index, 1);
        this._renderGradientStops();
        this._applyGradient({ history: true });
    }

    swapGradient() {
        if (!this._gradientStops) return;
        this._gradientStops.forEach((stop) => { stop.offset = Math.round((1 - stop.offset) * 100) / 100; });
        this._sortGradientStops();
        this._renderGradientStops();
        this._applyGradient({ history: true });
    }

    _applyGradient({ history = false } = {}) {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg) return;
        this._write(text, { ...bg, fill: this._gradientFromControls() });
        this._commit(text, { history });
    }

    /** Plain Fabric gradient JSON (percentage units) — the prop is stored as
     *  data, not as a live Gradient, and the patch paints it itself. */
    _gradientFromControls() {
        return buildGradient({
            type: this.hasGradientTypeTarget ? this.gradientTypeTarget.value : 'linear',
            angle: this.hasGradientAngleTarget ? Number(this.gradientAngleTarget.value) : 90,
            stops: this._gradientStops,
        }).toObject();
    }

    _sortGradientStops() {
        if (!this._gradientStops) return false;
        const before = [...this._gradientStops];
        this._gradientStops.sort((a, b) => a.offset - b.offset);
        return this._gradientStops.some((stop, i) => stop !== before[i]);
    }

    _renderGradientStops() {
        if (!this.hasGradientStopsTarget) return;
        const stops = this._gradientStops || [];
        const id = this.identifier;
        const canRemove = stops.length > 2;
        const container = this.gradientStopsTarget;
        container.replaceChildren();
        stops.forEach((stop, index) => {
            const row = document.createElement('div');
            row.className = 'shape-gradient-stop';
            const color = document.createElement('input');
            color.type = 'button';
            color.className = 'color-picker-trigger shape-gradient-stop__color';
            color.dataset.controller = 'color-picker';
            color.setAttribute('data-color-picker-paint-value', 'true');
            color.value = stop.color;
            color.title = 'Barva';
            color.setAttribute('aria-label', `Barva bodu ${index + 1}`);
            this._bindStopField(color, index, 'color');
            row.append(
                color,
                this._percentField(Math.round(stop.opacity * 100), index, 'opacity', `Krytí bodu ${index + 1}`),
                this._percentField(Math.round(stop.offset * 100), index, 'offset', `Pozice bodu ${index + 1}`),
            );
            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'btn btn-sm btn-link text-muted p-0 shape-gradient-stop__remove';
            remove.title = canRemove ? 'Odebrat barvu' : 'Přechod potřebuje alespoň dvě barvy';
            remove.disabled = !canRemove;
            remove.setAttribute('aria-label', `Odebrat bod ${index + 1}`);
            remove.innerHTML = '<span class="i i-x s16" aria-hidden="true"></span>';
            remove.dataset.action = `${id}#removeGradientStop`;
            remove.setAttribute(`data-${id}-index-param`, String(index));
            row.append(remove);
            container.append(row);
        });
        if (this.hasGradientAddTarget) {
            this.gradientAddTarget.disabled = stops.length >= GRADIENT_MAX_STOPS;
        }
        this._syncGradientPreview();
    }

    _percentField(value, index, field, label) {
        const group = document.createElement('div');
        group.className = 'input-group input-group-sm shape-gradient-stop__percent';
        const input = document.createElement('input');
        input.type = 'number';
        input.className = 'form-control';
        input.min = '0';
        input.max = '100';
        input.step = '1';
        input.value = String(value);
        input.setAttribute('aria-label', label);
        this._bindStopField(input, index, field);
        const suffix = document.createElement('span');
        suffix.className = 'input-group-text';
        suffix.textContent = '%';
        group.append(input, suffix);
        return group;
    }

    _bindStopField(input, index, field) {
        const id = this.identifier;
        input.dataset.action = `input->${id}#updateGradientStop change->${id}#updateGradientStop`;
        input.setAttribute(`data-${id}-index-param`, String(index));
        input.setAttribute(`data-${id}-field-param`, field);
    }

    _syncGradientPreview() {
        if (!this.hasGradientPreviewTarget) return;
        const stops = [...(this._gradientStops || [])].sort((a, b) => a.offset - b.offset);
        const css = stops
            .map((stop) => `${gradientStopColor(stop.color, stop.opacity)} ${Math.round(stop.offset * 100)}%`)
            .join(', ');
        this.gradientPreviewTarget.style.setProperty('--shape-gradient-preview', `linear-gradient(90deg, ${css})`);
    }

    _setFillModeUi(mode) {
        const gradient = mode === 'gradient';
        if (this.hasSolidButtonTarget) this.solidButtonTarget.classList.toggle('active', !gradient);
        if (this.hasGradientButtonTarget) this.gradientButtonTarget.classList.toggle('active', gradient);
        if (this.hasSolidSectionTarget) this.solidSectionTarget.classList.toggle('d-none', gradient);
        if (this.hasGradientSectionTarget) this.gradientSectionTarget.classList.toggle('d-none', !gradient);
    }

    _syncSwatches(color) {
        const normalized = (color || '').toLowerCase();
        this.swatchTargets.forEach((swatch) => {
            const swatchColor = (swatch.dataset.canvasTextBackgroundColorParam || '').toLowerCase();
            swatch.classList.toggle('is-active', swatchColor !== '' && swatchColor === normalized);
        });
    }

    _syncGradientAngleUi(type, angle) {
        if (this.hasGradientAngleRowTarget) this.gradientAngleRowTarget.classList.toggle('d-none', type === 'radial');
        if (this.hasGradientAngleValueTarget) this.gradientAngleValueTarget.textContent = `${Math.round(angle) || 0}°`;
    }

    // --- „Barva pro uživatele“ ---------------------------------------------

    /** Opening it up pre-ticks the manual's colours, like a shape's. */
    toggleUserColor(event) {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg) return;
        const next = { ...bg };
        if (event.target.checked) {
            next.userColor = { colors: this._brandColors(), free: false };
        } else {
            delete next.userColor;
        }
        this._write(text, next);
        this._sync(text);
        this._commit(text, { history: true });
    }

    updateUserColorFree(event) {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg || !bg.userColor) return;
        this._write(text, { ...bg, userColor: { ...bg.userColor, free: event.target.checked === true } });
        this._commit(text, { history: true });
    }

    userColorCustomKeydown(event) {
        if (event.key === 'Enter') {
            event.preventDefault();
            this.addUserColor();
        }
    }

    addUserColor() {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg || !bg.userColor || !this.hasUserColorCustomTarget) return;
        const color = normalizeHexInput(this.userColorCustomTarget.value);
        if (!color) {
            this.userColorCustomTarget.classList.add('is-invalid');
            return;
        }
        this.userColorCustomTarget.classList.remove('is-invalid');
        this.userColorCustomTarget.value = '';
        const colors = (bg.userColor.colors || []).slice();
        if (!colors.includes(color)) colors.push(color);
        this._write(text, { ...bg, userColor: { ...bg.userColor, colors } });
        this._renderUserColorSwatches(text);
        this._commit(text, { history: true });
    }

    _toggleUserColorSwatch(color) {
        const text = this._activeText();
        const bg = this._current(text);
        if (!bg || !bg.userColor) return;
        const colors = (bg.userColor.colors || []).slice();
        const index = colors.indexOf(color);
        if (index === -1) colors.push(color); else colors.splice(index, 1);
        this._write(text, { ...bg, userColor: { ...bg.userColor, colors } });
        this._renderUserColorSwatches(text);
        this._commit(text, { history: true });
    }

    _renderUserColorSwatches(text) {
        if (!this.hasUserColorSwatchesTarget) return;
        const bg = this._current(text);
        const allowed = bg && bg.userColor && Array.isArray(bg.userColor.colors) ? bg.userColor.colors : [];
        const brand = this._brandColors();
        const palette = [...brand, ...allowed.filter((color) => !brand.includes(color))];
        this.userColorSwatchesTarget.textContent = '';
        palette.forEach((color) => {
            const on = allowed.includes(color);
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'color-choice-swatch' + (on ? ' color-choice-swatch--on' : '');
            chip.style.backgroundColor = color;
            chip.title = color + (on ? ' — povoleno (kliknutím odeberete)' : ' — kliknutím povolíte');
            chip.setAttribute('aria-pressed', on ? 'true' : 'false');
            chip.addEventListener('click', () => this._toggleUserColorSwatch(color));
            this.userColorSwatchesTarget.appendChild(chip);
        });
    }

    // --- plumbing -------------------------------------------------------------

    /** Popover ← canvas. */
    _sync(text) {
        const bg = this._current(text);
        const on = bg !== null;
        if (this.hasEnabledTarget) this.enabledTarget.checked = on;
        if (this.hasBodyTarget) this.bodyTarget.classList.toggle('d-none', !on);
        if (!on) return;

        const fill = describeFill({ fill: bg.fill });
        this._setFillModeUi(fill.mode);
        if (this.hasFillColorTarget) this.fillColorTarget.value = fill.color;
        if (this.hasFillPickerTarget) this.fillPickerTarget.value = fill.color;
        this._gradientStops = fill.stops.map((stop) => ({ ...stop }));
        this._renderGradientStops();
        if (this.hasGradientTypeTarget) this.gradientTypeTarget.value = fill.type;
        if (this.hasGradientAngleTarget) this.gradientAngleTarget.value = String(fill.angle);
        this._syncSwatches(fill.mode === 'solid' ? fill.color : null);
        this._syncGradientAngleUi(fill.type, fill.angle);

        if (this.hasPadTopTarget) this.padTopTarget.value = String(round(bg.padding.top));
        if (this.hasPadRightTarget) this.padRightTarget.value = String(round(bg.padding.right));
        if (this.hasPadBottomTarget) this.padBottomTarget.value = String(round(bg.padding.bottom));
        if (this.hasPadLeftTarget) this.padLeftTarget.value = String(round(bg.padding.left));
        if (this.hasWidthModeTarget) this.widthModeTarget.value = bg.widthMode;
        if (this.hasBoxWidthRowTarget) this.boxWidthRowTarget.classList.toggle('d-none', bg.widthMode !== 'box');
        if (this.hasBoxWidthTarget) this.boxWidthTarget.value = String(round(text.width));
        if (this.hasGapTarget) this.gapTarget.value = String(round(bg.gap));
        const fixed = bg.fixedHeight !== null;
        if (this.hasFixedHeightEnabledTarget) this.fixedHeightEnabledTarget.checked = fixed;
        if (this.hasFixedHeightTarget) {
            this.fixedHeightTarget.disabled = !fixed;
            this.fixedHeightTarget.value = fixed ? String(round(bg.fixedHeight)) : '';
        }

        const raw = text.textBackground || {};
        const user = raw.userColor && typeof raw.userColor === 'object' ? raw.userColor : null;
        if (this.hasUserColorTarget) this.userColorTarget.checked = user !== null;
        if (this.hasUserColorListTarget) this.userColorListTarget.classList.toggle('d-none', user === null);
        if (this.hasUserColorFreeTarget) this.userColorFreeTarget.checked = Boolean(user && user.free === true);
        if (user) this._renderUserColorSwatches(text);
    }

    /** The canonical current background (+ the raw userColor), or null. */
    _current(text) {
        if (!text || !text.textBackground) return null;
        const core = window.WBoostFabricTextBackground;
        const bg = core ? core.normalize(text.textBackground) : null;
        if (!bg) return null;
        if (text.textBackground.userColor) bg.userColor = text.textBackground.userColor;
        return bg;
    }

    /**
     * Assign a fresh value. With `keepText`, the box is moved and widened by
     * the padding delta so the glyphs keep their canvas position and their
     * wrap width (the background grows around them, nothing reflows).
     */
    _write(text, next, { keepText = false } = {}) {
        const before = keepText ? glyphAnchor(text) : null;
        const oldPad = horizontalPadding(this._current(text));
        const newPad = horizontalPadding(next ? (window.WBoostFabricTextBackground?.normalize(next) || null) : null);
        if (keepText && oldPad !== newPad) {
            text.set('width', Math.max(1, (Number(text.width) || 0) - oldPad + newPad));
        }
        text.set('textBackground', next ? JSON.parse(JSON.stringify(next)) : null);
        if (before) {
            const after = glyphAnchor(text);
            text.set({ left: text.left + (before.x - after.x), top: text.top + (before.y - after.y) });
        }
        text.setCoords();
        if (this.hasBoxWidthTarget) this.boxWidthTarget.value = String(round(text.width));
    }

    _brandColors() {
        const colors = this.hasCanvasEditorOutlet && Array.isArray(this.canvasEditorOutlet.brandColorsValue)
            ? this.canvasEditorOutlet.brandColorsValue
            : [];
        return colors.map((color) => String(color).toLowerCase());
    }

    _commit(text, { history = false } = {}) {
        if (typeof text.setCoords === 'function') text.setCoords();
        const canvas = this.canvasEditorOutlet.canvas;
        canvas.requestRenderAll();
        this.canvasEditorOutlet.markUnsaved();
        if (history) canvas.fire('object:modified', { target: text });
    }

    _activeText() {
        if (!this.hasCanvasEditorOutlet) return null;
        const active = this.canvasEditorOutlet.canvas.getActiveObject();
        return isTextbox(active) ? active : null;
    }
}

function isTextbox(object) {
    return Boolean(object) && String(object.type || '').toLowerCase() === 'textbox';
}

function horizontalPadding(bg) {
    return bg ? (Number(bg.padding.left) || 0) + (Number(bg.padding.right) || 0) : 0;
}

/** Canvas position of the first glyph line's top-left — what must not move. */
function glyphAnchor(text) {
    if (typeof text._getLeftOffset !== 'function' || typeof text.calcTransformMatrix !== 'function') {
        return { x: 0, y: 0 };
    }
    const matrix = text.calcTransformMatrix();
    const x = text._getLeftOffset();
    const y = text._getTopOffset();
    return {
        x: matrix[0] * x + matrix[2] * y + matrix[4],
        y: matrix[1] * x + matrix[3] * y + matrix[5],
    };
}

function normalizeHexInput(raw) {
    let value = (raw || '').trim();
    if (value === '') return null;
    if (!value.startsWith('#')) value = `#${value}`;
    return /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(value) ? toHexColor(value) : null;
}

function round(value) {
    return Math.round((Number(value) || 0) * 10) / 10;
}

function mixHex(a, b, t) {
    const channel = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
    const out = [0, 1, 2].map((i) => Math.round(channel(a, i) + (channel(b, i) - channel(a, i)) * t));
    return `#${out.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}
