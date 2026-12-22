<?php

declare(strict_types=1);

namespace WBoost\Web\Twig\Components;

use Ramsey\Uuid\UuidInterface;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\RequestStack;
use Symfony\UX\LiveComponent\Attribute\LiveProp;
use Symfony\UX\LiveComponent\Attribute\PostHydrate;
use Symfony\UX\LiveComponent\DefaultActionTrait;
use Symfony\UX\TwigComponent\Attribute\PostMount;
use WBoost\Web\Entity\FileDirectory;
use WBoost\Web\Entity\FileUpload;
use WBoost\Web\Entity\TemplateVariant;
use WBoost\Web\Exceptions\TemplateRenderUnavailable;
use WBoost\Web\Query\GetFonts;
use WBoost\Web\Repository\FileUploadRepository;
use WBoost\Web\Services\Editor\EchoCapableTextInputs;
use WBoost\Web\Services\Editor\TemplateVariantImageRenderer;
use WBoost\Web\Services\Editor\TemplateVariantImageRendererInterface;
use WBoost\Web\Services\Image\FileUploadPixelSizeBackfill;
use WBoost\Web\Services\Image\GalleryImageCaption;
use WBoost\Web\Services\ReleaseSessionLock;
use WBoost\Web\Services\SocialNetwork\FillRepeatableRows;
use WBoost\Web\Services\Template\RepeatableRows;
use WBoost\Web\Services\SocialNetwork\CanvasPlaceholderGeometry;
use WBoost\Web\Services\SocialNetwork\FillContainerHides;
use WBoost\Web\Services\SocialNetwork\ResolveElementOffsets;
use WBoost\Web\Services\SocialNetwork\FillContainerSheets;
use WBoost\Web\Services\SocialNetwork\FillMovableElements;
use WBoost\Web\Services\SocialNetwork\FillShapePlaceholders;
use WBoost\Web\Services\SocialNetwork\FillTextPlaceholders;
use WBoost\Web\Services\SocialNetwork\ResolveShapeColorOverrides;
use WBoost\Web\Services\SocialNetwork\PlaceholderAllowedDirectories;
use WBoost\Web\Services\SocialNetwork\ResolveTextOverrides;
use WBoost\Web\Services\SocialNetwork\TextInputObjectBinder;
use WBoost\Web\Services\UploaderHelper;
use WBoost\Web\Value\CanvasBlendMode;
use WBoost\Web\Value\CanvasContainer;
use WBoost\Web\Value\CanvasShadow;
use WBoost\Web\Value\CanvasSlice;
use WBoost\Web\Value\ElementMoveAllowance;
use WBoost\Web\Value\FileSource;
use WBoost\Web\Value\ImageAdjustments;
use WBoost\Web\Value\ImageFrameStyle;
use WBoost\Web\Value\RenderImageFormat;
use WBoost\Web\Value\ResolvedImageOverrides;
use WBoost\Web\Value\RichTextOptions;
use WBoost\Web\Value\ShapeColorInput;
use WBoost\Web\Value\PlaceholderFrame;

/**
 * Shared engine of the user-fill / export page behind Template:VariantFiller.
 *
 * The text preview is server-rendered via the same Gotenberg pipeline the API
 * uses. The image-placeholder feature layers a HYBRID on top: when the variant
 * has fillable image slots, the page renders an interactive Fabric canvas (the
 * `variant-image-fill` controller) whose backdrop is the server render with the
 * placeholders hidden ({@see backdropDataUri()}); the user's chosen pictures
 * float on top as live Fabric objects. Text still flows through the server
 * backdrop (no client-side fonts). Either way the final download / API export
 * is the full server render, so the produced PNG is authoritative.
 *
 * Subclasses only contribute the module-specific surface: the entity-typed
 * `$variant` LiveProp (Live Components hydrate Doctrine entities by id, so the
 * property must be typed with a concrete entity class), the voter attribute,
 * and the module's download / placeholder-upload routes.
 *
 * Authorisation note: `#[IsGranted]` cannot be applied at class level — the
 * Symfony Security listener resolves the subject from method arguments, and a
 * Live Component's `$variant` is a hydrated LiveProp (class property), not an
 * argument. Access is enforced explicitly in the render methods and
 * `postMount()`, which are the only paths that touch the variant.
 */
abstract class AbstractVariantFiller extends AbstractController
{
    use DefaultActionTrait;

    /** Longer edge, in px, a supersampled preview aims for ({@see previewPixelRatio()}). */
    private const int PREVIEW_TARGET_LONG_EDGE = 2000;

    /**
     * Set when a render was skipped because the renderer is overloaded (see
     * {@see renderToDataUri()}). Deliberately NOT a LiveProp: it describes this
     * one render pass, and the next edit must retry rather than inherit it.
     */
    private bool $renderUnavailable = false;

    /**
     * Whether the current user has a usable Facebook connection (drives the
     * publish buttons vs. the connect CTA). Set by the page controller when
     * the module supports publishing; stays false elsewhere.
     */
    #[LiveProp]
    public bool $facebookConnected = false;

    /**
     * Whether the current user gets the real project-Instagram publish flow
     * (InstagramPublishing) — set by the page controller.
     */
    #[LiveProp]
    public bool $instagramAvailable = false;

    /**
     * The project's usable Instagram handle (without @), '' = not connected
     * (the publish modal then points to the project's social page).
     */
    #[LiveProp]
    public string $instagramAccount = '';

    /**
     * Whether the current user gets the project-Facebook-Page publish flow
     * (FacebookPagePublishing) — set by the page controller. When true it
     * replaces the personal-link Facebook path on the fill page.
     */
    #[LiveProp]
    public bool $facebookAvailable = false;

    /**
     * The project's usable Facebook Page name, '' = not connected.
     */
    #[LiveProp]
    public string $facebookPage = '';

    /**
     * Map of inputId UUID → text value the user has typed.
     *
     * `writable: true` lets Live Components write into any sub-key of this
     * array via `data-model="textValues[<inputId>]"` in the template.
     *
     * @var array<string, string>
     */
    #[LiveProp(writable: true)]
    public array $textValues = [];

    /**
     * inputId → the user's whole-text FONT choice for inputs the designer
     * opened up ("Uživatel může přepínat písmo"); "" = the designed font.
     * Bound through the visually-hidden `data-font-mirror` field the
     * popover's font select writes into — the same mirror pattern as
     * `textValues`, so Live re-renders and the plain form POST both carry it.
     *
     * @var array<string, string>
     */
    #[LiveProp(writable: true)]
    public array $fontValues = [];

