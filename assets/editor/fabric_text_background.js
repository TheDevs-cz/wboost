/*
 * „Pozadí textu“ — a background drawn BEHIND a Textbox, per line ("lanes")
 * or as one shape, with per-side padding, a gap between the lanes and an
 * optional fixed height (2026-12-10).
 *
 * The background lives INSIDE the element's box: the Textbox's width /
 * height ARE the background's outer extent, the text is laid out inside the
 * padding. Everything that reads an object's box — container flow, snapping,
 * handles, the fill overlay frames, slices, the echo z-guard, the MCP bounds
 * lint — therefore sees the background without knowing about it.
 *
 * Model (custom prop `textBackground` on the Textbox; null = off):
 *   { fill:      '#rrggbb' | gradient {type, coords, colorStops, gradientUnits:'percentage'},
 *     padding:   {top, right, bottom, left}   (canvas px)
 *     widthMode: 'line'    — every lane as wide as its own line (+ padding)
 *              | 'longest' — every lane as wide as the longest line
 *              | 'box'     — every lane spans the element width (= fixed width)
 *     gap:       px between two lanes (0 = lanes touch: one shape; negative =
 *                the lanes overlap and the lines move closer together — the
 *                pitch never drops below MIN_PITCH),
 *     fixedHeight: null | px — the element is exactly that tall, the lane
 *                stack is centred in it and anything outside is CLIPPED,
 *     userColor: absent | {colors: ['#rrggbb', …], free: bool} — the end user
 *                may recolour the background (read server-side only:
 *                ShapeColorInput, like a recolourable shape) }
 *
 * Lane i = padding.top + (line i's glyph height × lineHeight) + padding.bottom,
 * the glyphs centred in their line box (CSS-like half leading) — so
 * „Řádkování“ keeps its meaning (the line's own height) and the gap is the
 * space BETWEEN two backgrounds, an independent setting. The pitch between
 * two lines is lane + gap (≥ MIN_PITCH). Horizontally the text wraps inside
 * width − padding.left − padding.right and aligns inside that inner width.
 *
 * How Fabric is bent (7.3.1, verified against its source):
 * - wrapping: `_splitTextIntoLines` runs with `this.width` narrowed to the
 *   inner width (so fabric_break_word.js, which reads `this.width`, breaks at
 *   the same limit); `dynamicMinWidth` gets the padding back.
 * - `getHeightOfLine(i)` = lane i + gap, the pitch (every consumer — rendering, caret,
 *   click-to-caret, selection — advances lines by it), `calcTextHeight()` =
 *   the lane stack (or the fixed height), `_getTopOffset` / `_getLeftOffset`
 *   step inside the padding, `_getLineLeftOffset` / `enlargeSpaces` align and
 *   justify inside the inner width.
 * - the two consumers that recover the glyph height as
 *   `getHeightOfLine / lineHeight` (text decoration, caret rendering) are
 *   corrected.
 * - `_render` paints the lanes first (clipped to the box when a fixed height
 *   is set), then Fabric's own text.
 *
 * Classic script on purpose (no ES module syntax): loaded via <script src>
 * by the admin editor and the fill pages (the text echo draws the same
 * Textboxes) and inlined verbatim into the headless Gotenberg render
 * template — every surface lays out and paints the identical background.
 * Call `WBoostFabricTextBackground.enable(Textbox)` once per page with
 * whichever Textbox class that surface uses. The PHP mirror of the model is
 * src/Value/TextBackground.php.
 */
