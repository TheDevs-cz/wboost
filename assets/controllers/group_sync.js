import { CANVAS_CUSTOM_PROPERTIES, applyEditorLock } from './canvas_custom_properties.js';
import { coverForDimensions } from './canvas_payload.js';
import { clonePaintValue, isShapeObject, serializePaintValue } from './canvas_shapes.js';
import { scaleShadow } from './canvas_layer_shadow.js';
import { plainFilters, setPlainFilters } from './canvas_image_filters.js';
import { applyGeometryDelta, projectGeometry, ratios } from './group_projection.js';

/**
 * Propagation engine for the template-group editor.
 *
 * Design: BASELINE-SNAPSHOT DIFFING. The engine keeps a snapshot of every
 * active-canvas object (geometry + propagatable props + stack order, keyed by
 * inputId) and, on each pass, diffs the live objects against it. Whatever
 * changed is applied to every included target variant's shadow canvas —
 * geometry as relative deltas (per-variant fine-tunes survive), everything
 * else as absolute copies of ONLY the changed keys.
 *
 * Why not Fabric's transform payloads: several codebase call sites fire
 * `object:modified` with no target/transform (alignment restack, container
 * drags, arrow-key moves), and the property panels fire no Fabric event at
 * all (they funnel through markUnsaved → canvas-editor:dirty). Diffing
 * handles every mutation path uniformly and is idempotent.
 */

// Non-geometry keys that propagate as absolute copies when they change.
//
// Shape styling rides here too. `fill` was already shared with text (a shape's
// fill may be a Gradient object rather than a colour string — see
// clonePaintValue). `rx`/`ry` are object-space radii: a rectangle's corner
// radius AND an ellipse's own radii, both of which scale with the object's
// scale, so an absolute copy is right in either reading. `strokeWidth` is
// deliberately NOT here — shapes are strokeUniform, so their border does not
// scale with the object and the projector has to scale it per dimension
// (see snapshotGeometry / projectGeometry).
const STYLE_KEYS = [
    'text', 'fontFamily', 'fill', 'textAlign', 'underline', 'linethrough',
    'overline', 'lineHeight', 'charSpacing',
    'stroke', 'strokeDashArray', 'strokeLineCap', 'rx', 'ry', 'opacity',
    // "Styl vrstvy" — Režim prolnutí (Fabric-native), an absolute copy, and
    // an image's Úpravy (Fabric `filters`, snapshotted plain and re-made per
    // canvas — a filter instance caches per-canvas state).
    'globalCompositeOperation', 'filters',
    // Mirror (decorative images): orientation, not geometry — Fabric flips
    // around the centre, so it copies absolutely in every dimension.
    'flipX',
];
const META_KEYS = [
    'name', 'maxLength', 'locked', 'uppercase', 'description', 'hidable',
    'richText', 'imagePlaceholder', 'allowMove', 'allowResize', 'allowRotate',
    'allowedDirectoryIds', 'visible',
    // List config propagates as exact copies. The px values (indent /
    // spacings) do NOT rescale per dimension — admins of grouped templates
    // should keep them blank (null = derived from the font size, which the
    // projector DOES scale, so the defaults track each dimension correctly).
    'lists', 'listBullet', 'listBulletImage', 'listIndent', 'listItemSpacing', 'listBlockSpacing',
    'listCheckboxes', 'listCheckboxImage', 'listCheckboxCheckedImage',
    'checklist', 'checklistAdd', 'checklistRemove', 'checklistEditText', 'checklistToggle',
    'sampleValue',
    // Font / colour choice: face family strings and hex colours are
    // dimension-independent (the projector keeps the family), so the picks
    // copy exactly.
    'allowedFonts', 'fontChoice', 'allowedColors',
    // Shapes: cosmetic layers-panel label only, but it keeps a re-synced
    // sibling from reading as a different element than the one it mirrors.
    'shapeKind',
    // Shape recolouring ("Uživatel může měnit barvu"): the part + the free
    // flag copy exactly (allowedColors is already above).
    'colorChoice', 'colorFree',
];

// Metadata whose VALUE is partly geometry: "Uživatel může posunout"
// (`userMove`) — the axis flags copy exactly, but the per-direction maxima are
// canvas px and are PROJECTED per dimension (up/down by the height ratio,
// left/right by the width ratio), so "40 px down" on 1080×1350 stays the same
// visual share on 1080×1920. Stored already scaled in each variant (the PHP
// projector does the same for new dimensions) — nothing at render time needs
// to know the sibling it came from.
// `shadow` ("Styl vrstvy"): its blur + offsets are canvas px, projected by
// the width ratio like a shape's strokeWidth (CanvasDesignProjector mirrors it).
// `frameRadius` / `frameBorder.width` (image Zaoblení + Tah) likewise.
// `textBackground` („Pozadí textu“): padding / gap / fixed height are px,
// projected by the width ratio like the text's fontSize (CanvasDesignProjector
// mirrors it via TextBackground::scaledRaw).
const PROJECTED_META_KEYS = ['userMove', 'shadow', 'frameRadius', 'frameBorder', 'textBackground'];

/** Per-target value of a propagated prop: projected for PROJECTED_META_KEYS,
 *  a deep-enough copy otherwise. */