    /**
     * inputId → the colour the user repainted a recolourable shape in
     * ({@see \WBoost\Web\Value\ShapeColorInput}); "" = the designed colour.
     * Bound through the visually-hidden `data-shape-color-mirror` field the
     * shape popover's swatches write into — the `fontValues` pattern.
     *
     * @var array<string, string>
     */
    #[LiveProp(writable: true)]
    public array $shapeColorValues = [];

    /**
     * Map of inputId UUID → bool (true = hide). Only inputs whose definition
     * has `hidable: true` honor this; others are silently ignored.
     *
     * @var array<string, bool>
     */
    #[LiveProp(writable: true)]
    public array $hiddenValues = [];

    /**
     * Repeatable rows (container-rows P2): row container id → how many of
     * its rows the fill shows. Seeded with the designer's default for every
     * repeatable row of the variant (empty for every other design — so its
     * state hash and markup are unchanged) and normalised (clamped to the
     * row's `[min, max]`, unknown ids dropped) after every hydration. Bound
     * through the `data-row-count-mirror` fields; the row values themselves
     * live in the existing maps under the rows' derived ids.
     *
     * @var array<string, int>
     */
    #[LiveProp(writable: true)]
    public array $rowCounts = [];

    /**
     * "Uživatel může posunout" (user-movable elements, M2): element id (a
     * free text / shape / decorative image inputId, or a top-level container
     * id) → the user's move `{x, y}` in canvas px. ONE entry per movable
     * element of the (expanded) variant — `{x: 0, y: 0}` when unmoved, so
     * the Live value store knows every `offsetValues[<id>][x|y]` path the
     * mirrors bind — and none for any other design (its markup and state
     * hash stay unchanged). Normalised after every hydration through the
     * lenient resolver: clamped per direction, unknown / ineligible ids
     * dropped ({@see ResolveElementOffsets}). Bound through the
     * `data-offset-mirror` fields (M3 writes them); `O:` state-hash lines.
     *
     * @var array<string, array{x: float, y: float}>
     */
    #[LiveProp(writable: true)]
    public array $offsetValues = [];

    /**
     * Image-slot seed from a loaded export version (`?version=` on the fill
     * page): inputId UUID → `{imageId, url, scale?, offsetX?, offsetY?,
     * rotation?}` or `{hide: true}`, produced (and already validated) by
     * {@see \WBoost\Web\Services\Template\ExportVersionSeeder}. Folded into
     * {@see imagePlaceholders()} so the template pre-fills the hidden
     * `images[…]` form fields and `variant_image_fill_controller` restores the
     * live objects on connect. Empty on a normal visit.
     *
     * @var array<string, array<string, mixed>>
     */
    #[LiveProp]
    public array $seedImageValues = [];

    /**
     * Per-request cache of the variant's rich-text options (fonts + colors) —
     * the resolver hits the fonts + manuals queries, and several render
     * methods need the same options during one request.
     */
    private null|RichTextOptions $richTextOptionsCache = null;

    public function __construct(
        private readonly ResolveTextOverrides $resolveTextOverrides,
        private readonly FillTextPlaceholders $fillTextPlaceholders,
        private readonly TemplateVariantImageRendererInterface $renderer,
        private readonly CanvasPlaceholderGeometry $placeholderGeometry,
        private readonly TextInputObjectBinder $textInputObjectBinder,
        private readonly PlaceholderAllowedDirectories $allowedDirectories,
        private readonly FileUploadRepository $fileUploadRepository,
        private readonly UploaderHelper $uploaderHelper,
        private readonly GetFonts $getFonts,
        private readonly RequestStack $requestStack,
        private readonly ReleaseSessionLock $releaseSessionLock,
        private readonly EchoCapableTextInputs $echoCapableTextInputs,
        private readonly FileUploadPixelSizeBackfill $pixelSizeBackfill,
        private readonly GalleryImageCaption $caption,
        private readonly FillShapePlaceholders $fillShapePlaceholders,
        private readonly ResolveShapeColorOverrides $resolveShapeColorOverrides,
        private readonly FillContainerHides $fillContainerHides,
        private readonly FillContainerSheets $fillContainerSheets,
        private readonly FillMovableElements $fillMovableElements,
    ) {
    }

    /**
     * Per-request memo of the echo-capable input ids (see
     * {@see EchoCapableTextInputs}) — several render methods and the template
     * consult the same set during one render pass.
     *
     * @var null|list<string>
     */
    private null|array $echoCapableIdsCache = null;

    /**
     * The hydrated variant, or null before hydration (see the subclass
     * LiveProp docblocks).
     */
    abstract protected function nullableVariant(): null|TemplateVariant;

    /**
     * The module's VIEW voter attribute for the variant entity.
     */
    abstract protected function viewAttribute(): string;

    /**
     * The plain form POST target producing the PNG download.
     */
    abstract public function downloadPath(): string;

    /**
     * The direct social-publish endpoint (fetch POST, JSON response), or null
     * when the module doesn't support publishing — no publish UI renders.
     */
    public function publishPath(): null|string
    {
        return null;
    }

    /**
     * Whether THIS variant may be published to a social network — the single
     * gate every piece of publish chrome in the shared template checks (along
     * with `facebookConnected` where a connection is required). The default
     * mirrors the module capability (`publishPath()`); subclasses narrow it
     * per variant (a unified Template variant publishes only in a
     * social-format dimension preset).
     */
    public function canPublish(): bool
    {
        return $this->publishPath() !== null;
    }

    /**
     * The session-authed placeholder upload endpoint for one image slot.
     */
    abstract public function uploadPath(string $inputId): string;

    /**
     * The hydrated variant EXPANDED to its repeatable rows' `max` slots
     * ({@see RepeatableRows::expand()}) — every view method, resolver and
     * render of the fill page works on it. It is a CLONE (never persisted:
     * the page may flush mid-request, see FileUploadPixelSizeBackfill) and
     * the very same instance for every design without repeatable rows.
     */
    protected function variantEntity(): TemplateVariant
    {
        $variant = $this->nullableVariant();
        assert($variant !== null);

        if ($this->expandedVariant === null || $this->expandedVariant[0] !== $variant) {
            $this->expandedVariant = [$variant, RepeatableRows::expand($variant)];
        }

        return $this->expandedVariant[1];
    }

    /**
     * The text inputs the page fills — the EXPANDED variant's, so every
     * materialised row has its own mirror (the template's mirror loop).
     *
     * @return list<\WBoost\Web\Value\EditorTextInput>
     */
    public function fillInputs(): array
    {
        return array_values($this->variantEntity()->inputs);
    }

    /**
     * Per-request memo: [the hydrated original, its expansion].
     *
     * @var null|array{TemplateVariant, TemplateVariant}
     */
    private null|array $expandedVariant = null;