(function (global) {
    'use strict';

    var WIDTH_MODES = ['line', 'longest', 'box'];
    var MAX_PX = 2000;
    /** A negative gap never stops the lines from advancing (px per line).
     *  Mirrored by text_measure.js, layoutStack and PHP TextBackground. */
    var MIN_PITCH = 1;

    function px(value) {
        var n = Number(value);
        if (!isFinite(n) || n < 0) return 0;
        return Math.min(MAX_PX, n);
    }

    /** Like px(), but the gap may be negative (overlapping lanes). */
    function signedPx(value) {
        var n = Number(value);
        if (!isFinite(n)) return 0;
        return Math.max(-MAX_PX, Math.min(MAX_PX, n));
    }

    function isPaint(fill) {
        if (typeof fill === 'string') return fill.trim() !== '';
        return !!fill && typeof fill === 'object' && Array.isArray(fill.colorStops) && fill.colorStops.length >= 2;
    }

    /** Canonical model or null (off / unusable). ≡ PHP TextBackground::fromRaw. */
    function normalize(raw) {
        if (!raw || typeof raw !== 'object' || !isPaint(raw.fill)) return null;
        var padding = raw.padding && typeof raw.padding === 'object' ? raw.padding : {};
        var fixed = raw.fixedHeight === null || raw.fixedHeight === undefined || raw.fixedHeight === ''
            ? null : Number(raw.fixedHeight);

        return {
            fill: raw.fill,
            padding: {
                top: px(padding.top),
                right: px(padding.right),
                bottom: px(padding.bottom),
                left: px(padding.left),
            },
            widthMode: WIDTH_MODES.indexOf(raw.widthMode) >= 0 ? raw.widthMode : 'line',
            gap: signedPx(raw.gap),
            fixedHeight: fixed !== null && isFinite(fixed) && fixed > 0 ? Math.min(20000, fixed) : null,
        };
    }

    function settingsOf(object) {
        if (!object || object.path) return null; // text on a path: never
        var raw = object.textBackground;
        if (!raw) return null;
        // Memoize per raw value — read on every line-height lookup.
        if (object.__wboostTextBgRaw !== raw) {
            object.__wboostTextBgRaw = raw;
            object.__wboostTextBg = normalize(raw);
        }
        return object.__wboostTextBg;
    }

    function enable(Textbox) {
        if (!Textbox || !Textbox.prototype || Textbox.prototype.__wboostTextBackgroundEnabled) return;
        var proto = Textbox.prototype;
        if (typeof proto.getHeightOfLineImpl !== 'function' || typeof proto._splitTextIntoLines !== 'function') {
            return;
        }
        proto.__wboostTextBackgroundEnabled = true;

        if (Array.isArray(Textbox.textLayoutProperties) && Textbox.textLayoutProperties.indexOf('textBackground') < 0) {
            Textbox.textLayoutProperties = Textbox.textLayoutProperties.concat(['textBackground']);
        }
        if (Array.isArray(Textbox.cacheProperties) && Textbox.cacheProperties.indexOf('textBackground') < 0) {
            Textbox.cacheProperties = Textbox.cacheProperties.concat(['textBackground']);
        }

        var original = {
            splitTextIntoLines: proto._splitTextIntoLines,
            getHeightOfLine: proto.getHeightOfLine,
            calcTextHeight: proto.calcTextHeight,
            getTopOffset: proto._getTopOffset,
            getLeftOffset: proto._getLeftOffset,
            getLineLeftOffset: proto._getLineLeftOffset,
            enlargeSpaces: proto.enlargeSpaces,
            renderTextDecoration: proto._renderTextDecoration,
            getCursorRenderingData: proto.getCursorRenderingData,
            render: proto._render,
            renderSelection: proto._renderSelection,
        };

        function horizontalPadding(bg) {
            return bg.padding.left + bg.padding.right;
        }

        /** Runs fn with `this.width` temporarily narrowed to the inner width. */
        function withInnerWidth(object, bg, fn) {
            var pad = horizontalPadding(bg);
            if (pad <= 0) return fn();
            var outer = object.width;
            object.width = Math.max(1, outer - pad);
            try {
                return fn();
            } finally {
                object.width = outer;
            }
        }

        /** The designed lineHeight — `_renderTextDecoration` presents Fabric
         *  a different one for the duration of its call. */
        function designedLineHeight(object) {
            return typeof object.__wboostDesignedLineHeight === 'number'
                ? object.__wboostDesignedLineHeight
                : object.lineHeight;
        }

        function lineBox(object, i) {
            return object.getHeightOfLineImpl(i) * designedLineHeight(object);
        }

        function laneHeight(object, bg, i) {
            return bg.padding.top + lineBox(object, i) + bg.padding.bottom;
        }

        /** Distance from lane i's top to the next lane's top. */
        function pitch(object, bg, i) {
            return Math.max(MIN_PITCH, laneHeight(object, bg, i) + bg.gap);
        }

        /** Height of the lane stack (no fixed height applied). */
        function stackHeight(object, bg) {
            var lines = object._textLines ? object._textLines.length : 0;
            var top = 0;
            var height = 0;
            for (var i = 0; i < lines; i++) {
                height = Math.max(height, top + laneHeight(object, bg, i));
                top += pitch(object, bg, i);
            }
            return height;
        }

        function stackOffset(object, bg) {
            if (bg.fixedHeight === null) return 0;
            return (bg.fixedHeight - stackHeight(object, bg)) / 2;
        }

        proto._splitTextIntoLines = function (text) {
            var bg = settingsOf(this);
            if (!bg) return original.splitTextIntoLines.call(this, text);
            var self = this;
            var result = withInnerWidth(this, bg, function () {
                return original.splitTextIntoLines.call(self, text);
            });
            var pad = horizontalPadding(bg);
            if (pad > 0 && this.dynamicMinWidth > 0) {
                this.dynamicMinWidth += pad;
            }
            return result;
        };

        proto.getHeightOfLine = function (lineIndex) {
            var bg = settingsOf(this);
            if (!bg) return original.getHeightOfLine.call(this, lineIndex);
            return pitch(this, bg, lineIndex);
        };

        proto.calcTextHeight = function () {
            var bg = settingsOf(this);
            if (!bg) return original.calcTextHeight.call(this);
            return bg.fixedHeight !== null ? bg.fixedHeight : stackHeight(this, bg);
        };

        proto._getTopOffset = function () {
            var bg = settingsOf(this);
            if (!bg) return original.getTopOffset.call(this);
            var halfLeading = this._textLines && this._textLines.length > 0
                ? (lineBox(this, 0) - this.getHeightOfLineImpl(0)) / 2
                : 0;
            return -this.height / 2 + stackOffset(this, bg) + bg.padding.top + halfLeading;
        };

        proto._getLeftOffset = function () {
            var bg = settingsOf(this);
            var base = original.getLeftOffset.call(this);
            if (!bg) return base;
            return this.direction === 'rtl' ? base - bg.padding.right : base + bg.padding.left;
        };

        proto._getLineLeftOffset = function (lineIndex) {
            var bg = settingsOf(this);
            if (!bg) return original.getLineLeftOffset.call(this, lineIndex);
            var self = this;
            return withInnerWidth(this, bg, function () {
                return original.getLineLeftOffset.call(self, lineIndex);
            });
        };

        proto.enlargeSpaces = function () {
            var bg = settingsOf(this);
            if (!bg) return original.enlargeSpaces.call(this);
            var self = this;
            return withInnerWidth(this, bg, function () {
                return original.enlargeSpaces.call(self);
            });
        };

        // Fabric places a decoration at `getHeightOfLine(i) / lineHeight`
        // (= the glyph height without the lane) — present it the lineHeight
        // that makes that division come out right for this text.
        proto._renderTextDecoration = function (ctx, type) {
            var bg = settingsOf(this);
            if (!bg || !this._textLines || this._textLines.length === 0) {
                return original.renderTextDecoration.call(this, ctx, type);
            }
            var designed = this.lineHeight;
            var glyph = this.getHeightOfLineImpl(0);
            var effective = glyph > 0 ? this.getHeightOfLine(0) / glyph : designed;
            this.__wboostDesignedLineHeight = designed;
            this.lineHeight = effective;
            try {
                return original.renderTextDecoration.call(this, ctx, type);
            } finally {
                this.lineHeight = designed;
                this.__wboostDesignedLineHeight = undefined;
            }
        };

        proto.getCursorRenderingData = function (selectionStart, boundaries) {
            var data = original.getCursorRenderingData.apply(this, arguments);
            var bg = settingsOf(this);
            if (!bg || !data) return data;
            var start = typeof selectionStart === 'number' ? selectionStart : this.selectionStart;
            var lineIndex = this.get2DCursorLocation(start).lineIndex;
            var fraction = 1 - this._fontSizeFraction;
            data.top += fraction * (this.getHeightOfLineImpl(lineIndex) - this.getHeightOfLine(lineIndex) / this.lineHeight);
            return data;
        };

        // The selection highlight advances by the lane pitch, so a run that
        // ends on the last line would hang below the box — keep it inside.
        if (typeof original.renderSelection === 'function') {
            proto._renderSelection = function (ctx) {
                if (!settingsOf(this)) return original.renderSelection.apply(this, arguments);
                ctx.save();
                ctx.beginPath();
                ctx.rect(-this.width / 2, -this.height / 2, this.width, this.height);
                ctx.clip();
                try {
                    return original.renderSelection.apply(this, arguments);
                } finally {
                    ctx.restore();
                }
            };
        }

        proto._render = function (ctx) {
            var bg = settingsOf(this);
            if (!bg) return original.render.call(this, ctx);
            ctx.save();
            if (bg.fixedHeight !== null) {
                ctx.beginPath();
                ctx.rect(-this.width / 2, -this.height / 2, this.width, this.height);
                ctx.clip();
            }
            // A list's block stack with overlapping lanes is drawn in two
            // passes (all lanes, then all glyphs — see the render template):
            // the instance-only `wboostTextBgPart` picks one, unset = both.
            if (this.wboostTextBgPart !== 'text') paintLanes(this, bg, ctx);
            if (this.wboostTextBgPart !== 'lanes') original.render.call(this, ctx);
            ctx.restore();
        };

        /** Width of this text's widest lane (its longest line + padding) —
         *  a list's block stack takes the max over its Textboxes and hands it
         *  back as `wboostTextBgLongestLane` (instance-only, never saved). */
        proto.wboostTextBackgroundLongestLane = function () {
            var bg = settingsOf(this);
            if (!bg || !this._textLines) return 0;
            var innerWidth = Math.max(0, this.width - horizontalPadding(bg));
            var longest = 0;
            for (var i = 0; i < this._textLines.length; i++) {
                if (!lineIsEmpty(this, i)) longest = Math.max(longest, Math.min(innerWidth, lineWidth(this, i)));
            }
            return longest > 0 ? longest + horizontalPadding(bg) : 0;
        };

        /** Lane rectangles in the object's local, centre-origin space. */
        proto.wboostTextBackgroundLanes = function () {
            var bg = settingsOf(this);
            return bg ? lanes(this, bg) : [];
        };

        function lineIsEmpty(object, i) {
            var line = object._textLines[i];
            return !line || line.length === 0 || line.join('').trim() === '';
        }

        /** Drawn width of a line: justified lines are wider than measured. */
        function lineWidth(object, i) {
            var measured = object.getLineWidth(i);
            var bounds = object.__charBounds && object.__charBounds[i];
            var length = object._textLines[i] ? object._textLines[i].length : 0;
            if (bounds && length > 0 && bounds[length - 1]) {
                var last = bounds[length - 1];
                return Math.max(measured, last.left + (last.kernedWidth || last.width || 0));
            }
            return measured;
        }

        function lanes(object, bg) {
            var count = object._textLines ? object._textLines.length : 0;
            if (count === 0) return [];
            var allEmpty = true;
            for (var e = 0; e < count; e++) {
                if (!lineIsEmpty(object, e)) { allEmpty = false; break; }
            }
            if (allEmpty) return [];

            var width = object.width;
            var height = object.height;
            var innerWidth = Math.max(0, width - horizontalPadding(bg));
            var left = -width / 2;
            var align = object.textAlign || 'left';

            var widths = [];
            var longest = 0;
            for (var w = 0; w < count; w++) {
                widths[w] = Math.min(innerWidth, lineWidth(object, w));
                longest = Math.max(longest, widths[w]);
            }

            var top = -height / 2 + stackOffset(object, bg);
            var result = [];
            for (var i = 0; i < count; i++) {
                var laneH = laneHeight(object, bg, i);
                var x;
                var laneW;
                if (bg.widthMode === 'box') {
                    x = left;
                    laneW = width;
                } else if (bg.widthMode === 'longest') {
                    // A list's block stack is several Textboxes: the surface
                    // hands each the stack-wide lane width (see
                    // wboostTextBackgroundLongestLane), so all lanes match.
                    var shared = Number(object.wboostTextBgLongestLane);
                    laneW = Math.max(longest + horizontalPadding(bg), isFinite(shared) ? shared : 0);
                    var slack = width - laneW;
                    x = left + (align === 'center' || align === 'justify-center' ? slack / 2
                        : (align === 'right' || align === 'justify-right' ? slack : 0));
                } else {
                    laneW = widths[i] + horizontalPadding(bg);
                    x = left + object._getLineLeftOffset(i);
                }
                var y = top;
                var h = laneH;
                if (bg.fixedHeight !== null) {
                    // A fixed height is filled: the outer lanes reach the box edges.
                    if (i === 0 && y > -height / 2) { h += y + height / 2; y = -height / 2; }
                    if (i === count - 1 && y + h < height / 2) { h = height / 2 - y; }
                }
                var skip = bg.widthMode === 'line' && lineIsEmpty(object, i);
                if (!skip && laneW > 0 && h > 0) {
                    result.push({ left: x, top: y, width: laneW, height: h });
                }
                top += pitch(object, bg, i);
            }
            return result;
        }

        function gradientStyle(ctx, fill) {
            var coords = fill.coords || {};
            var gradient;
            if (fill.type === 'radial') {
                gradient = ctx.createRadialGradient(
                    num(coords.x1, 0.5), num(coords.y1, 0.5), num(coords.r1, 0),
                    num(coords.x2, 0.5), num(coords.y2, 0.5), num(coords.r2, 0.5)
                );
            } else {
                gradient = ctx.createLinearGradient(num(coords.x1, 0), num(coords.y1, 0), num(coords.x2, 1), num(coords.y2, 0));
            }
            var stops = fill.colorStops.slice().sort(function (a, b) { return num(a.offset, 0) - num(b.offset, 0); });
            stops.forEach(function (stop) {
                try {
                    gradient.addColorStop(Math.max(0, Math.min(1, num(stop.offset, 0))), String(stop.color));
                } catch (e) { /* unparseable colour: skip the stop */ }
            });
            return gradient;
        }

        function num(value, fallback) {
            var n = Number(value);
            return isFinite(n) ? n : fallback;
        }

        function paintLanes(object, bg, ctx) {
            var rects = lanes(object, bg);
            if (rects.length === 0) return;
            ctx.save();
            if (typeof bg.fill === 'string') {
                ctx.fillStyle = bg.fill;
                ctx.beginPath();
                rects.forEach(function (r) { ctx.rect(r.left, r.top, r.width, r.height); });
                ctx.fill();
            } else {
                // A gradient spans the whole background (all lanes), in
                // percentage units of its bounding box — like a shape's fill.
                var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
                rects.forEach(function (r) {
                    minX = Math.min(minX, r.left); minY = Math.min(minY, r.top);
                    maxX = Math.max(maxX, r.left + r.width); maxY = Math.max(maxY, r.top + r.height);
                });
                var bw = Math.max(1e-6, maxX - minX);
                var bh = Math.max(1e-6, maxY - minY);
                ctx.translate(minX, minY);
                ctx.scale(bw, bh);
                ctx.fillStyle = gradientStyle(ctx, bg.fill);
                ctx.beginPath();
                rects.forEach(function (r) {
                    ctx.rect((r.left - minX) / bw, (r.top - minY) / bh, r.width / bw, r.height / bh);
                });
                ctx.fill();
            }
            ctx.restore();
        }
    }

    /**
     * The prop projected into another dimension (group editor): padding, gap
     * and fixed height are canvas px and scale by the width ratio — the
     * ratio the projector scales the text's fontSize by. Returns a NEW
     * object; null / undefined pass through. ≡ PHP TextBackground::scaledRaw.
     */
    function scale(raw, ratio) {
        if (!raw || typeof raw !== 'object') return raw;
        var r = Number(ratio);
        if (!isFinite(r) || r <= 0) r = 1;
        var round = function (v) { return Math.round(Number(v) * r * 100) / 100; };
        var copy = JSON.parse(JSON.stringify(raw));
        if (copy.padding && typeof copy.padding === 'object') {
            ['top', 'right', 'bottom', 'left'].forEach(function (side) {
                if (isFinite(Number(copy.padding[side])) && copy.padding[side] !== null && copy.padding[side] !== '') {
                    copy.padding[side] = round(copy.padding[side]);
                }
            });
        }
        ['gap', 'fixedHeight'].forEach(function (key) {
            if (copy[key] !== null && copy[key] !== undefined && copy[key] !== '' && isFinite(Number(copy[key]))) {
                copy[key] = round(copy[key]);
            }
        });
        return copy;
    }

    global.WBoostFabricTextBackground = {
        enable: enable,
        normalize: normalize,
        scale: scale,
        WIDTH_MODES: WIDTH_MODES,
    };
})(typeof window !== 'undefined' ? window : globalThis);