function propValueFor(key, value, rx, ry) {
    if (key === 'userMove') {
        return projectUserMove(value, rx, ry);
    }
    if (key === 'shadow') {
        return scaleShadow(value, rx);
    }
    if (key === 'frameRadius') {
        return typeof value === 'number' && value > 0 ? Math.round(value * rx * 100) / 100 : undefined;
    }
    if (key === 'textBackground') {
        return scaleTextBackground(value, rx);
    }
    if (key === 'frameBorder') {
        return value && typeof value === 'object'
            ? { ...value, width: Math.round((Number(value.width) || 0) * rx * 100) / 100 }
            : undefined;
    }
    return clonePaintValue(value);
}

/** Write one propagated prop onto a target object. Image `filters` travel
 *  as plain objects and are re-instantiated + re-applied on the target. */
function setPropValue(match, key, value, rx, ry) {
    if (key === 'filters') {
        if (typeof match.applyFilters === 'function') setPlainFilters(match, value || []);
        return;
    }
    match.set(key, propValueFor(key, value, rx, ry));
}

/** Scaled copy of a „Pozadí textu“ prop (fabric_text_background.js). */
function scaleTextBackground(value, rx) {
    if (!value || typeof value !== 'object') return undefined;
    const core = window.WBoostFabricTextBackground;
    return core ? core.scale(value, rx) : JSON.parse(JSON.stringify(value));
}

/** Scaled copy of a `userMove` allowance (undefined when nothing is allowed). */
function projectUserMove(value, rx, ry) {
    const core = window.WBoostElementMove;
    if (value === undefined || value === null) return undefined;
    if (!core) return value;
    return core.scale(value, rx, ry) || undefined;
}

function isTextboxObject(obj) {
    return (obj.type || '').toLowerCase() === 'textbox';
}

/**
 * Objects that can be CONTAINER members: texts, shapes, decorative images and
 * fillable image slots (mirrors the shared layout engine's isMemberCandidate —
 * background layers never join a flow).
 */
function isContainerMemberObject(obj) {
    const layout = window.WBoostContainerLayout;
    if (layout) {
        return layout.isMemberCandidate(obj);
    }
    return isTextboxObject(obj);
}

/** A container entry with `userMove` set only when there is one (absent =
 *  fixed — keeps untouched definitions byte-identical). */
function withUserMove(entry, userMove) {
    if (userMove) entry.userMove = userMove;
    return entry;
}

/**
 * "Navázat pod" for a target size: the link (which container) is topology and
 * follows the active canvas absolutely; its gap is vertical px — the target
 * keeps its own (already scaled) gap while the active link + gap match the
 * baseline, otherwise the active gap is projected. Undefined = no link.
 */
function projectedFollows(current, base, existing, ry) {
    if (!current || typeof current.containerId !== 'string') return undefined;
    const gap = typeof current.gap === 'number' && isFinite(current.gap) ? current.gap : 0;
    const unchanged = base && JSON.stringify(base) === JSON.stringify(current);
    if (unchanged && existing && existing.containerId === current.containerId && typeof existing.gap === 'number') {
        return { containerId: current.containerId, gap: existing.gap };
    }
    return { containerId: current.containerId, gap: gap * ry };
}

/** Vertical-spacing projection (gap / spaceAfter): scale when set, keep the
 *  key absent when not. */
function projectedSpacing(value, ry) {
    return typeof value === 'number' && isFinite(value)
        ? value * ry
        : undefined;
}

/**
 * Objects the propagation engine is allowed to touch. Background layers are
 * NEVER syncable — backgrounds are strictly per-dimension: their cover fit is
 * an absolute function of (image, canvas size), so relative deltas would
 * compound into drift across variants, and group-seeded siblings share the
 * background's inputId, so a resync would clobber every sibling's own cover.
 *
 * Exported for the group editor's save-time consistency check — the two must
 * agree on what "belongs on every variant" means.
 */
export function isSyncable(obj) {
    return !!obj.inputId && obj.isBackground !== true;
}

/**
 * The background layer's STYLE (not its cover geometry) is shared by every
 * dimension like any other element's: Průhlednost and Režim prolnutí
 * ("Styl vrstvy", 2026-11-24). Copied absolutely to each target's own
 * background by {@see GroupSync#syncPass}; the per-dimension cover fit is
 * untouched, which is why backgrounds stay out of {@see isSyncable}.
 */
export const BACKGROUND_STYLE_KEYS = ['opacity', 'globalCompositeOperation', 'filters'];

function backgroundOf(canvas) {
    return canvas.getObjects().find((o) => o.isBackground === true) || null;
}

function backgroundStyleSnapshot(canvas) {
    const background = backgroundOf(canvas);
    if (!background) return null;
    const snapshot = {};
    BACKGROUND_STYLE_KEYS.forEach((key) => {
        snapshot[key] = key === 'filters' ? plainFilters(background) : clonePaintValue(background[key]);
    });
    return snapshot;
}

// One retry for per-target projections whose clone re-fetches an image src —
// a transient network flake was the dominant way an object landed in a subset
// of variants (console-only, so it read as a random bug). The delay gives the
// flake a moment to clear; a second failure is left to reconcileStructure and
// the save-time warning.
const CLONE_RETRY_DELAY = 400;