    /**
     * Pre-populate `textValues` / `hiddenValues` with an entry per non-locked
     * input so the Live Component value-store knows about every inputId key
     * from the first render.
     */
    #[PostMount]
    public function postMount(): void
    {
        $variant = $this->nullableVariant();

        if ($variant === null) {
            return;
        }

        $this->denyAccessUnlessGranted($this->viewAttribute(), $variant);

        // Every derived row input gets its own seeded value — the template
        // row's sample text (Jan, 2026-11-09).
        $variant = $this->variantEntity();

        foreach ($variant->inputs as $input) {
            if ($input->locked) {
                continue;
            }

            // First render seeds from the admin's "Vzorový text" (the same
            // value the renderer falls back to when an input is omitted), so
            // the field, the preview and an untouched export all agree.
            $this->textValues[$input->inputId] ??= $input->sampleValue ?? '';

            if ($input->hidable) {
                $this->hiddenValues[$input->inputId] ??= false;
            }

            if ($input->offersFontChoice()) {
                $this->fontValues[$input->inputId] ??= '';
            }
        }

        foreach (ShapeColorInput::collectionFromCanvasJson($variant->canvas) as $shapeInput) {
            $this->shapeColorValues[$shapeInput->inputId] ??= '';
        }

        // Whole-container hides share the `hiddenValues` map, keyed by the
        // container id (see {@see FillContainerHides}).
        foreach ($this->fillContainerHides->placeholders([$variant], []) as $container) {
            $this->hiddenValues[$container['id']] ??= false;
        }

        // Hidable image slots that FLOW in a container: their hide moves the
        // texts around them, which the server backdrop must render — so the
        // Live component tracks it too (an unnamed mirror; the POST keeps
        // carrying `images[<id>][hide]`). Seeded from a loaded version.
        foreach ($this->flowingSlotHideIds() as $inputId) {
            $this->hiddenValues[$inputId] ??= (($this->seedImageValues[$inputId]['hide'] ?? false) === true);
        }

        $this->normalizeRowCounts();
        $this->normalizeOffsetValues();
    }

    /**
     * `offsetValues` back to one clamped `{x: float, y: float}` per movable
     * element (a writable LiveProp receives the mirrors' raw strings).
     */
    #[PostHydrate]
    public function normalizeOffsetValues(): void
    {
        if ($this->nullableVariant() === null) {
            $this->offsetValues = [];

            return;
        }

        $variant = $this->variantEntity();
        $movable = ResolveElementOffsets::movableElementsOf($variant);
        $resolved = $movable === [] ? [] : ResolveElementOffsets::forVariant($variant, $this->offsetValues, lenient: true);

        $offsets = [];
        foreach ($movable as $id => $_) {
            $offsets[$id] = $resolved[$id] ?? ['x' => 0.0, 'y' => 0.0];
        }

        $this->offsetValues = $offsets;
    }

    /**
     * `rowCounts` back to one clamped int per repeatable row (a writable
     * LiveProp receives the client's raw strings); a row the client did not
     * send shows its default.
     */
    #[PostHydrate]
    public function normalizeRowCounts(): void
    {
        $variant = $this->nullableVariant();
        $this->rowCounts = $variant === null ? [] : RepeatableRows::normalizeCounts([$variant], $this->rowCounts);
    }

    /**
     * Fillable (non-background) image slots that are container members —
     * since 2026-11 (plan P2a) they flow like any member.
     *
     * @return list<string>
     */
    public function flowingSlotIds(): array
    {
        $variant = $this->variantEntity();
        $decoded = json_decode($variant->canvas, true);
        $members = [];
        foreach (CanvasContainer::collectionFromCanvas(is_array($decoded) ? $decoded : []) as $container) {
            foreach ($container->memberInputIds as $memberInputId) {
                $members[$memberInputId] = true;
            }
        }

        $ids = [];
        foreach ($variant->imageInputs as $input) {
            if (!$input->isBackground && isset($members[$input->inputId])) {
                $ids[] = $input->inputId;
            }
        }

        return $ids;
    }

    /**
     * The flowing slots the user may hide — each gets a Live-bound
     * `hiddenValues[<id>]` mirror (VariantFiller.html.twig).
     *
     * @return list<string>
     */
    public function flowingSlotHideIds(): array
    {
        $flowing = array_flip($this->flowingSlotIds());
        $ids = [];
        foreach ($this->variantEntity()->imageInputs as $input) {
            if ($input->hidable && isset($flowing[$input->inputId])) {
                $ids[] = $input->inputId;
            }
        }

        return $ids;
    }

    /**
     * Coerce `hiddenValues` back to the booleans its type declares.
     *
     * A writable LiveProp receives the client's RAW value: updates that target
     * a sub-PATH (`hiddenValues[<uuid>]`, which is what the eye button writes)
     * are written straight onto the array with no type coercion — only whole
     * props go through the hydrator. And live_controller's
     * `getValueFromElement()` reads a checkbox that carries a `value`
     * attribute as `element.getAttribute('value')` / `null` — never a bool. So
     * the eye handed us the STRING "1" (or `null` on un-hide), which
     * `ResolveTextOverrides::parseHide()` strictly rejects: every first click
     * on the eye 500'd the Live re-render (Sentry, 2026-08-05).
     *
     * The `value="1"` on the mirror stays — the plain form POST that drives
     * the download needs it — so normalizing here is what keeps the Live path
     * and {@see FillFormRequestParser} (which does the same coercion for the
     * POST) agreeing on the same input.
     */
    #[PostHydrate]
    public function normalizeHiddenValues(): void
    {
        $normalized = [];

        /** @var mixed $hide */
        foreach ($this->hiddenValues as $inputId => $hide) {
            $normalized[$inputId] = $hide === true || $hide === 1 || $hide === '1' || $hide === 'true';
        }

        $this->hiddenValues = $normalized;
    }

    /**
     * True when this pass could not draw a preview because the renderer was
     * busy — the template turns it into a "try again" notice instead of showing
     * a silently blank preview. Call it AFTER the preview/backdrop sources.
     */
    public function renderUnavailable(): bool
    {
        return $this->renderUnavailable;
    }

    public function hasImagePlaceholders(): bool
    {
        return $this->variantEntity()->imageInputs !== [];
    }

    /**
     * The plain server preview for variants WITHOUT fillable image slots —
     * `src` is the settle render (text + background + stand-ins), `baseSrc`
     * the echo base: the same render with the echo-capable texts transparent,
     * shown UNDER the client-drawn text layer while the user types. When
     * nothing is echo-capable the base is the settle bytes (no extra render).
     * See {@see backdropSources()} for the image case.
     *
     * @return array{src: string, baseSrc: string}
     */
    public function previewSources(): array
    {
        $src = $this->renderToDataUri(ResolvedImageOverrides::none());
        $capable = $this->echoCapableIds();
        $baseSrc = $capable === []
            ? $src
            : $this->renderToDataUri(ResolvedImageOverrides::none(), null, $capable);

        return ['src' => $src, 'baseSrc' => $baseSrc];
    }

    /**
     * The interactive canvas backdrop: the server render of everything BELOW
     * the lowest image placeholder (background included, placeholders hidden).
     * Content designed above a placeholder is deliberately NOT here — it comes
     * as {@see overlaySlices()} the fill controller stacks OVER the live
     * Fabric objects, so the designed z-order holds on the interactive
     * preview too. Re-rendered on each settle (Live re-render) and picked up
     * by the fill controller. `baseSrc` follows the previewSources() contract:
     * echo-capable texts transparent, or the settle bytes when the backdrop
     * range holds none.
     *
     * @return array{src: string, baseSrc: string}
     */
    public function backdropSources(): array
    {
        $indexes = $this->placeholderStackIndexes();
        $slice = $indexes === []
            ? null
            : new CanvasSlice(0, min($indexes), withBackground: true);

        $src = $this->renderToDataUri($this->allPlaceholdersHidden(), $slice);
        $baseSrc = $this->rangeHoldsEchoText(0, $slice?->toIndex)
            ? $this->renderToDataUri($this->allPlaceholdersHidden(), $slice, $this->echoCapableIds())
            : $src;

        return ['src' => $src, 'baseSrc' => $baseSrc];
    }

    /**
     * Transparent overlay renders for every placeholder gap that actually
     * holds design content (a locked image over a photo slot, a title text
     * over a hero picture, …). The fill controller paints each one directly
     * above its placeholder's live object. Ordered bottom-up. Empty for the
     * typical "placeholders on top of the design" case — costs no extra
     * renders then. `baseDataUri` = the echo base of the slice (equal to
     * `dataUri` when the gap holds no echo-capable text). A gap holding an
     * object with a Režim prolnutí comes as several `part`s, the blended one
     * tagged with its `blendMode` (canvas operator) — the controller draws
     * that slice with it ({@see CanvasSlice::overlayGapsAbovePlaceholders()}).
     *
     * @return list<array{aboveInputId: string, part: int, blendMode: string, dataUri: string, baseDataUri: string}>
     */
    public function overlaySlices(): array
    {
        $decoded = json_decode($this->variantEntity()->canvas, true);
        $canvas = is_array($decoded) ? $decoded : [];
        $objects = $canvas['objects'] ?? [];

        $gaps = CanvasSlice::overlayGapsAbovePlaceholders(
            is_array($objects) ? $objects : [],
            $this->placeholderStackIndexes(),
        );

        $result = [];
        foreach ($gaps as $gap) {
            $dataUri = $this->renderToDataUri($this->allPlaceholdersHidden(), $gap['slice']);
            if ($dataUri === '') {
                continue;
            }
            $baseDataUri = $this->rangeHoldsEchoText($gap['slice']->fromIndex, $gap['slice']->toIndex)
                ? $this->renderToDataUri($this->allPlaceholdersHidden(), $gap['slice'], $this->echoCapableIds())
                : $dataUri;
            $result[] = [
                'aboveInputId' => $gap['aboveInputId'],
                'part' => $gap['part'],
                'blendMode' => $gap['blendMode']->value,
                'dataUri' => $dataUri,
                'baseDataUri' => $baseDataUri,
            ];
        }

        return $result;
    }

    /**
     * Whether any echo-capable text's bound object sits inside the z-range
     * [$from, $to) — decides whether a slice needs its own base render or can
     * reuse the settle bytes verbatim.
     */
    private function rangeHoldsEchoText(int $from, null|int $to): bool
    {
        $capable = $this->echoCapableIds();
        if ($capable === []) {
            return false;
        }

        $variant = $this->variantEntity();
        $decoded = json_decode($variant->canvas, true);
        $canvas = is_array($decoded) ? $decoded : [];
        $indexes = $this->textInputObjectBinder->layerIndexesByInputId($canvas, $variant->inputs);

        foreach ($capable as $inputId) {
            $index = $indexes[$inputId] ?? null;
            if ($index !== null && $index >= $from && ($to === null || $index < $to)) {
                return true;
            }
        }

        return false;
    }

    /**
     * The image state of the backdrop + overlay slices. Every placeholder sits
     * OUTSIDE every slice (the slices cut around them), so it paints nothing
     * either way; what matters is its LAYOUT influence. A slot that is not a
     * container member is hidden, as it always was. A slot that FLOWS in a
     * container (plan P2a) keeps its box — the texts around it must sit
     * exactly where the export puts them — unless the user hid it
     * (`hiddenValues`, mirrored from the image eye), in which case it
     * collapses like the export's.
     */
    private function allPlaceholdersHidden(): ResolvedImageOverrides
    {
        $flowing = array_flip($this->flowingSlotIds());
        $hidden = [];
        foreach ($this->variantEntity()->imageInputs as $input) {
            if (!isset($flowing[$input->inputId]) || ($this->hiddenValues[$input->inputId] ?? false) === true) {
                $hidden[$input->inputId] = true;
            }
        }

        return new ResolvedImageOverrides([], $hidden);
    }

    /**
     * Stack index of every locatable image placeholder object, keyed by
     * inputId — the z-positions the backdrop/overlay slices cut around.
     *
     * @return array<string, int>
     */
    private function placeholderStackIndexes(): array
    {
        $decoded = json_decode($this->variantEntity()->canvas, true);
        $canvas = is_array($decoded) ? $decoded : [];

        return $this->placeholderGeometry->placeholderObjectIndexesByInputId($canvas);
    }