function wait(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Absolute left/top even while the object sits inside an ActiveSelection —
 * mirrors canvas_container_controller._absTop/_absLeft (the transform
 * matrix's translation is the object's absolute centre).
 */
function absLeft(obj) {
    if (obj.group) {
        const m = obj.calcTransformMatrix();
        return m[4] - (obj.width * (obj.scaleX || 1)) / 2;
    }
    return obj.left;
}

function absTop(obj) {
    if (obj.group) {
        const m = obj.calcTransformMatrix();
        return m[5] - (obj.height * (obj.scaleY || 1)) / 2;
    }
    return obj.top;
}

function snapshotGeometry(obj) {
    const geom = {
        left: absLeft(obj),
        top: absTop(obj),
        scaleX: obj.scaleX || 1,
        scaleY: obj.scaleY || 1,
        angle: obj.angle || 0,
        width: obj.width,
    };

    if (isTextboxObject(obj)) {
        geom.fontSize = obj.fontSize;
    }

    // Shapes are `strokeUniform`: the border keeps a constant on-screen weight
    // however the object is scaled, which is what makes resizing in the editor
    // behave. The flip side is that scaling a shape into a bigger dimension
    // would leave a hairline border that reads as thinner than designed — so
    // the stroke travels as GEOMETRY (projected by the width ratio, exactly
    // like a textbox's fontSize) rather than as an absolute style copy.
    if (isShapeObject(obj)) {
        geom.strokeWidth = obj.strokeWidth;
    }

    return geom;
}

// Human-readable buckets for the re-sync feedback toast: which aspects of a
// target's element the explicit push actually changed.
const RESYNC_CHANGE_GROUPS = [
    { label: 'poloha', keys: ['left', 'top'] },
    { label: 'velikost', keys: ['width', 'scaleX', 'scaleY', 'fontSize', 'strokeWidth'] },
    { label: 'otočení', keys: ['angle'] },
    { label: 'text', keys: ['text'] },
    { label: 'zrcadlení', keys: ['flipX'] },
    { label: 'styl', keys: STYLE_KEYS.filter((key) => key !== 'text' && key !== 'flipX') },
    { label: 'nastavení', keys: [...META_KEYS.filter((key) => key !== 'visible'), ...PROJECTED_META_KEYS] },
];

// Sub-pixel float noise from the ratio projection must not read as a change.
const RESYNC_EPSILON = 0.01;

function resyncComparable(obj) {
    const values = {};
    RESYNC_CHANGE_GROUPS.forEach((group) => {
        group.keys.forEach((key) => {
            const value = obj[key];
            values[key] = (value !== null && typeof value === 'object')
                ? JSON.stringify(serializePaintValue(value))
                : value;
        });
    });
    return values;
}

function resyncChanges(before, after) {
    const differs = (a, b) => {
        if (typeof a === 'number' && typeof b === 'number') {
            return Math.abs(a - b) > RESYNC_EPSILON;
        }
        return (a ?? null) !== (b ?? null);
    };

    return RESYNC_CHANGE_GROUPS
        .filter((group) => group.keys.some((key) => differs(before[key], after[key])))
        .map((group) => group.label);
}

function snapshotProps(obj) {
    const props = {};

    [...STYLE_KEYS, ...META_KEYS, ...PROJECTED_META_KEYS].forEach((key) => {
        // A Fabric Shadow is a live object (not a paint) — snapshot it plain.
        if (key === 'shadow') {
            props[key] = obj.shadow && typeof obj.shadow.toObject === 'function' ? obj.shadow.toObject() : (obj.shadow || null);
        } else if (key === 'frameBorder') {
            props[key] = obj.frameBorder ? { ...obj.frameBorder } : undefined;
        } else if (key === 'filters') {
            props[key] = plainFilters(obj);
        } else {
            props[key] = clonePaintValue(obj[key]);
        }
    });

    return props;
}

/**
 * Value equality for a propagatable prop. Arrays (allowedDirectoryIds,
 * strokeDashArray) and Fabric paint objects (a shape's gradient `fill`) have to
 * be compared by CONTENT: a gradient is re-instantiated by every canvas load,
 * so identity comparison would report a change on every pass after an undo and
 * fan a no-op edit out to every dimension.
 */
function propsEqual(a, b) {
    if (Array.isArray(a) || Array.isArray(b)) {
        return JSON.stringify(a || []) === JSON.stringify(b || []);
    }
    if ((a && typeof a === 'object') || (b && typeof b === 'object')) {
        return JSON.stringify(serializePaintValue(a) ?? null) === JSON.stringify(serializePaintValue(b) ?? null);
    }
    return a === b;
}

export class GroupSync {
    /**
     * Two target sets, because two kinds of change travel differently.
     *
     * `targets` — the variants the user opted into with "Úprava více variant"
     * + the per-variant switches. EDITS (moves, resizes, styles, metadata,
     * z-order, containers) go here, so an un-toggled dimension keeps its own
     * fine-tunes.
     *
     * `allTargets` — every non-active variant, no opt-out. STRUCTURE goes
     * here: adding an object, deleting one, and the explicit per-element
     * "Přenést do ostatních variant". The object set must stay identical across
     * dimensions — a dimension silently missing an element renders as a
     * scrambled stack, which is precisely the failure the group model exists
     * to prevent. The background PICTURE is the exception (2026-08-10): its
     * pick is edit-class (`targets()`), so per-variant backgrounds stay
     * authorable — see projectBackgroundLayer.
     *
     * @param {Object} options
     * @param {Function} options.activeCanvas  () => the interactive Fabric canvas
     * @param {Function} options.activeDims    () => {width, height} of the active variant
     * @param {Function} options.targets       () => [{id, shadow, width, height}] for
     *                                         the opted-in, non-active variants
     * @param {Function} options.allTargets    () => the same shape for EVERY
     *                                         non-active variant
     */
    constructor({ activeCanvas, activeDims, targets, allTargets }) {
        this.activeCanvas = activeCanvas;
        this.activeDims = activeDims;
        this.targets = targets;
        this.allTargets = allTargets;
        this.baseline = new Map();
        this.baselineOrder = [];
        this.baselineContainers = [];
    }

    /**
     * Fan a change of the background layer's style out to every target's own
     * background (absolute copy — opacity and blend mode have no geometry).
     */
    _syncBackgroundStyle(canvas, targets, touched) {
        const current = backgroundStyleSnapshot(canvas);
        const base = this.baselineBackgroundStyle;
        if (!current || !base) return;
        const changed = BACKGROUND_STYLE_KEYS.filter((key) => !propsEqual(base[key], current[key]));
        if (changed.length === 0) return;

        targets.forEach((target) => {
            const match = backgroundOf(target.shadow);
            if (!match) return;
            changed.forEach((key) => setPropValue(match, key, current[key], 1, 1));
            touched.add(target.id);
        });
    }

    rebaseline() {
        const canvas = this.activeCanvas();
        this.baseline = new Map();
        this.baselineOrder = [];

        canvas.getObjects().forEach((obj) => {
            if (!isSyncable(obj)) {
                return;
            }
            this.baseline.set(obj.inputId, {
                geom: snapshotGeometry(obj),
                props: snapshotProps(obj),
            });
            this.baselineOrder.push(obj.inputId);
        });

        this.baselineContainers = Array.isArray(canvas.wboostContainers)
            ? JSON.parse(JSON.stringify(canvas.wboostContainers))
            : [];
        this.baselineBackgroundStyle = backgroundStyleSnapshot(canvas);
    }

    /**
     * Diff active canvas against the baseline and propagate every change to
     * all included targets. Returns the Set of touched target variant ids.
     */
    syncPass() {
        const canvas = this.activeCanvas();
        const activeDims = this.activeDims();
        const targets = this.targets();
        const touched = new Set();

        canvas.getObjects().forEach((obj) => {
            if (!isSyncable(obj)) {
                return;
            }

            const base = this.baseline.get(obj.inputId);
            if (!base) {
                // Object appeared without going through onObjectAdded (e.g.
                // during a restore) — nothing to diff against; the baseline
                // rebuild below picks it up.
                return;
            }

            const curGeom = snapshotGeometry(obj);
            const curProps = snapshotProps(obj);

            const changedProps = [...STYLE_KEYS, ...META_KEYS, ...PROJECTED_META_KEYS].filter(
                (key) => !propsEqual(base.props[key], curProps[key]),
            );
            const geomChanged = Object.keys(base.geom).some(
                (key) => base.geom[key] !== curGeom[key],
            );

            if (!geomChanged && changedProps.length === 0) {
                return;
            }

            targets.forEach((target) => {
                const match = target.shadow.getObjects().find((o) => o.inputId === obj.inputId);
                if (!match) {
                    return; // element missing in this variant — silently skip
                }

                const { rx, ry } = ratios(activeDims, target);

                if (geomChanged) {
                    const targetGeom = snapshotGeometry(match);
                    const changes = applyGeometryDelta(base.geom, curGeom, targetGeom, rx, ry);
                    if (Object.keys(changes).length > 0) {
                        match.set(changes);
                    }
                }

                changedProps.forEach((key) => {
                    // clonePaintValue, not a bare copy: a Fabric Gradient is a
                    // live object, and handing the SAME instance to every
                    // sibling's shadow canvas would alias state the engine
                    // treats as per-canvas.
                    setPropValue(match, key, curProps[key], rx, ry);
                });

                if (isTextboxObject(match) && typeof match.initDimensions === 'function') {
                    match.initDimensions();
                }
                match.setCoords();

                touched.add(target.id);
            });
        });

        this._syncBackgroundStyle(canvas, targets, touched);
        this._syncZOrder(targets, touched);
        this._syncContainers(activeDims, targets, touched);
        this._syncRepeat(touched);
        this._syncFollows(touched);

        this.rebaseline();

        return touched;
    }

    /**
     * Project a freshly added active-canvas object into EVERY target with the
     * SAME inputId (absolute projection — there is nothing to be relative to
     * yet). Structural: never gated by the per-variant switches.
     *
     * @param {Object} obj  the active-canvas object to fan out
     * @param {Object|null} sourceDims  {width, height} of the variant the
     *        object was added on — pass the dims captured at event time when
     *        the call is deferred (the active variant may have changed since).
     */
    async projectNewObject(obj, sourceDims = null) {
        const touched = new Set();

        // Background layers never fan out HERE — every dimension needs its own
        // cover fit, which projectBackgroundLayer computes. Belt to the
        // caller's event-gate suspenders.
        if (obj.isBackground === true) {
            return touched;
        }

        const activeDims = sourceDims || this.activeDims();
        const targets = this.allTargets();

        for (const target of targets) {
            // Idempotent per-target attempt: the leading presence check makes
            // it safe to re-run (double event guard AND partial-failure guard
            // for the retry below).
            const attempt = async () => {
                if (target.shadow.getObjects().some((o) => o.inputId === obj.inputId)) {
                    return; // already there
                }

                const clone = await obj.clone(CANVAS_CUSTOM_PROPERTIES);
                // Fabric's clone() suffers the same custom-property stripping as
                // toJSON — re-stamp from the source object.
                CANVAS_CUSTOM_PROPERTIES.forEach((prop) => {
                    if (obj[prop] !== undefined) {
                        clone[prop] = obj[prop];
                    }
                });

                const { rx, ry } = ratios(activeDims, target);
                const projected = projectGeometry(snapshotGeometry(obj), rx, ry, isTextboxObject(obj));
                clone.set(projected);
                // The re-stamp above copied the allowance verbatim — its
                // maxima are this dimension's px, so project them too.
                if (obj.userMove !== undefined) {
                    clone.userMove = projectUserMove(obj.userMove, rx, ry);
                }
                // Same for the shadow's px (blur + offsets) and the image
                // frame's radius / border width.
                if (obj.shadow) {
                    clone.set('shadow', scaleShadow(obj.shadow, rx));
                }
                ['frameRadius', 'frameBorder', 'textBackground'].forEach((key) => {
                    if (obj[key] !== undefined) clone[key] = propValueFor(key, obj[key], rx, ry);
                });

                if (isTextboxObject(clone) && typeof clone.initDimensions === 'function') {
                    clone.initDimensions();
                }
                clone.setCoords();

                target.shadow.add(clone);
                touched.add(target.id);
            };

            // Per-target try/catch: cloning an image re-fetches its src, and
            // one failed fetch must not strand the REMAINING variants without
            // the object — a partial fan-out is the exact divergence the
            // structural rule exists to prevent. Retry once (transient network
            // flakes dominate); a variant that still fails is healed by the
            // next reconcileStructure pass (tab switch / save) and surfaced by
            // the save-time consistency warning.
            try {
                await attempt();
            } catch (err) {
                try {
                    await wait(CLONE_RETRY_DELAY);
                    await attempt();
                } catch (retryErr) {
                    console.error(`Propagace nového prvku do varianty ${target.id} selhala:`, retryErr);
                }
            }
        }

        return touched;
    }

    /**
     * Structural healing: make sure every syncable active-canvas object exists
     * (by inputId) on every sibling shadow — the "adds always fan out" rule
     * enforced after the fact. Catches whatever slipped through live
     * propagation (pre-2026-08-07 include-gated adds persisted in the DB, a
     * failed clone, an add during shadow hydration) the next time the group
     * is opened, a tab is switched, or a save runs.
     *
     * ADD-ONLY on purpose: an object present on a sibling but missing here is
     * the same divergence seen from the other side, and deleting it would
     * destroy the designer's work instead of healing it — it gets projected
     * out when THAT variant becomes active. Deletions stay an explicit user
     * action (which removeObject already fans out).
     */
    async reconcileStructure() {
        const touched = new Set();

        for (const obj of this.activeCanvas().getObjects()) {
            if (!isSyncable(obj)) {
                continue;
            }
            (await this.projectNewObject(obj)).forEach((id) => touched.add(id));
        }

        return touched;
    }

    /**
     * Fan the background PICTURE out to the OPTED-IN targets — an EDIT-class
     * change since 2026-08-10: it respects "Úprava více variant" + the
     * per-variant switches (`targets()`), so a designer can give one variant
     * its own background by turning the mode off (or excluding variants).
     * With the mode on and everything included — the default — a pick still
     * reaches every dimension. (It used to be structural/ungated, which made
     * per-variant backgrounds impossible to author at all.)
     *
     * Everything else about the layer stays per-dimension: it is excluded
     * from the diffing engine (baseline, projectNewObject, resync, z-order)
     * because cover fit is an absolute function of (image, canvas size) and
     * relative propagation would compound drift. The picture travels and the
     * FIT is recomputed from scratch for each target's own size (never
     * scaled from the source), landing at the slot the target's own
     * background occupied — index 0 when it had none.
     *
     * Metadata (inputId, placeholder flags, name) is copied from the active
     * layer rather than preserved per target: the shared inputId is the same
     * join key CanvasDesignProjector stamps when it seeds a dimension.
     */
    async projectBackgroundLayer(source) {
        const touched = new Set();

        if (!source || source.isBackground !== true) {
            return touched;
        }

        for (const target of this.targets()) {
            // Mixed groups (a legacy canvas-mode group that gained layer-mode
            // dimensions later): a CANVAS-mode sibling has no layer slot —
            // its background is the canvas-level image fed by the
            // background_image column, and an isBackground object dropped
            // into it would render as a second background. The controller's
            // _projectCanvasBackground owns those targets.
            if ((target.backgroundMode || 'canvas') !== 'layer') {
                continue;
            }

            const attempt = async () => {
                const clone = await source.clone(CANVAS_CUSTOM_PROPERTIES);
                CANVAS_CUSTOM_PROPERTIES.forEach((prop) => {
                    if (source[prop] !== undefined) {
                        clone[prop] = source[prop];
                    }
                });

                coverForDimensions(clone, target.width, target.height, 'top-left', target.bleed || 0);
                // Backgrounds are click-through on the canvas surface — the shadow
                // is static, but the flags ride the save into the editor.
                applyEditorLock(clone);

                const existing = target.shadow.getObjects().find((o) => o.isBackground === true);
                let index = 0;
                if (existing) {
                    index = target.shadow.getObjects().indexOf(existing);
                    target.shadow.remove(existing);
                }

                target.shadow.add(clone);
                target.shadow.moveObjectTo(clone, index);
                touched.add(target.id);
            };

            // Per-target try/catch, same reason as projectNewObject: one
            // failed image fetch must not leave the remaining dimensions
            // without the background. The existing layer is only removed
            // AFTER the clone succeeded, so a failure never strips a
            // dimension's current background either — which also makes the
            // one-shot retry below safe (the clone fetch is the first step).
            try {
                await attempt();
            } catch (err) {
                try {
                    await wait(CLONE_RETRY_DELAY);
                    await attempt();
                } catch (retryErr) {
                    console.error(`Propagace pozadí do varianty ${target.id} selhala:`, retryErr);
                }
            }
        }

        return touched;
    }

    /**
     * Propagate a deletion (matched by inputId) to EVERY target. Structural,
     * like the add it mirrors: an object that always fans out must always be
     * removable in one go. Per-dimension "not shown here" is the layers
     * panel's visibility eye, which travels as an ordinary (gated) edit.
     */
    removeObject(inputId) {
        const targets = this.allTargets();
        const touched = new Set();

        targets.forEach((target) => {
            const match = target.shadow.getObjects().find((o) => o.inputId === inputId);
            if (!match) {
                return;
            }
            target.shadow.remove(match);

            // Prune the removed member from the target's own container
            // definitions (mirrors the active canvas' _pruneRemoved).
            const containers = Array.isArray(target.shadow.wboostContainers)
                ? target.shadow.wboostContainers
                : [];
            containers.forEach((container) => {
                if (Array.isArray(container.memberInputIds)) {
                    container.memberInputIds = container.memberInputIds.filter((id) => id !== inputId);
                }
            });

            touched.add(target.id);
        });

        return touched;
    }

    /**
     * Explicit re-sync of ONE active object: overwrite its match in every
     * target with the absolute projection of the active geometry (clobbers
     * per-variant fine-tunes — this is the user-invoked "Přenést do ostatních
     * variant" on the mini-toolbar).
     *
     * Ungated on purpose: the button's whole point is "push THIS element
     * everywhere", so it obeys the explicit click over the standing mode.
     *
     * The per-dimension EYE is respected, though: a match hidden in a target
     * is that designer's "not shown here" decision (see the layers panel), so
     * it is skipped — and `visible` itself never travels on a re-sync.
     *
     * The push lands on canvases the designer is NOT looking at, so the
     * result is reported per target for the editor's feedback toast:
     * `{ id, status: 'updated' | 'unchanged' | 'missing' | 'hidden', changes }`
     * where `changes` lists the RESYNC_CHANGE_GROUPS labels that differed.
     *
     * @param {Object} obj the active object to project
     * @returns {{touched: Set<string>, report: Array<Object>}}
     */
    resync(obj) {
        const activeDims = this.activeDims();
        const touched = new Set();
        const report = [];

        if (!isSyncable(obj)) {
            return { touched, report };
        }

        const copyKeys = [...STYLE_KEYS, ...META_KEYS, ...PROJECTED_META_KEYS].filter((key) => key !== 'visible');

        this.allTargets().forEach((target) => {
            const match = target.shadow.getObjects().find((o) => o.inputId === obj.inputId);
            if (!match) {
                report.push({ id: target.id, status: 'missing', changes: [] });
                return;
            }
            if (match.visible === false) {
                report.push({ id: target.id, status: 'hidden', changes: [] });
                return;
            }

            const before = resyncComparable(match);

            const { rx, ry } = ratios(activeDims, target);
            match.set(projectGeometry(snapshotGeometry(obj), rx, ry, isTextboxObject(obj)));

            // Styles + metadata follow absolutely on an explicit re-sync.
            // snapshotProps already deep-copies gradients, so each target gets
            // its own paint object rather than a shared instance.
            const props = snapshotProps(obj);
            copyKeys.forEach((key) => {
                const value = props[key];
                if (value !== undefined) {
                    setPropValue(match, key, value, rx, ry);
                } else if (PROJECTED_META_KEYS.includes(key) && match[key] !== undefined) {
                    // An allowance switched off on the source is switched
                    // off on the target too (absent = fixed).
                    match.set(key, undefined);
                }
            });

            if (isTextboxObject(match) && typeof match.initDimensions === 'function') {
                match.initDimensions();
            }
            match.setCoords();

            const changes = resyncChanges(before, resyncComparable(match));
            if (changes.length === 0) {
                report.push({ id: target.id, status: 'unchanged', changes });
                return;
            }

            report.push({ id: target.id, status: 'updated', changes });
            touched.add(target.id);
        });

        return { touched, report };
    }

    /**
     * Reflow a target shadow's containers with the shared layout module and
     * return the max overflow across them (px, 0 = fits).
     */
    static reflowShadow(shadow) {
        const layoutModule = window.WBoostContainerLayout;
        if (!layoutModule) {
            return 0;
        }

        const containers = Array.isArray(shadow.wboostContainers) ? shadow.wboostContainers : [];
        if (containers.length === 0) {
            return 0;
        }

        const prepared = layoutModule.prepareFabricContainers(shadow.getObjects(), containers);
        const results = layoutModule.applyFabricLayout(prepared);

        return results.reduce((max, r) => Math.max(max, r.overflowPx || 0), 0);
    }

    _syncZOrder(targets, touched) {
        const canvas = this.activeCanvas();
        // Backgrounds are excluded on both sides: the active background's id
        // never enters currentOrder, so a target's background fails the
        // currentOrder.includes() check below and keeps its own absolute
        // stack slot while the shared objects reorder through the rest.
        const currentOrder = canvas.getObjects()
            .filter((o) => isSyncable(o))
            .map((o) => o.inputId);

        const baselineShared = this.baselineOrder.filter((id) => currentOrder.includes(id));
        const currentShared = currentOrder.filter((id) => baselineShared.includes(id));

        if (baselineShared.join('\n') === currentShared.join('\n')) {
            return; // relative order unchanged
        }

        targets.forEach((target) => {
            const objects = target.shadow.getObjects();
            const slots = [];
            const shared = [];

            objects.forEach((o, index) => {
                if (o.inputId && currentOrder.includes(o.inputId)) {
                    slots.push(index);
                    shared.push(o);
                }
            });

            if (shared.length < 2) {
                return;
            }

            // Re-order the shared objects per the active stack, INTO the stack
            // slots they already occupy — variant-only objects keep their
            // absolute positions.
            shared.sort((a, b) => currentOrder.indexOf(a.inputId) - currentOrder.indexOf(b.inputId));

            const desired = objects.slice();
            slots.forEach((slot, k) => {
                desired[slot] = shared[k];
            });

            desired.forEach((o, index) => {
                target.shadow.moveObjectTo(o, index);
            });

            touched.add(target.id);
        });
    }

    /**
     * Repeatable rows share ONE row count across the group (Jan, 2026-11-09),
     * so a `repeat` change on the active canvas reaches EVERY size that has
     * the row — like a structural change (`allTargets`), regardless of the
     * multi-edit switches that gate geometry. Sizes without that container
     * are skipped (the fill page's gate asks only the sizes carrying it).
     */
    _syncRepeat(touched) {
        const canvas = this.activeCanvas();
        const current = Array.isArray(canvas.wboostContainers) ? canvas.wboostContainers : [];
        const baselineById = new Map(this.baselineContainers.map((c) => [c.id, c]));
        const changed = current.filter((c) => {
            const base = baselineById.get(c.id);
            return JSON.stringify(c.repeat ?? null) !== JSON.stringify(base ? (base.repeat ?? null) : null);
        });
        // A container that disappeared (dissolved) takes its repeat along
        // through _syncContainers / the save sanitizer — nothing to do here.
        if (!changed.length) return;

        this.allTargets().forEach((target) => {
            const shadowContainers = Array.isArray(target.shadow.wboostContainers) ? target.shadow.wboostContainers : [];
            let hit = false;
            changed.forEach((container) => {
                const match = shadowContainers.find((c) => c.id === container.id);
                if (!match) return;
                if (JSON.stringify(match.repeat ?? null) === JSON.stringify(container.repeat ?? null)) return;
                if (container.repeat) {
                    match.repeat = { ...container.repeat };
                } else {
                    delete match.repeat;
                }
                hit = true;
            });
            if (hit) touched.add(target.id);
        });
    }

    /**
     * "Navázat pod" links are structure shared by the group (like `repeat`):
     * a link change on the active canvas reaches EVERY size carrying both
     * containers, regardless of the multi-edit switches; the gap is scaled
     * per size.
     */
    _syncFollows(touched) {
        const canvas = this.activeCanvas();
        const current = Array.isArray(canvas.wboostContainers) ? canvas.wboostContainers : [];
        const baselineById = new Map(this.baselineContainers.map((c) => [c.id, c]));
        const changed = current.filter((c) => {
            const base = baselineById.get(c.id);
            return JSON.stringify(c.follows ?? null) !== JSON.stringify(base ? (base.follows ?? null) : null);
        });
        if (!changed.length) return;

        const activeDims = this.activeDims ? this.activeDims() : null;
        this.allTargets().forEach((target) => {
            const shadowContainers = Array.isArray(target.shadow.wboostContainers) ? target.shadow.wboostContainers : [];
            const ry = activeDims ? ratios(activeDims, target).ry : 1;
            let hit = false;
            changed.forEach((container) => {
                const match = shadowContainers.find((c) => c.id === container.id);
                if (!match) return;
                const base = baselineById.get(container.id);
                const next = projectedFollows(container.follows, base ? base.follows : null, match.follows, ry);
                if (JSON.stringify(match.follows ?? null) === JSON.stringify(next ?? null)) return;
                if (next && shadowContainers.some((c) => c.id === next.containerId)) {
                    match.follows = next;
                } else {
                    delete match.follows;
                }
                hit = true;
            });
            if (hit) touched.add(target.id);
        });
    }

    _syncContainers(activeDims, targets, touched) {
        const canvas = this.activeCanvas();
        const current = Array.isArray(canvas.wboostContainers) ? canvas.wboostContainers : [];
        const baseline = this.baselineContainers;

        if (JSON.stringify(current) === JSON.stringify(baseline)) {
            return;
        }

        const baselineById = new Map(baseline.map((c) => [c.id, c]));

        const currentIds = new Set(current.map((c) => c.id));

        targets.forEach((target) => {
            const { rx, ry } = ratios(activeDims, target);
            const shadowContainers = Array.isArray(target.shadow.wboostContainers)
                ? target.shadow.wboostContainers
                : [];
            const shadowById = new Map(shadowContainers.map((c) => [c.id, c]));
            const targetMemberIds = new Set(
                target.shadow.getObjects()
                    .filter((o) => isContainerMemberObject(o) && o.inputId)
                    .map((o) => o.inputId),
            );

            const next = [];

            current.forEach((container) => {
                const base = baselineById.get(container.id);
                const existing = shadowById.get(container.id);
                const memberIds = (container.memberInputIds || [])
                    .filter((id) => targetMemberIds.has(id));
                // Nesting structure follows the active canvas absolutely — it
                // is topology, not geometry (child ids are shared across the
                // group the same way member inputIds are).
                const childIds = (container.memberContainerIds || [])
                    .filter((id) => currentIds.has(id) && id !== container.id);

                // Whole-container hide flag + its label are METADATA, not
                // geometry: they follow the active canvas absolutely in every
                // dimension (one shared toggle on the group fill page / API).
                const hideMeta = {};
                if (container.hidable === true) hideMeta.hidable = true;
                if (typeof container.name === 'string' && container.name !== '') hideMeta.name = container.name;
                // "Opakovatelný řádek" — METADATA too: max / min / default are
                // SHARED by every size (one row count on the group fill page).
                if (container.repeat) hideMeta.repeat = { ...container.repeat };

                // "Navázat pod": the link is topology, the gap vertical px.
                const follows = projectedFollows(container.follows, base ? base.follows : null, existing ? existing.follows : null, ry);
                if (follows && currentIds.has(follows.containerId)) hideMeta.follows = follows;

                if (!existing) {
                    // New container → absolute projection of maxHeight/spacing.
                    next.push(withUserMove({
                        id: container.id,
                        maxHeight: container.maxHeight * ry,
                        gap: projectedSpacing(container.gap, ry),
                        spaceAfter: projectedSpacing(container.spaceAfter, ry),
                        minHeight: projectedSpacing(container.minHeight, ry),
                        memberInputIds: memberIds,
                        memberContainerIds: childIds,
                        ...hideMeta,
                    }, projectUserMove(container.userMove, rx, ry)));
                    return;
                }

                let maxHeight = existing.maxHeight;
                if (base && base.maxHeight && container.maxHeight !== base.maxHeight) {
                    maxHeight = existing.maxHeight * (container.maxHeight / base.maxHeight);
                } else if (!base) {
                    maxHeight = container.maxHeight * ry;
                }

                // Spacing (gap / spaceAfter): keep the target's own value
                // until the ACTIVE canvas changes it vs the baseline — then
                // project absolutely.
                const followSpacing = (key) => {
                    let value = typeof existing[key] === 'number' ? existing[key] : undefined;
                    const baseValue = base && typeof base[key] === 'number' ? base[key] : null;
                    const currentValue = typeof container[key] === 'number' ? container[key] : null;
                    if (!base || currentValue !== baseValue) {
                        value = projectedSpacing(container[key], ry);
                    }
                    return value;
                };

                // "Uživatel může posunout celý kontejner": like spacing — the
                // target keeps its own (already scaled) allowance until the
                // ACTIVE canvas changes it, then it is projected absolutely.
                let userMove = existing.userMove;
                if (!base || JSON.stringify(container.userMove ?? null) !== JSON.stringify(base.userMove ?? null)) {
                    userMove = projectUserMove(container.userMove, rx, ry);
                }

                next.push(withUserMove({
                    id: container.id,
                    maxHeight,
                    gap: followSpacing('gap'),
                    spaceAfter: followSpacing('spaceAfter'),
                    minHeight: followSpacing('minHeight'),
                    memberInputIds: memberIds,
                    memberContainerIds: childIds,
                    ...hideMeta,
                }, userMove));
            });

            // Containers dissolved on the active canvas disappear from targets
            // too (they are simply absent from `current`/`next`).
            const changed = JSON.stringify(next) !== JSON.stringify(shadowContainers);

            target.shadow.wboostContainers = next;

            if (changed) {
                touched.add(target.id);
            }
        });
    }
}