    /**
     * Per-placeholder data for the fill controller + picker: the designer's
     * frame, the user limits, the stand-in url, and the gallery images the slot
     * may be filled from (already scoped to the allowed folders).
     *
     * @return list<array{
     *     inputId: string,
     *     name: null|string,
     *     description: null|string,
     *     allowMove: bool,
     *     allowResize: bool,
     *     allowRotate: bool,
     *     hidable: bool,
     *     frame: null|array{x: float, y: float, width: float, height: float},
     *     defaultImageUrl: null|string,
     *     images: list<array{id: string, url: string, directoryId: string, uploadedAt: string, name: null|string, nameBase: string, nameExt: string, width: null|int, height: null|int, sizeLabel: null|string, format: string, tooltip: string}>,
     *     directories: list<array{id: string, name: string}>,
     *     includesRoot: bool,
     *     canUpload: bool,
     *     isBackground: bool,
     *     layerIndex: int,
     *     opacity: float,
     *     blendMode: string,
     *     shadow: null|array{color: string, blur: float, offsetX: float, offsetY: float, affectStroke: false, nonScaling: true},
     *     frameRadius: float,
     *     frameBorder: null|array{color: string, width: float},
     *     filters: list<array<string, mixed>>,
     *     seed: null|array<string, mixed>
     * }>
     */
    public function imagePlaceholders(): array
    {
        $variant = $this->variantEntity();
        $this->denyAccessUnlessGranted($this->viewAttribute(), $variant);

        $decoded = json_decode($variant->canvas, true);
        $canvas = is_array($decoded) ? $decoded : [];
        $objects = $this->placeholderGeometry->placeholderObjectsByInputId($canvas);
        $stackIndexes = $this->placeholderGeometry->placeholderObjectIndexesByInputId($canvas);
        $project = $variant->template->project;

        $result = [];
        foreach ($variant->imageInputs as $input) {
            $object = $objects[$input->inputId] ?? null;

            $frame = null;
            $defaultImageUrl = null;
            if ($object !== null) {
                if ($input->isBackground) {
                    // Background slot: the frame IS the canvas — the designed
                    // object's cover-fit bbox overflows it and a fill re-covers
                    // the whole canvas anyway.
                    $cover = PlaceholderFrame::backgroundCover($variant->dimension);
                    $frame = [
                        'x' => $cover->x,
                        'y' => $cover->y,
                        'width' => $cover->width,
                        'height' => $cover->height,
                    ];
                } else {
                    $placeholderFrame = $this->placeholderGeometry->frameFromObject($object);
                    if ($placeholderFrame !== null) {
                        $frame = [
                            'x' => $placeholderFrame->x,
                            'y' => $placeholderFrame->y,
                            'width' => $placeholderFrame->width,
                            'height' => $placeholderFrame->height,
                        ];
                    }
                }
                $defaultImageUrl = $this->defaultImageUrl($object);
            }

            // Effective folders the slot may be filled from. An empty allow-list
            // is UNRESTRICTED: every project folder plus the gallery root. Only a
            // restricted slot whose every folder vanished is a dead end — the
            // template hides the upload field and explains why.
            $directories = $this->allowedDirectories->resolve($input, $project->id);
            $includesRoot = $this->allowedDirectories->includesRoot($input);

            $result[] = [
                'inputId' => $input->inputId,
                'name' => $input->name,
                'description' => $input->description,
                'allowMove' => $input->allowMove,
                'allowResize' => $input->allowResize,
                'allowRotate' => $input->allowRotate,
                'hidable' => $input->hidable,
                'frame' => $frame,
                'defaultImageUrl' => $defaultImageUrl,
                'images' => $this->allowedImages($project->id, $directories, $includesRoot),
                // Upload targets: with several possible targets the user picks one
                // in the UI (the server refuses to guess); a single folder — or
                // the root for unrestricted slots — is resolved server-side.
                'directories' => array_map(
                    static fn (FileDirectory $directory): array => [
                        'id' => $directory->id->toString(),
                        'name' => $directory->name,
                    ],
                    $directories,
                ),
                'includesRoot' => $includesRoot,
                'canUpload' => $directories !== [] || $includesRoot,
                // Fill semantics differ: cover-fit anchored top-left over the
                // whole canvas, no user transform (the limits above are forced
                // false for background slots).
                'isBackground' => $input->isBackground,
                // Designed z-position — the fill controller restacks the live
                // objects (and the overlay slices above them) by this.
                'layerIndex' => $stackIndexes[$input->inputId] ?? 0,
                // Admin-set design opacity (Fabric's native 0…1 key). The fill
                // controller draws the slot's picture client-side, so it
                // applies this to the stand-in AND the user's pick — a fill
                // never changes it (the server render keeps the object's
                // opacity through ImagePlacement's merge the same way).
                'opacity' => self::designOpacity($object),
                // Režim prolnutí ("Styl vrstvy") — the canvas operator, applied
                // the same way; the server keeps the object's own key too.
                'blendMode' => CanvasBlendMode::fromObject($object ?? [])->value,
                // Stín / záře: Fabric's native shadow (nonScaling px), or null.
                'shadow' => CanvasShadow::fromObject($object ?? [])?->toFabric(),
                // Zaoblení rohů + Tah along the slot's frame (fabric_image_frame.js).
                'frameRadius' => ImageFrameStyle::fromObject($object ?? [])->radius,
                'frameBorder' => ImageFrameStyle::fromObject($object ?? [])->toCanvas()['frameBorder'] ?? null,
                // Úpravy obrázku (Fabric filters) for the client's picture too.
                'filters' => ImageAdjustments::knownFilters($object ?? []),
                // Loaded-version state for this slot (see the LiveProp).
                'seed' => $this->seedImageValues[$input->inputId] ?? null,
            ];
        }

        return $result;
    }

    /**
     * Per-text-input data for the fill overlay (frame, rules, current value,
     * WYSIWYG seed, font/colour options) — see
     * {@see FillTextPlaceholders::placeholders()}, the ONE builder both fill
     * pages share. Mirrors {@see imagePlaceholders()}.
     *
     * @return list<array<string, mixed>>
     */
    public function textPlaceholders(): array
    {
        $variant = $this->variantEntity();
        $this->denyAccessUnlessGranted($this->viewAttribute(), $variant);

        return $this->fillTextPlaceholders->placeholders(
            $variant,
            $this->textValues,
            $this->hiddenValues,
            $this->fontValues,
            $this->echoCapableIds(),
            $this->fontOptions(),
        );
    }

    /**
     * The hidable containers — one panel toggle + one Live-bound
     * `hiddenValues[<containerId>]` mirror each ({@see FillContainerHides}).
     *
     * @return list<array{id: string, name: string, hidden: bool, memberCount: int}>
     */
    public function containerHides(): array
    {
        $variant = $this->variantEntity();
        $this->denyAccessUnlessGranted($this->viewAttribute(), $variant);

        return $this->fillContainerHides->placeholders([$variant], $this->hiddenValues);
    }

    /**
     * The containers that get ONE box + pencil opening a "container sheet"
     * instead of a pencil per member ({@see FillContainerSheets}).
     *
     * @return list<array<string, mixed>>
     */
    public function containerSheets(): array
    {
        $variant = $this->variantEntity();
        $this->denyAccessUnlessGranted($this->viewAttribute(), $variant);

        return $this->fillContainerSheets->forVariants([$variant], $this->hiddenValues);
    }

    /**
     * The repeatable rows' client payload ({@see FillRepeatableRows}): the
     * sheet's row controls, the "Všechna pole" row grouping and the add gate
     * read it. Empty for every design without rows.
     *
     * @return array<string, array<string, mixed>>
     */
    public function fillRows(): array
    {
        $variant = $this->variantEntity();
        $this->denyAccessUnlessGranted($this->viewAttribute(), $variant);

        return $this->fillRowsCache ??= FillRepeatableRows::forVariants([$variant], $this->rowCounts);
    }

    /** @var null|array<string, array<string, mixed>> */
    private null|array $fillRowsCache = null;

    /**
     * The recolourable shapes ({@see FillShapePlaceholders}) — one popover +
     * one preview box each, `frame` in canvas px (null = no box, the panel
     * still lists it).
     *
     * @return list<array<string, mixed>>
     */
    public function shapePlaceholders(): array
    {
        $variant = $this->variantEntity();
        $this->denyAccessUnlessGranted($this->viewAttribute(), $variant);

        $frames = $this->fillShapePlaceholders->frames($variant);

        return array_map(
            static fn (array $row): array => [...$row, 'frame' => $frames[$row['inputId']] ?? null],
            $this->fillShapePlaceholders->placeholders([$variant], $this->shapeColorValues),
        );
    }

    /**
     * The user-movable elements of the (expanded) variant — one row each
     * with the SERVER's designed frame, allowance, clamp bounds, deep
     * members and echo flag ({@see FillMovableElements}). The move tool
     * (variant-fill-overlay → fill_element_move.js) reads it from the
     * stage's `data-movable`; empty for every design without movable
     * elements. Memoized per request.
     *
     * @return array<string, array<string, mixed>>
     */
    public function movableElements(): array
    {
        if ($this->movableElementsCache !== null) {
            return $this->movableElementsCache;
        }

        $variant = $this->variantEntity();
        $this->denyAccessUnlessGranted($this->viewAttribute(), $variant);

        return $this->movableElementsCache = $this->fillMovableElements->forVariant($variant, $this->echoCapableIds());
    }

    /** @var null|array<string, array<string, mixed>> */
    private null|array $movableElementsCache = null;

    /**
     * The rich-text toolbar payload (pickable font faces + brand color
     * swatches), or null when the variant has no rich-text input — the
     * template then skips the WYSIWYG chrome entirely.
     *
     * @return null|array{
     *     fonts: list<array{family: string, fontName: string, faceName: string, weight: int, style: string, url: string}>,
     *     colors: list<string>,
     *     fontGroups: list<array{name: string, faces: list<array{family: string, faceName: string}>}>
     * }
     */
    public function richTextToolbar(): null|array
    {
        return $this->fillTextPlaceholders->richTextToolbar($this->variantEntity(), $this->fontOptions());
    }

    /**
     * The rich-text options, resolved whenever ANY fillable input can switch
     * fonts (rich, or a plain input the designer opened up) — the popovers'
     * face menus come from it and the whole-text font override is validated
     * against it in the render. Memoized: the resolver hits the fonts +
     * manuals queries and several render methods need it during one request.
     */
    private function fontOptions(): null|RichTextOptions
    {
        return $this->richTextOptionsCache ??= $this->fillTextPlaceholders->fontOptions($this->variantEntity());
    }

    /**
     * Project font faces for the fill page: @font-face declarations + explicit
     * loading so the overlay's client-side Fabric text measurement (container
     * reflow) uses the exact glyphs the server render does. Family naming
     * matches the renderer / editor convention: "<font> (<face>)".
     *
     * @return list<array{family: string, url: string}>
     */
    public function fontFaces(): array
    {
        $project = $this->variantEntity()->template->project;

        $result = [];
        foreach ($this->getFonts->allForProject($project->id) as $font) {
            foreach ($font->faces as $fontFace) {
                $result[] = [
                    'family' => $font->faceFamily($fontFace),
                    'url' => $this->uploaderHelper->getPublicPath($fontFace->filePath),
                ];
            }
        }

        return $result;
    }

    /**
     * The overlay's client-side reflow payload (designed frames + text
     * metrics + containers) — {@see FillTextPlaceholders::layoutData()}.
     *
     * @return array<string, mixed>
     */
    public function textLayoutData(): array
    {
        $variant = $this->variantEntity();
        $this->denyAccessUnlessGranted($this->viewAttribute(), $variant);

        return $this->fillTextPlaceholders->layoutData($variant);
    }

    /**
     * The echo-capable input ids — the texts the client-side echo layer draws
     * and the base renders blank. Memoized per request.
     *
     * @return list<string>
     */
    public function echoCapableIds(): array
    {
        if ($this->echoCapableIdsCache !== null) {
            return $this->echoCapableIdsCache;
        }

        $variant = $this->variantEntity();
        $decoded = json_decode($variant->canvas, true);
        $canvas = is_array($decoded) ? $decoded : [];

        return $this->echoCapableIdsCache = $this->echoCapableTextInputs->resolve($canvas, $variant->inputs);
    }

    /**
     * Everything the client-side echo painter needs (see
     * assets/editor/fill_text_echo.js): the designed textbox JSON per capable
     * input (stack order — the echo canvas preserves their mutual z-order),
     * the clean container trees it may reflow, and the per-input value
     * resolution rules. Null when nothing is echo-capable — the template then
     * skips the echo chrome entirely.
     *
     * @return null|array{
     *     width: int,
     *     height: int,
     *     canvasHeight: int,
     *     objects: list<array{inputId: string, object: array<array-key, mixed>}>,
     *     containers: list<array{id: string, maxHeight: float, memberInputIds: list<string>, memberContainerIds: list<string>, gap: null|float, spaceAfter: null|float, hidable?: true, name?: string, userMove?: array{vertical: bool, horizontal: bool, maxUp: null|float, maxDown: null|float, maxLeft: null|float, maxRight: null|float, offCanvas?: false}, repeat?: array{max: int, min: int, default: int}, repeatSlots?: list<string>, repeatSlotOf?: string, follows?: array{containerId: string, gap: float}, minHeight?: float}>,
     *     containerHides: array<string, list<string>>,
     *     inputs: array<string, array{richText: bool, lists: bool, maxLength: null|int, uppercase: bool}>,
     *     repeatRows?: array<string, array{min: int, max: int, default: int, slots: list<list<string>>}>
     * }
     */
    public function echoPayload(): null|array
    {
        $capable = $this->echoCapableIds();
        if ($capable === []) {
            return null;
        }

        $variant = $this->variantEntity();
        $decoded = json_decode($variant->canvas, true);
        $canvas = is_array($decoded) ? $decoded : [];
        $rawObjects = is_array($canvas['objects'] ?? null) ? $canvas['objects'] : [];

        $capableSet = array_flip($capable);
        $objects = [];
        foreach ($this->textInputObjectBinder->inputIdByObjectIndex($canvas, $variant->inputs) as $index => $inputId) {
            if (!isset($capableSet[$inputId])) {
                continue;
            }
            $object = $rawObjects[$index] ?? null;
            if (!is_array($object)) {
                continue;
            }
            // The echo enlivens the object verbatim; only the binding id must
            // ride along explicitly (Fabric v7 drops custom props on load, the
            // painter re-stamps it from this key).
            $objects[] = ['inputId' => $inputId, 'object' => $object];
            unset($capableSet[$inputId]);
        }

        $inputRules = [];
        foreach ($variant->inputs as $input) {
            if (in_array($input->inputId, $capable, true)) {
                $inputRules[$input->inputId] = [
                    'richText' => $input->richText,
                    'lists' => $input->richText && $input->lists,
                    'maxLength' => $input->maxLength,
                    'uppercase' => $input->uppercase,
                ];
            }
        }

        $payload = [
            'width' => $variant->dimension->width(),
            'height' => $variant->dimension->height(),
            'canvasHeight' => $variant->dimension->height(),
            'objects' => $objects,
            'containers' => array_map(
                static fn (CanvasContainer $container): array => $container->toArray(),
                $this->echoCapableTextInputs->cleanContainers($canvas, $capable),
            ),
            // A checked container hide mirror hides these texts in the echo
            // too — the render hides the whole tree.
            'containerHides' => $this->fillContainerHides->memberMap($variant),
            'inputs' => $inputRules,
        ];

        // Repeatable rows (container-rows P4): row id → slots' deep member
        // ids — the painters hide the slots beyond the `rowCounts` mirror
        // like the render does. Only for designs with rows (every other
        // payload keeps its exact shape).
        $repeatRows = RepeatableRows::slotMemberMap(CanvasContainer::collectionFromCanvas($canvas));
        if ($repeatRows !== []) {
            $payload['repeatRows'] = $repeatRows;
        }

        return $payload;
    }

    /**
     * Fingerprint of the fill state THIS render pass painted — stamped on the
     * Live-updated source elements so the echo controller can tell a settle
     * render that matches the current mirrors ("rest on server pixels") from a
     * stale one that raced the user's typing ("stay on the echo") — and, since
     * 2026-09-08, whether the overlay's render veil may go. djb2 over the
     * canonical UTF-8 serialization; the JS twin is
     * assets/controllers/fill_state_hash.js and must hash byte-identically.
     */
    public function fillStateHash(): string
    {
        $parts = [];

        $texts = $this->textValues;
        ksort($texts);
        foreach ($texts as $inputId => $value) {
            // The browser only ever sees "\n" in the <textarea> mirror (the
            // HTML parser and the textarea API value normalize CRLF/CR), and a
            // CRLF can be SEEDED here (a loaded version / draft of a textarea
            // form POST) — hash what the client hashes, or no settle would
            // ever match and the echo would never rest.
            $parts[] = 'T:' . $inputId . '=' . str_replace(["\r\n", "\r"], "\n", $value);
        }

        $hidden = $this->hiddenValues;
        ksort($hidden);
        foreach ($hidden as $inputId => $hide) {
            $parts[] = 'H:' . $inputId . '=' . ($hide ? '1' : '0');
        }

        $fonts = $this->fontValues;
        ksort($fonts);
        foreach ($fonts as $inputId => $family) {
            $parts[] = 'F:' . $inputId . '=' . $family;
        }

        $shapeColors = $this->shapeColorValues;
        ksort($shapeColors);
        foreach ($shapeColors as $inputId => $color) {
            $parts[] = 'S:' . $inputId . '=' . $color;
        }

        // Repeatable rows: only present for a design that has them, so
        // every other fill state hashes exactly as before. (M2's `O:`
        // offset lines follow this group: the agreed order is T H F S R O.)
        $rowCounts = $this->rowCounts;
        ksort($rowCounts);
        foreach ($rowCounts as $rowId => $count) {
            $parts[] = 'R:' . $rowId . '=' . $count;
        }

        // User-moved elements (M2): one `O:<id>=<x>,<y>` line per MOVED
        // element only — an unmoved one (and every design without movable
        // elements) hashes exactly as before. Numbers in the shared
        // {@see self::hashNumber()} format.
        $offsets = $this->offsetValues;
        ksort($offsets, SORT_STRING);
        foreach ($offsets as $id => $offset) {
            $x = ElementMoveAllowance::round2((float) $offset['x']);
            $y = ElementMoveAllowance::round2((float) $offset['y']);
            if ($x != 0.0 || $y != 0.0) {
                $parts[] = 'O:' . $id . '=' . self::hashNumber($x) . ',' . self::hashNumber($y);
            }
        }

        $canonical = implode("\n", $parts);

        $hash = 5381;
        for ($i = 0, $length = strlen($canonical); $i < $length; $i++) {
            $hash = (($hash * 33) ^ ord($canonical[$i])) & 0xFFFFFFFF;
        }

        return (string) $hash;
    }

    /**
     * An offset in the state hash: the 1/100-rounded value with two decimals,
     * trailing zeros (and a bare ".") dropped — "12.5", "-3.33", "40". The
     * JS twin is `hashNumber()` in fill_state_hash.js; both format the SAME
     * double (round2 is IEEE-identical in PHP and JS), so the strings agree.
     */
    public static function hashNumber(float $value): string
    {
        $text = number_format(ElementMoveAllowance::round2($value), 2, '.', '');
        $text = rtrim(rtrim($text, '0'), '.');

        return $text === '-0' || $text === '' ? '0' : $text;
    }

    /**
     * Pixels per design px for the preview images (backdrop, overlay slices,
     * the text-only preview). The page shows the artwork fitted to the screen
     * and lets the user zoom in, so a 1:1 render of a small design — a 90 × 50
     * mm business card is 1063 px wide — is stretched on a HiDPI screen and
     * its vector text and logos look soft. Supersampled up to 2×, until the
     * longer edge reaches {@see PREVIEW_TARGET_LONG_EDGE} px; big designs
     * (A4 at 300 ppi is 3508 px) already have the pixels and stay 1:1. The
     * fill controller draws every image back at the design size, whatever
     * its pixel size. Exports never use it.
     */
    public static function previewPixelRatio(int $width, int $height): float
    {
        $longEdge = max($width, $height);
        if ($longEdge <= 0) {
            return 1.0;
        }

        return round(max(1.0, min(TemplateVariantImageRenderer::MAX_PIXEL_RATIO, self::PREVIEW_TARGET_LONG_EDGE / $longEdge)), 2);
    }

    /**
     * @param list<string> $transparentTextInputIds
     */
    private function renderToDataUri(ResolvedImageOverrides $imageOverrides, null|CanvasSlice $slice = null, array $transparentTextInputIds = []): string
    {
        $variant = $this->variantEntity();
        $this->denyAccessUnlessGranted($this->viewAttribute(), $variant);

        // A re-render pass draws 2-3 Gotenberg renders; auth already
        // happened and nothing in a Live re-render writes session state
        // after this point, so hand the session back before the slow work
        // (see ReleaseSessionLock). Idempotent across the 2-3 calls of one
        // pass (a closed session stays closed).
        $request = $this->requestStack->getCurrentRequest();
        if ($request !== null) {
            $this->releaseSessionLock->release($request);
        }

        $overrides = $this->resolveTextOverrides->resolve(
            $variant->inputs,
            $this->buildProvidedValues(),
            truncateOverflow: true,
            richTextOptions: $this->fontOptions(),
        )->withShapeColors($this->resolveShapeColorOverrides->forVariant($variant, $this->shapeColorValues, lenient: true))
            ->withRowCounts($this->rowCounts)
            ->withOffsets(ResolveElementOffsets::forVariant($variant, $this->offsetValues, lenient: true));
        // Background-less slices are the transparent overlay layers: flat, tiny,
        // and PNG measured FASTER for exactly that shape (0.147s vs 0.220s for
        // WebP, saving only ~7KB). Everything that paints a background is the
        // image-rich case where WebP wins twice — 0.292s vs 0.388s and ~10x
        // smaller at social size, 1.00s vs 1.56s and ~14x smaller at A4 print.
        // Payload matters as much as time here: these bytes get base64'd into
        // the Live response 2-3x per keystroke.
        //
        // This is purely a SPEED split, not a fidelity one — lossy previews are
        // an accepted trade-off; every EXPORT path stays lossless PNG.
        //
        // `withBackground` is not a flag invented for this: it is the same
        // predicate that already drives omitBackground() in the renderer, and
        // CanvasSlice::overlayGapsAbovePlaceholders() hardcodes it false for
        // exactly the overlay gaps. So one expression covers all three callers:
        // previewDataUri() (no slice) and backdropDataUri() (withBackground:
        // true) get WebP, overlaySlices() gets PNG.
        $format = ($slice !== null && !$slice->withBackground)
            ? RenderImageFormat::Png
            : RenderImageFormat::Webp;

        try {
            $bytes = $this->renderer->renderToBytes(
                $variant,
                $overrides,
                $imageOverrides,
                slice: $slice,
                format: $format,
                transparentTextInputIds: $transparentTextInputIds,
                pixelRatio: self::previewPixelRatio($variant->dimension->width(), $variant->dimension->height()),
            );
        } catch (TemplateRenderUnavailable) {
            // The renderer is overloaded. A fill page draws 2-3 renders (backdrop
            // + one per overlay slice) on EVERY edit, so letting this bubble
            // would 503 the Live re-render and leave the page stuck on its
            // spinner. Degrade to "no preview this round" instead: the form and
            // its values survive, and the next edit tries again.
            $this->renderUnavailable = true;

            return '';
        }

        if ($bytes === '') {
            return '';
        }

        return $format->dataUriPrefix() . base64_encode($bytes);
    }

    /**
     * `directoryId` ('' = gallery root) drives the picker modal's folder
     * navigation — thumbs are filtered client-side by their folder. Each image
     * carries the gallery tile caption ({@see GalleryImageCaption}) so the
     * picker reads like the gallery; sizes missing on old uploads heal here
     * too (one persisted header read, never repeated).
     *
     * @param list<FileDirectory> $directories the slot's effective allowed folders
     * @return list<array{id: string, url: string, directoryId: string, uploadedAt: string, name: null|string, nameBase: string, nameExt: string, width: null|int, height: null|int, sizeLabel: null|string, format: string, tooltip: string}>
     */
    private function allowedImages(UuidInterface $projectId, array $directories, bool $includeRoot): array
    {
        $directoryIds = array_map(static fn (FileDirectory $directory): UuidInterface => $directory->id, $directories);

        $files = $this->fileUploadRepository->listByProjectSourceAndDirectories($projectId, FileSource::ProjectImage, $directoryIds, $includeRoot);
        $this->pixelSizeBackfill->backfill($files);

        return array_map(
            fn (FileUpload $file): array => [
                'id' => $file->id->toString(),
                'url' => $this->uploaderHelper->getPublicPath($file->path),
                'directoryId' => $file->directory?->id->toString() ?? '',
                'uploadedAt' => $file->uploadedAt->format('Y-m-d H:i'),
                ...$this->caption->describe($file),
            ],
            $files,
        );
    }

    /**
     * A canvas object's own opacity, clamped to 0…1 (absent = 1).
     *
     * @param null|array<array-key, mixed> $object
     */
    private static function designOpacity(null|array $object): float
    {
        $value = $object['opacity'] ?? 1;

        return is_numeric($value) ? max(0.0, min(1.0, (float) $value)) : 1.0;
    }

    /**
     * @param array<array-key, mixed> $object
     */
    private function defaultImageUrl(array $object): null|string
    {
        $assetPath = $object['assetPath'] ?? null;
        if (is_string($assetPath) && $assetPath !== '') {
            return $this->uploaderHelper->getPublicPath($assetPath);
        }

        $src = $object['src'] ?? null;
        if (is_string($src) && $src !== '' && !str_starts_with($src, 'data:')) {
            return $src;
        }

        return null;
    }

    /**
     * Merge the three writable LiveProps into the shape ResolveTextOverrides
     * expects: `{ inputId: { value?: string, hide?: bool, fontFamily?: string } }`.
     *
     * @return array<string, array{value?: string, hide?: bool, fontFamily?: string}>
     */
    private function buildProvidedValues(): array
    {
        /** @var array<string, array{value?: string, hide?: bool, fontFamily?: string}> $merged */
        $merged = [];

        foreach ($this->textValues as $inputId => $value) {
            $merged[$inputId] = ['value' => $value];
        }

        foreach ($this->hiddenValues as $inputId => $hide) {
            if (!isset($merged[$inputId])) {
                $merged[$inputId] = [];
            }
            $merged[$inputId]['hide'] = $hide;
        }

        // "" is the select's "výchozí" option — no override.
        foreach ($this->fontValues as $inputId => $family) {
            if ($family === '') {
                continue;
            }
            if (!isset($merged[$inputId])) {
                $merged[$inputId] = [];
            }
            $merged[$inputId]['fontFamily'] = $family;
        }

        return $merged;
    }
}
