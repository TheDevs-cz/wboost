<?php

declare(strict_types=1);

namespace WBoost\Web\Mcp\Design\Dsl;

use Ramsey\Uuid\Uuid;
use WBoost\Web\Exceptions\InvalidDesignDocument;
use WBoost\Web\Value\CanvasBlendMode;
use WBoost\Web\Value\CanvasShadow;
use WBoost\Web\Value\CanvasShadowKind;
use WBoost\Web\Value\CanvasShapeGradient;
use WBoost\Web\Value\CanvasShapeGradientStop;
use WBoost\Web\Value\CanvasShapeKind;
use WBoost\Web\Value\CanvasShapeStroke;
use WBoost\Web\Value\ContainerRepeat;
use WBoost\Web\Value\ElementMoveAllowance;
use WBoost\Web\Value\ImageAdjustments;
use WBoost\Web\Value\ImageFrameStyle;
use WBoost\Web\Value\RichText;
use WBoost\Web\Value\ShapeColorTarget;
use WBoost\Web\Value\TextBackground;

/**
 * The strict parser for the design DSL (plan §3.4) — decoded JSON in, a
 * validated {@see DesignDocument} out, {@see InvalidDesignDocument} otherwise.
 *
 * ## Why it lives in `Dsl/` and is used statically
 *
 * `src/Mcp/Design/Dsl/` is excluded from the service container (S0-T4) because
 * it holds value objects, and this parser is a **pure function of its input**:
 * it has no dependencies, no state that outlives a call, and — by design — no
 * project context at all. That last part is the load-bearing one. Face-string
 * membership, gallery-image existence and brand-palette conformance are
 * checked by the compiler and the linter, which DO know the project; keeping
 * the parser context-free is what stops "is this font real?" from leaking into
 * "is this document well-formed?". A service would give it a lifecycle it does
 * not need and an injection point that invites exactly that leak. Same
 * reasoning, same shape as `RichText::fromRaw()` / `CanvasContainer::fromArray()`
 * in `src/Value/`.
 *
 * ## Why it is strict
 *
 * Plan §3.4: *"Unknown keys rejected (agents hallucinate keys — silent
 * acceptance produces silently wrong designs)."* An agent that writes
 * `fontSize` instead of `size`, or `colour` instead of `color`, is told, with
 * the nearest valid key suggested. Silently applying the default instead
 * produces a design that is wrong in a way nobody can see in the JSON.
 *
 * ## Why it reports every problem at once
 *
 * Validation continues past the first failure and the exception carries the
 * whole list ({@see InvalidDesignDocument::$violations}). An authoring agent
 * that gets five problems in one response fixes them in one turn; dying on the
 * first costs five round trips of a tool that also renders. Within a single
 * node validation does short-circuit — once `at` is known not to be an object
 * there is nothing sensible to say about `at.col`.
 *
 * ## Grammar surface
 *
 * The `*_KEYS` constants below ARE the grammar's key sets: they drive
 * validation, the "allowed keys" half of every unknown-key message, and
 * (S6-T3) the Skill's generated DSL reference, so the documentation cannot
 * drift from the parser.
 */
final class DslParser
{
    /** @var list<string> */
    public const array ROOT_KEYS = ['canvas', 'elements'];

    /** @var list<string> */
    public const array CANVAS_KEYS = ['width', 'height', 'background'];

    /** @var list<string> */
    public const array CANVAS_BACKGROUND_KEYS = ['image', 'fill'];

    /** @var list<string> */
    public const array AT_KEYS = ['area', 'col', 'marginX', 'marginY', 'offsetX', 'offsetY'];

    /** @var list<string> */
    public const array TEXT_KEYS = ['kind', 'id', 'text', 'font', 'size', 'color', 'align', 'lineHeight', 'letterSpacing', 'opacity', 'blend', 'shadow', 'background', 'at', 'x', 'y', 'width', 'input', 'userMove'];

    /** „Pozadí textu“ — a text's `background` block ({@see TextBackground}). */
    public const array TEXT_BACKGROUND_KEYS = ['fill', 'padding', 'width', 'gap', 'height', 'userColor'];

    public const array TEXT_BACKGROUND_PADDING_KEYS = ['top', 'right', 'bottom', 'left'];

    public const array TEXT_BACKGROUND_USER_COLOR_KEYS = ['colors', 'free'];

    /** @var list<string> */
    public const array TEXT_INPUT_KEYS = ['name', 'maxLength', 'uppercase', 'hidable', 'locked', 'richText', 'sampleValue', 'allowedFonts', 'fontChoice', 'allowedColors'];

    /** @var list<string> */
    public const array IMAGE_KEYS = ['kind', 'id', 'asset', 'at', 'x', 'y', 'width', 'height', 'input', 'mirror', 'opacity', 'blend', 'shadow', 'cornerRadius', 'border', 'adjust', 'userMove'];

    /** @var list<string> */
    public const array IMAGE_INPUT_KEYS = ['name', 'placeholder', 'allowMove', 'allowResize', 'allowRotate', 'hidable', 'allowedDirectories'];

    /** @var list<string> */
    public const array SHAPE_KEYS = ['kind', 'id', 'shape', 'fill', 'stroke', 'strokeWidth', 'strokeStyle', 'cornerRadius', 'opacity', 'blend', 'shadow', 'name', 'locked', 'userColor', 'at', 'x', 'y', 'width', 'height', 'userMove'];

    /**
     * The keys of a shape's `userColor` block ({@see ShapeUserColor}).
     *
     * @var list<string>
     */
    public const array SHAPE_USER_COLOR_KEYS = ['target', 'colors', 'free'];

    /**
     * A gradient `fill` object. `angle` is accepted (and ignored) for a radial
     * gradient rather than refused: the canonical wire form emits every key
     * with its resolved value, so a radial element's own `toArray()` has to
     * re-parse.
     *
     * @var list<string>
     */
    public const array SHAPE_FILL_KEYS = ['type', 'angle', 'from', 'to', 'stops'];

    /**
     * One entry of a gradient's `stops` list ({@see CanvasShapeGradientStop}).
     *
     * @var list<string>
     */
    public const array SHAPE_FILL_STOP_KEYS = ['at', 'color', 'opacity'];

    /** @var list<string> */
    public const array BACKGROUND_KEYS = ['kind', 'id', 'asset', 'fill', 'fillable', 'opacity', 'blend', 'adjust'];

    /** @var list<string> */
    public const array CONTAINER_KEYS = ['kind', 'id', 'members', 'children', 'maxHeight', 'gap', 'spaceAfter', 'hidable', 'name', 'userMove', 'repeat', 'follows', 'minHeight'];

    /** @var list<string> */
    public const array REPEAT_KEYS = ['max', 'min', 'default', 'slots'];

    /**
     * The `follows` block ("Navázat pod", {@see ContainerFollowSpec}).
     *
     * @var list<string>
     */
    public const array FOLLOWS_KEYS = ['container', 'gap'];

    /**
     * The `userMove` block ("Uživatel může posunout") — the canvas contract's
     * own vocabulary ({@see ElementMoveAllowance}), so what the editor saves
     * is what the DSL says.
     *
     * @var list<string>
     */
    public const array USER_MOVE_KEYS = ['vertical', 'horizontal', 'maxUp', 'maxDown', 'maxLeft', 'maxRight', 'offCanvas'];

    /** "Styl vrstvy" › stín / záře block on text, image and shape. */
    public const array SHADOW_KEYS = ['kind', 'color', 'opacity', 'angle', 'distance', 'size'];

    /** "Styl vrstvy" › an image's Tah (inside border along its frame). */
    public const array IMAGE_BORDER_KEYS = ['color', 'width'];

    /** "Styl vrstvy" › Úpravy obrázku on an image / a picture background. */
    public const array ADJUST_KEYS = ['brightness', 'contrast', 'saturation', 'hue', 'grayscale', 'blur'];

    /**
     * Slug shape: lowercase only, so two ids can never differ by case alone —
     * `headline` and `Headline` would be distinct keys carrying near-identical
     * meaning, and slug identity is what maps to an existing input's UUID.
     */
    public const string SLUG_PATTERN = '/^[a-z0-9][a-z0-9_-]*$/';

    public const int MAX_SLUG_LENGTH = 64;

    /**
     * Control characters no string of a design may hold: C0 except tab, line
     * feed and carriage return; DEL; C1. {@see checkControlCharacters()}.
     */
    public const string CONTROL_CHARACTER_PATTERN = '/[\x{00}-\x{08}\x{0B}\x{0C}\x{0E}-\x{1F}\x{7F}-\x{9F}]/u';

    /** For messages: every control character, line breaks and tabs included. */
    private const string CONTROL_CHARACTER_PATTERN_ALL = '/[\x{00}-\x{1F}\x{7F}-\x{9F}]/u';

    /** The control-character walk stops below this depth; no grammar is deeper than 8. */
    private const int MAX_WALK_DEPTH = 32;

    private const int MAX_CONTROL_CHARACTER_VIOLATIONS = 10;

    /** @var list<DslViolation> */
    private array $violations = [];

    /** @var array<string, int> element id => the index that first claimed it */
    private array $seenIds = [];

    private int $controlCharacterViolations = 0;

    private function __construct()
    {
    }

    /**
     * @param mixed $payload the decoded JSON document (associative arrays)
     *
     * @throws InvalidDesignDocument
     */
    public static function parse(mixed $payload): DesignDocument
    {
        return (new self())->run($payload);
    }

    /**
     * Convenience for callers holding the raw string (tests, and any client
     * that hands a JSON-encoded object where the schema asked for an object).
     *
     * @throws InvalidDesignDocument
     */
    public static function parseJson(string $json): DesignDocument
    {
        try {
            /** @var mixed $decoded */
            $decoded = json_decode($json, true, 512, JSON_THROW_ON_ERROR);
        } catch (\JsonException $exception) {
            throw InvalidDesignDocument::malformed(
                sprintf('The design is not valid JSON: %s.', $exception->getMessage()),
            );
        }

        return self::parse($decoded);
    }

    /**
     * @throws InvalidDesignDocument
     */
    private function run(mixed $payload): DesignDocument
    {
        if (!is_array($payload) || ($payload !== [] && array_is_list($payload))) {
            throw InvalidDesignDocument::malformed(sprintf(
                'The design must be a JSON object with "canvas" and "elements" keys, got %s.',
                self::describe($payload),
            ));
        }

        $this->checkControlCharacters('', $payload, 0);

        $this->checkKeys('', $payload, self::ROOT_KEYS, 'the design document');

        $canvas = $this->requirePresent('', $payload, 'canvas')
            ? $this->parseCanvas($payload['canvas'] ?? null)
            : null;

        $elements = $this->parseElements($payload['elements'] ?? null);

        $this->checkDocument($elements, $canvas);

        if ($this->violations !== []) {
            throw InvalidDesignDocument::fromViolations($this->violations);
        }

        // Unreachable for a violation-free parse: every null above records one.
        if ($canvas === null) {
            throw InvalidDesignDocument::malformed('canvas is required.');
        }

        return new DesignDocument($canvas, array_values($elements));
    }

    // -----------------------------------------------------------------
    // canvas
    // -----------------------------------------------------------------

    private function parseCanvas(mixed $raw): null|CanvasSpec
    {
        if (!$this->isObject($raw)) {
            $this->violation('canvas', DslErrorCode::InvalidType, sprintf(
                'canvas must be an object with "width" and "height", got %s.',
                self::describe($raw),
            ));

            return null;
        }

        $this->checkKeys('canvas', $raw, self::CANVAS_KEYS, 'the canvas block');

        $width = $this->requirePresent('canvas', $raw, 'width')
            ? $this->readCanvasSide('canvas', $raw, 'width')
            : null;
        $height = $this->requirePresent('canvas', $raw, 'height')
            ? $this->readCanvasSide('canvas', $raw, 'height')
            : null;

        $backgroundImage = null;
        $backgroundFill = null;
        $background = $raw['background'] ?? null;

        if ($background !== null) {
            if (!$this->isObject($background)) {
                $this->violation('canvas.background', DslErrorCode::InvalidType, sprintf(
                    'canvas.background must be an object with "image" and/or "fill", got %s.',
                    self::describe($background),
                ));
            } else {
                $this->checkKeys('canvas.background', $background, self::CANVAS_BACKGROUND_KEYS, 'the canvas background');
                $backgroundImage = $this->readAssetId('canvas.background', $background, 'image');
                $backgroundFill = $this->readHexColor('canvas.background', $background, 'fill');
            }
        }

        if ($width === null || $height === null) {
            return null;
        }

        return new CanvasSpec($width, $height, $backgroundImage, $backgroundFill);
    }

    /**
     * @param array<array-key, mixed> $data
     */
    private function readCanvasSide(string $path, array $data, string $key): null|int
    {
        $value = $this->readInt($path, $data, $key);

        if ($value === null) {
            return null;
        }

        if ($value < 1 || $value > CanvasSpec::MAX_SIDE) {
            $this->invalidValue($path, $key, sprintf(
                'must be between 1 and %d canvas pixels, got %d. Print sizes are authored at their 300 DPI raster size (A4 = 2480 x 3508), never in millimetres',
                CanvasSpec::MAX_SIDE,
                $value,
            ));

            return null;
        }

        return $value;
    }

    // -----------------------------------------------------------------
    // elements
    // -----------------------------------------------------------------

    /**
     * @return array<int, DesignElement> keyed by the index in `elements[]`
     */
    private function parseElements(mixed $raw): array
    {
        if ($raw === null) {
            $this->violation('elements', DslErrorCode::MissingKey, 'elements is required (an array of element objects in stack order, bottom to top; use [] for an empty design).');

            return [];
        }

        if (!is_array($raw) || ($raw !== [] && !array_is_list($raw))) {
            $this->violation('elements', DslErrorCode::InvalidType, sprintf(
                'elements must be an array of element objects in stack order (bottom to top), got %s.',
                self::describe($raw),
            ));

            return [];
        }

        $elements = [];

        foreach ($raw as $index => $rawElement) {
            $element = $this->parseElement($index, $rawElement);

            if ($element !== null) {
                $elements[$index] = $element;
            }
        }

        return $elements;
    }

    private function parseElement(int $index, mixed $raw): null|DesignElement
    {
        $path = sprintf('elements[%d]', $index);

        if (!$this->isObject($raw)) {
            $this->violation($path, DslErrorCode::InvalidType, sprintf(
                '%s must be an object with a "kind" key, got %s.',
                $path,
                self::describe($raw),
            ));

            return null;
        }

        $rawKind = $raw['kind'] ?? null;

        if ($rawKind === null) {
            $this->violation(self::join($path, 'kind'), DslErrorCode::MissingKey, sprintf(
                '%s.kind is required. Allowed kinds: %s.',
                $path,
                implode(', ', ElementKind::values()),
            ));

            return null;
        }

        $kind = is_string($rawKind) ? ElementKind::tryFrom($rawKind) : null;

        if ($kind === null) {
            $this->violation(self::join($path, 'kind'), DslErrorCode::InvalidValue, sprintf(
                '%s.kind must be one of: %s. Got %s.',
                $path,
                implode(', ', ElementKind::values()),
                self::describe($rawKind),
            ));

            return null;
        }

        $allowedKeys = match ($kind) {
            ElementKind::Text => self::TEXT_KEYS,
            ElementKind::Image => self::IMAGE_KEYS,
            ElementKind::Shape => self::SHAPE_KEYS,
            ElementKind::Background => self::BACKGROUND_KEYS,
            ElementKind::Container => self::CONTAINER_KEYS,
        };

        $this->checkKeys($path, $raw, $allowedKeys, sprintf('a "%s" element', $kind->value));

        $id = $this->parseId($path, $index, $raw);

        $element = match ($kind) {
            ElementKind::Text => $this->parseTextElement($path, $raw, $id),
            ElementKind::Image => $this->parseImageElement($path, $raw, $id),
            ElementKind::Shape => $this->parseShapeElement($path, $raw, $id),
            ElementKind::Background => $this->parseBackgroundElement($path, $raw, $id),
            ElementKind::Container => $this->parseContainerElement($path, $raw, $id),
        };

        return $element;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function parseTextElement(string $path, array $raw, null|string $id): null|TextElement
    {
        $text = $this->requirePresent($path, $raw, 'text', 'The designed stand-in copy — what the editor shows and what renders when nothing was filled.')
            ? $this->readString($path, $raw, 'text')
            : null;

        $font = $this->requirePresent($path, $raw, 'font', 'An exact face string from get_context, e.g. "Hero New (Hero New ExtraBold)".')
            ? $this->readNonEmptyString($path, $raw, 'font')
            : null;

        $size = $this->requirePresent($path, $raw, 'size', 'The font size in canvas pixels.')
            ? $this->readPositiveNumber($path, $raw, 'size')
            : null;

        $color = $this->readHexColor($path, $raw, 'color') ?? TextElement::DEFAULT_COLOR;
        $align = $this->readTextAlign($path, $raw);
        $lineHeight = $this->readPositiveNumber($path, $raw, 'lineHeight') ?? TextElement::DEFAULT_LINE_HEIGHT;
        $letterSpacing = $this->readLetterSpacing($path, $raw);
        $opacity = $this->readOpacity($path, $raw);
        $blend = $this->readBlend($path, $raw);
        $shadow = $this->readShadow($path, $raw);
        $background = $this->readTextBackground($path, $raw);
        $placement = $this->parsePlacement($path, $raw, allowHeight: false);
        $input = $this->parseTextInput($path, $raw['input'] ?? null);
        $userMove = $this->readUserMove($path, $raw);

        if ($id === null || $text === null || $font === null || $size === null || $placement === null) {
            return null;
        }

        return new TextElement($id, $text, $font, $size, $color, $align, $lineHeight, $placement, $input, $opacity, $userMove, $letterSpacing, $blend, $shadow, $background);
    }

    /**
     * „Pozadí textu“: `background: {fill, padding?, width?, gap?, height?,
     * userColor?}` — a coloured background behind the text's lines that grows
     * with the text. `fill` is a hex colour or a gradient (a shape's fill
     * grammar); `padding` one number for every side or `{top, right, bottom,
     * left}`; `width` "line" (each line its own bar, the default), "longest"
     * (every bar as wide as the longest line — with gap 0 one block) or "box"
     * (every bar the element's width); `gap` the space between two
     * bars (negative = they overlap);
     * `height` a FIXED height (the text is centred, overflow clipped);
     * `userColor: {colors, free}` lets the end user recolour it.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readTextBackground(string $path, array $raw): null|TextBackground
    {
        $value = $raw['background'] ?? null;

        if ($value === null) {
            return null;
        }

        $blockPath = self::join($path, 'background');

        if (!is_array($value) || array_is_list($value)) {
            $this->wrongType($path, 'background', sprintf('an object {%s} (or null)', implode(', ', self::TEXT_BACKGROUND_KEYS)), $value);

            return null;
        }

        $this->checkKeys($blockPath, $value, self::TEXT_BACKGROUND_KEYS, 'a text background');

        if (!array_key_exists('fill', $value)) {
            $this->violation(self::join($blockPath, 'fill'), DslErrorCode::MissingKey, sprintf(
                '%s is required: the background colour — a hex string like "#285e58" or a gradient object.',
                self::join($blockPath, 'fill'),
            ));
        }

        $fill = $this->readShapeFill($blockPath, $value);

        $padding = ['top' => 0.0, 'right' => 0.0, 'bottom' => 0.0, 'left' => 0.0];
        $rawPadding = $value['padding'] ?? null;
        if (is_int($rawPadding) || is_float($rawPadding)) {
            $all = $this->readNonNegativeNumber($blockPath, $value, 'padding') ?? 0.0;
            $padding = ['top' => $all, 'right' => $all, 'bottom' => $all, 'left' => $all];
        } elseif (is_array($rawPadding) && !array_is_list($rawPadding)) {
            $paddingPath = self::join($blockPath, 'padding');
            $this->checkKeys($paddingPath, $rawPadding, self::TEXT_BACKGROUND_PADDING_KEYS, 'a background padding');
            foreach (self::TEXT_BACKGROUND_PADDING_KEYS as $side) {
                $padding[$side] = $this->readNonNegativeNumber($paddingPath, $rawPadding, $side) ?? 0.0;
            }
        } elseif ($rawPadding !== null) {
            $this->wrongType($blockPath, 'padding', 'a number (every side) or an object {top, right, bottom, left}', $rawPadding);
        }

        $width = $value['width'] ?? TextBackground::WIDTH_LINE;
        if (!is_string($width) || !in_array($width, TextBackground::WIDTH_MODES, true)) {
            $this->invalidValue($blockPath, 'width', sprintf(
                'must be one of %s — "line" = each line its own bar, "longest" = all bars as wide as the longest line, "box" = all bars the element\'s width — got %s',
                implode(', ', array_map(static fn (string $mode): string => '"' . $mode . '"', TextBackground::WIDTH_MODES)),
                self::describe($width),
            ));
            $width = TextBackground::WIDTH_LINE;
        }

        $gap = $this->readNumber($blockPath, $value, 'gap') ?? 0.0;
        $height = $this->readPositiveNumber($blockPath, $value, 'height');

        $userColor = false;
        $userColors = [];
        $userColorFree = false;
        $rawUser = $value['userColor'] ?? null;
        if (is_array($rawUser) && !array_is_list($rawUser)) {
            $userPath = self::join($blockPath, 'userColor');
            $this->checkKeys($userPath, $rawUser, self::TEXT_BACKGROUND_USER_COLOR_KEYS, 'a background\'s userColor');
            $userColor = true;
            $userColors = $this->readColorList($userPath, $rawUser, 'colors') ?? [];
            $userColorFree = $this->readBool($userPath, $rawUser, 'free', false);
        } elseif ($rawUser !== null) {
            $this->wrongType($blockPath, 'userColor', sprintf('an object {%s} (or null)', implode(', ', self::TEXT_BACKGROUND_USER_COLOR_KEYS)), $rawUser);
        }

        if ($fill === null) {
            return null;
        }

        return new TextBackground(
            fill: $fill instanceof CanvasShapeGradient ? $fill->toFabric() : $fill,
            paddingTop: $padding['top'],
            paddingRight: $padding['right'],
            paddingBottom: $padding['bottom'],
            paddingLeft: $padding['left'],
            widthMode: $width,
            gap: $gap,
            fixedHeight: $height,
            userColor: $userColor,
            userColors: $userColors,
            userColorFree: $userColorFree,
        );
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function parseImageElement(string $path, array $raw, null|string $id): null|ImageElement
    {
        $assetId = $this->readAssetId($path, $raw, 'asset');
        $placement = $this->parsePlacement($path, $raw, allowHeight: true);
        $input = $this->parseImageInput($path, $raw['input'] ?? null);
        $mirror = $this->readBool($path, $raw, 'mirror', false);
        $opacity = $this->readOpacity($path, $raw);
        $blend = $this->readBlend($path, $raw);
        $shadow = $this->readShadow($path, $raw);
        $frame = $this->readImageFrame($path, $raw);
        $adjust = $this->readAdjust($path, $raw);
        $userMove = $this->readUserMove($path, $raw);

        // A fill re-places a placeholder's picture and resets its flip
        // (ImagePlacement) — a mirrored placeholder would preview a state no
        // export reproduces.
        if ($mirror && $input !== null && $input->placeholder) {
            $this->violation(self::join($path, 'mirror'), DslErrorCode::InvalidValue, sprintf(
                '%s: only a decorative image can be mirrored. A fillable placeholder\'s picture is re-placed when it is filled, which resets any mirroring — drop "mirror" or make the image decorative.',
                self::join($path, 'mirror'),
            ));
            $mirror = false;
        }

        // A placeholder's own "allowMove" pans the PICTURE inside its frame;
        // moving the frame itself is not offered for fillable slots (v1).
        if ($userMove !== null && $input !== null && $input->placeholder) {
            $this->violation(self::join($path, 'userMove'), DslErrorCode::InvalidValue, sprintf(
                '%s: only a decorative image can be moved by the user. On a fillable placeholder use input.allowMove — it lets the user pan the picture inside the frame; the frame itself stays put.',
                self::join($path, 'userMove'),
            ));
            $userMove = null;
        }

        if ($id === null || $placement === null) {
            return null;
        }

        return new ImageElement($id, $assetId, $placement, $input, $mirror, $opacity, $userMove, $blend, $shadow, $frame, $adjust ?? new ImageAdjustments());
    }

    /**
     * A vector shape. Only `shape` is required — everything else has a
     * defensible default, because the commonest authored shape is a flat
     * coloured block and making an agent spell out "no border, square corners,
     * fully opaque" every time is grammar for its own sake.
     *
     * @param array<array-key, mixed> $raw
     */
    private function parseShapeElement(string $path, array $raw, null|string $id): null|ShapeElement
    {
        $shape = $this->requirePresent($path, $raw, 'shape', sprintf('Which shape to draw: %s.', implode(', ', CanvasShapeKind::values())))
            ? $this->readShapeKind($path, $raw)
            : null;

        $fill = $this->readShapeFill($path, $raw) ?? ShapeElement::DEFAULT_FILL;
        $stroke = $this->readHexColor($path, $raw, 'stroke');
        $strokeWidth = $this->readNonNegativeNumber($path, $raw, 'strokeWidth') ?? 0.0;
        $strokeStyle = $this->readShapeStroke($path, $raw);
        $cornerRadius = $this->readNonNegativeNumber($path, $raw, 'cornerRadius') ?? 0.0;
        $opacity = $this->readOpacity($path, $raw);
        $blend = $this->readBlend($path, $raw);
        $shadow = $this->readShadow($path, $raw);
        $name = $this->readString($path, $raw, 'name');
        $locked = $this->readBool($path, $raw, 'locked', false);
        $userColor = $this->readShapeUserColor($path, $raw);
        $userMove = $this->readUserMove($path, $raw);
        $placement = $this->parsePlacement($path, $raw, allowHeight: true);

        // Rounding is a rectangle affordance. On an Ellipse (and on the Circle
        // and Polygon that carry no rx/ry at all) Fabric's `rx`/`ry` ARE the
        // radii — honouring a corner radius there would silently resize the
        // shape, so it is refused rather than ignored. Zero always passes: the
        // canonical wire form emits the key for every kind.
        if ($shape !== null && $cornerRadius > 0.0 && !$shape->supportsCornerRadius()) {
            $this->violation(self::join($path, 'cornerRadius'), DslErrorCode::InvalidValue, sprintf(
                '%s.cornerRadius only applies to a %s. A "%s" has no corners to round, so leave it at 0.',
                $path,
                implode(' / ', array_map(
                    static fn (CanvasShapeKind $case): string => $case->value,
                    array_filter(CanvasShapeKind::cases(), static fn (CanvasShapeKind $case): bool => $case->supportsCornerRadius()),
                )),
                $shape->value,
            ));

            return null;
        }

        if ($id === null || $shape === null || $placement === null) {
            return null;
        }

        return new ShapeElement(
            id: $id,
            shape: $shape,
            fill: $fill,
            stroke: $stroke,
            strokeWidth: $strokeWidth,
            strokeStyle: $strokeStyle,
            cornerRadius: $cornerRadius,
            opacity: $opacity,
            name: $name,
            locked: $locked,
            placement: $placement,
            userColor: $userColor,
            userMove: $userMove,
            blend: $blend,
            shadow: $shadow,
        );
    }

    /**
     * `userColor: {target, colors?, free?}` — absent / null = decorative.
     * Whether the targeted part is actually paintable (a gradient fill, a
     * width-less border) is NOT refused here: the editor lets a designer set
     * it up the same way and {@see \WBoost\Web\Value\ShapeColorInput}
     * simply does not offer what cannot be painted.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readShapeUserColor(string $path, array $raw): null|ShapeUserColor
    {
        $value = $raw['userColor'] ?? null;

        if ($value === null) {
            return null;
        }

        $blockPath = self::join($path, 'userColor');

        if (!is_array($value) || array_is_list($value)) {
            $this->wrongType($path, 'userColor', sprintf('an object {%s} (or null)', implode(', ', self::SHAPE_USER_COLOR_KEYS)), $value);

            return null;
        }

        $this->checkKeys($blockPath, $value, self::SHAPE_USER_COLOR_KEYS, 'a shape\'s userColor');

        $rawTarget = $value['target'] ?? null;
        $target = is_string($rawTarget) ? ShapeColorTarget::tryFrom($rawTarget) : null;

        if ($target === null || !in_array($target, ShapeColorTarget::shapeCases(), true)) {
            $this->invalidValue($blockPath, 'target', sprintf(
                'must be one of %s — what one picked colour repaints — got %s',
                implode(', ', array_map(static fn (ShapeColorTarget $case): string => '"' . $case->value . '"', ShapeColorTarget::shapeCases())),
                self::describe($rawTarget),
            ));

            return null;
        }

        return new ShapeUserColor(
            target: $target,
            colors: $this->readColorList($blockPath, $value, 'colors') ?? [],
            free: $this->readBool($blockPath, $value, 'free', false),
        );
    }

    /**
     * `userMove: {vertical, horizontal, maxUp?, maxDown?, maxLeft?, maxRight?, offCanvas?}`
     * — absent / null = fixed in place. Maxima are px ≥ 0 (0 = not that way,
     * null / absent = no limit); `offCanvas: false` keeps it on the artwork. A maximum on an axis that is
     * not allowed is refused rather than silently dropped: it says the agent
     * meant something the flags do not.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readUserMove(string $path, array $raw): null|ElementMoveAllowance
    {
        $value = $raw['userMove'] ?? null;

        if ($value === null) {
            return null;
        }

        $blockPath = self::join($path, 'userMove');

        if (!is_array($value) || array_is_list($value)) {
            $this->wrongType($path, 'userMove', sprintf('an object {%s} (or null)', implode(', ', self::USER_MOVE_KEYS)), $value);

            return null;
        }

        $this->checkKeys($blockPath, $value, self::USER_MOVE_KEYS, 'a userMove block');

        $vertical = $this->readBool($blockPath, $value, 'vertical', false);
        $horizontal = $this->readBool($blockPath, $value, 'horizontal', false);
        $offCanvas = $this->readBool($blockPath, $value, 'offCanvas', true);
        $maxima = [];
        foreach (['maxUp' => $vertical, 'maxDown' => $vertical, 'maxLeft' => $horizontal, 'maxRight' => $horizontal] as $key => $axisAllowed) {
            $maxima[$key] = $this->readNonNegativeNumber($blockPath, $value, $key);
            if ($maxima[$key] !== null && !$axisAllowed) {
                $this->invalidValue($blockPath, $key, sprintf(
                    'needs %s: true — a limit on an axis the user may not move along means nothing',
                    in_array($key, ['maxUp', 'maxDown'], true) ? 'vertical' : 'horizontal',
                ));
            }
        }

        if (!$vertical && !$horizontal) {
            $this->violation($blockPath, DslErrorCode::InvalidValue, sprintf(
                '%s must allow at least one axis (vertical: true and/or horizontal: true). Drop the block to keep the element in place.',
                $blockPath,
            ));

            return null;
        }

        return ElementMoveAllowance::fromArray([
            'vertical' => $vertical,
            'horizontal' => $horizontal,
            ...$maxima,
            'offCanvas' => $offCanvas,
        ]);
    }

    /**
     * `repeat: {max, min?, default?, slots?}` — "Opakovatelný řádek": the end user may
     * show between `min` and `max` copies of this (nested) container,
     * `default` on a fresh fill. Whole numbers with
     * `1 ≤ min ≤ default ≤ max ≤ 30`; `min` defaults to 1, `default` to
     * `min` (≡ {@see ContainerRepeat::fromArray()}). Absent / null = not
     * repeatable. The STRUCTURAL rules (nested only, one per parent, not
     * inside another repeatable tree) need the whole document and are lint
     * errors.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readRepeat(string $path, array $raw): null|ContainerRepeat
    {
        $value = $raw['repeat'] ?? null;

        if ($value === null) {
            return null;
        }

        $blockPath = self::join($path, 'repeat');

        if (!is_array($value) || array_is_list($value)) {
            $this->wrongType($path, 'repeat', sprintf('an object {%s} (or null)', implode(', ', self::REPEAT_KEYS)), $value);

            return null;
        }

        $this->checkKeys($blockPath, $value, self::REPEAT_KEYS, 'a repeat block');

        $max = $this->readInt($blockPath, $value, 'max');
        $min = $this->readInt($blockPath, $value, 'min') ?? 1;
        $default = $this->readInt($blockPath, $value, 'default') ?? $min;

        if ($max === null) {
            if (!array_key_exists('max', $value)) {
                $this->violation(self::join($blockPath, 'max'), DslErrorCode::InvalidValue, sprintf(
                    '%s.max is required: the most rows the user may show (at most %d). Pick what fits the parent container — describe_variant reports it as "fitsRows".',
                    $blockPath,
                    ContainerRepeat::MAX_ROWS,
                ));
            }

            return null;
        }

        $repeat = ContainerRepeat::fromArray(['max' => $max, 'min' => $min, 'default' => $default, 'slots' => $this->readRepeatSlots($blockPath, $value)]);

        if ($repeat === null) {
            $this->violation($blockPath, DslErrorCode::InvalidValue, sprintf(
                '%s needs whole numbers with 1 ≤ min ≤ default ≤ max ≤ %d; got min %d, default %d, max %d.',
                $blockPath,
                ContainerRepeat::MAX_ROWS,
                $min,
                $default,
                $max,
            ));
        }

        return $repeat;
    }

    /**
     * `follows: {container, gap?}` — "Navázat pod": this top-level container
     * starts `gap` px below the actual content bottom of the container
     * `container` (a slug). `gap` is a number ≥ 0 or null / absent (= the
     * target's uniform `gap`, else 20 — resolved by the compiler). Absent /
     * null = not attached. Only the SHAPE is checked here; whether the target
     * is a container, both ends are top-level and no chain loops back are
     * lint errors (they need the whole document).
     *
     * @param array<array-key, mixed> $raw
     */
    private function readFollows(string $path, array $raw): null|ContainerFollowSpec
    {
        $value = $raw['follows'] ?? null;

        if ($value === null) {
            return null;
        }

        $blockPath = self::join($path, 'follows');

        if (!is_array($value) || array_is_list($value)) {
            $this->wrongType($path, 'follows', sprintf('an object {%s} (or null)', implode(', ', self::FOLLOWS_KEYS)), $value);

            return null;
        }

        $this->checkKeys($blockPath, $value, self::FOLLOWS_KEYS, 'a follows block');

        $container = $value['container'] ?? null;

        if (!is_string($container) || trim($container) === '') {
            if (!array_key_exists('container', $value) || $container === null) {
                $this->violation(self::join($blockPath, 'container'), DslErrorCode::MissingKey, sprintf(
                    '%s.container is required: the id of the top-level container this one is attached below.',
                    $blockPath,
                ));
            } else {
                $this->wrongType($blockPath, 'container', 'a container id string', $container);
            }

            return null;
        }

        $gap = $this->readNonNegativeNumber($blockPath, $value, 'gap');

        return new ContainerFollowSpec($container, $gap);
    }

    /**
     * `repeat.slots` — the legacy ids a MERGED row keeps (the editor's
     * "Sloučit do opakovaného řádku", {@see ContainerRepeat::$slots}): a list,
     * one object per row 2, 3, …, mapping an id of the row's tree to the id
     * that row had before the merge. Written by the editor, round-tripped by
     * describe/get_design → set_design; an agent never needs to author it —
     * but dropping it would orphan the old export versions of rows 2+.
     *
     * @param array<array-key, mixed> $repeat
     * @return list<array<string, string>>
     */
    private function readRepeatSlots(string $path, array $repeat): array
    {
        $value = $repeat['slots'] ?? null;

        if ($value === null) {
            return [];
        }

        if (!is_array($value) || !array_is_list($value)) {
            $this->wrongType($path, 'slots', 'a list of {"<templateId>": "<legacyId>"} objects (or null)', $value);

            return [];
        }

        $slots = [];
        foreach ($value as $index => $entry) {
            if ($entry === []) {
                $slots[] = [];
                continue;
            }
            if (!is_array($entry) || array_is_list($entry)) {
                $this->wrongType(self::join($path, 'slots'), (string) $index, 'an object {"<templateId>": "<legacyId>"}', $entry);
                $slots[] = [];
                continue;
            }
            $map = [];
            foreach ($entry as $templateId => $legacyId) {
                if (!is_string($legacyId) || $legacyId === '') {
                    $this->wrongType(self::join(self::join($path, 'slots'), (string) $index), (string) $templateId, 'a non-empty id string', $legacyId);
                    continue;
                }
                $map[(string) $templateId] = $legacyId;
            }
            $slots[] = $map;
        }

        return $slots;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readShapeKind(string $path, array $raw): null|CanvasShapeKind
    {
        $value = $raw['shape'] ?? null;

        if (!is_string($value)) {
            $this->wrongType($path, 'shape', sprintf('one of: %s', implode(', ', CanvasShapeKind::values())), $value);

            return null;
        }

        $kind = CanvasShapeKind::tryFrom($value);

        if ($kind === null) {
            $this->violation(self::join($path, 'shape'), DslErrorCode::InvalidValue, sprintf(
                '%s.shape must be one of: %s. Got %s.',
                $path,
                implode(', ', CanvasShapeKind::values()),
                self::describe($value),
            ));
        }

        return $kind;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readShapeStroke(string $path, array $raw): CanvasShapeStroke
    {
        $value = $raw['strokeStyle'] ?? null;

        if ($value === null) {
            return CanvasShapeStroke::Solid;
        }

        if (!is_string($value)) {
            $this->wrongType($path, 'strokeStyle', sprintf('one of: %s', implode(', ', CanvasShapeStroke::values())), $value);

            return CanvasShapeStroke::Solid;
        }

        $style = CanvasShapeStroke::tryFrom($value);

        if ($style === null) {
            $this->violation(self::join($path, 'strokeStyle'), DslErrorCode::InvalidValue, sprintf(
                '%s.strokeStyle must be one of: %s. Got %s.',
                $path,
                implode(', ', CanvasShapeStroke::values()),
                self::describe($value),
            ));

            return CanvasShapeStroke::Solid;
        }

        return $style;
    }

    /**
     * `letterSpacing` is Fabric's `charSpacing`: thousandths of an em, added
     * after every character. 0 (the default) is the face's own spacing.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readLetterSpacing(string $path, array $raw): float
    {
        $value = $this->readNumber($path, $raw, 'letterSpacing');

        if ($value === null) {
            return 0.0;
        }

        if ($value < TextElement::MIN_LETTER_SPACING || $value > TextElement::MAX_LETTER_SPACING) {
            $this->invalidValue($path, 'letterSpacing', sprintf(
                'is in thousandths of an em (50 = 0.05 em between letters) and must lie between %d and %d, got %s',
                TextElement::MIN_LETTER_SPACING,
                TextElement::MAX_LETTER_SPACING,
                self::number($value),
            ));

            return 0.0;
        }

        return $value;
    }

    /**
     * `blend` — "Styl vrstvy" › Režim prolnutí: a CSS `mix-blend-mode` name
     * (`normal`, `multiply`, `screen`, `soft-light`, …), the 16 a canvas
     * draws ({@see CanvasBlendMode}).
     *
     * @param array<array-key, mixed> $raw
     */
    private function readBlend(string $path, array $raw): CanvasBlendMode
    {
        $value = $raw['blend'] ?? null;

        if ($value === null) {
            return CanvasBlendMode::Normal;
        }

        $mode = is_string($value) ? CanvasBlendMode::fromDslName($value) : null;

        if ($mode === null) {
            $this->violation(self::join($path, 'blend'), DslErrorCode::InvalidValue, sprintf(
                '%s.blend must be one of: %s. Got %s.',
                $path,
                implode(', ', CanvasBlendMode::dslNames()),
                self::describe($value),
            ));

            return CanvasBlendMode::Normal;
        }

        return $mode;
    }

    /**
     * `adjust` — Úpravy obrázku in Photoshop-like units: brightness, contrast,
     * saturation −100…100, hue −180…180 (°), blur 0…100, grayscale bool.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readAdjust(string $path, array $raw): null|ImageAdjustments
    {
        $value = $raw['adjust'] ?? null;

        if ($value === null) {
            return null;
        }

        $blockPath = self::join($path, 'adjust');

        if (!is_array($value) || array_is_list($value)) {
            $this->wrongType($path, 'adjust', sprintf('an object {%s} (or null)', implode(', ', self::ADJUST_KEYS)), $value);

            return null;
        }

        $this->checkKeys($blockPath, $value, self::ADJUST_KEYS, 'an adjust block');

        $values = ['brightness' => 0, 'contrast' => 0, 'saturation' => 0, 'hue' => 0, 'blur' => 0];
        foreach (ImageAdjustments::SPECS as $key => [, , $min, $max]) {
            $number = $this->readInt($blockPath, $value, $key) ?? 0;
            if ($number < $min || $number > $max) {
                $this->invalidValue($blockPath, $key, sprintf('must be a whole number %d…%d', $min, $max));
                $number = max($min, min($max, $number));
            }
            $values[$key] = $number;
        }

        return new ImageAdjustments(
            brightness: $values['brightness'],
            contrast: $values['contrast'],
            saturation: $values['saturation'],
            hue: $values['hue'],
            grayscale: $this->readBool($blockPath, $value, 'grayscale', false),
            blur: $values['blur'],
        );
    }

    /**
     * An image's `cornerRadius` (px) and `border: {color, width}` (px, an
     * INSIDE border) — both along the visible frame, so a fillable slot keeps
     * them for whatever picture the user puts in.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readImageFrame(string $path, array $raw): ImageFrameStyle
    {
        $radius = $this->readNonNegativeNumber($path, $raw, 'cornerRadius') ?? 0.0;
        if ($radius > ImageFrameStyle::MAX_PX) {
            $this->invalidValue($path, 'cornerRadius', sprintf('is at most %d canvas px', (int) ImageFrameStyle::MAX_PX));
            $radius = ImageFrameStyle::MAX_PX;
        }

        $border = $raw['border'] ?? null;
        $color = null;
        $width = 0.0;

        if ($border !== null) {
            $blockPath = self::join($path, 'border');

            if (!is_array($border) || array_is_list($border)) {
                $this->wrongType($path, 'border', sprintf('an object {%s} (or null)', implode(', ', self::IMAGE_BORDER_KEYS)), $border);
            } else {
                $this->checkKeys($blockPath, $border, self::IMAGE_BORDER_KEYS, 'a border block');
                $color = $this->readHexColor($blockPath, $border, 'color') ?? '#ffffff';
                $width = $this->readNonNegativeNumber($blockPath, $border, 'width') ?? 0.0;

                if ($width <= 0.0) {
                    $this->invalidValue($blockPath, 'width', 'must be a positive number of canvas px — leave the border out for none');
                }
                $width = min($width, ImageFrameStyle::MAX_PX);
            }
        }

        return new ImageFrameStyle($radius, $width > 0.0 ? $color : null, $width > 0.0 ? $width : 0.0);
    }

    /**
     * `shadow` — "Styl vrstvy" › Vržený stín / Vnější záře, Photoshop's
     * controls: `{kind: dropShadow|outerGlow, color, opacity (0…1), angle
     * (light angle °, drop shadow only), distance (px, drop shadow only),
     * size (blur px)}`. Only `kind` is required; null / absent = none.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readShadow(string $path, array $raw): null|CanvasShadow
    {
        $value = $raw['shadow'] ?? null;

        if ($value === null) {
            return null;
        }

        $blockPath = self::join($path, 'shadow');

        if (!is_array($value) || array_is_list($value)) {
            $this->wrongType($path, 'shadow', sprintf('an object {%s} (or null)', implode(', ', self::SHADOW_KEYS)), $value);

            return null;
        }

        $this->checkKeys($blockPath, $value, self::SHADOW_KEYS, 'a shadow block');

        $kindValue = $value['kind'] ?? null;
        $kind = is_string($kindValue) ? CanvasShadowKind::tryFrom($kindValue) : null;

        if ($kind === null) {
            $this->violation(self::join($blockPath, 'kind'), DslErrorCode::InvalidValue, sprintf(
                '%s.kind must be one of: %s. Got %s.',
                $blockPath,
                implode(', ', CanvasShadowKind::values()),
                self::describe($kindValue),
            ));

            return null;
        }

        $isGlow = $kind === CanvasShadowKind::OuterGlow;

        if ($isGlow) {
            foreach (['angle', 'distance'] as $key) {
                if (array_key_exists($key, $value)) {
                    $this->invalidValue($blockPath, $key, 'only applies to a dropShadow — an outerGlow sits evenly around the element');
                }
            }
        }

        $color = $this->readHexColor($blockPath, $value, 'color') ?? ($isGlow ? '#ffffff' : '#000000');
        $opacity = $this->readUnitFraction($blockPath, $value, 'opacity', 'opacity of the shadow (0.5 = 50 %)') ?? ($isGlow ? 0.75 : 0.5);
        $angle = $this->readNumber($blockPath, $value, 'angle') ?? 120.0;
        $distance = $this->readNonNegativeNumber($blockPath, $value, 'distance') ?? 10.0;
        $size = $this->readNonNegativeNumber($blockPath, $value, 'size') ?? 20.0;

        if ($angle < -180.0 || $angle > 180.0) {
            $this->invalidValue($blockPath, 'angle', 'is the light angle in degrees, -180…180 (120 = the shadow falls bottom-right)');
            $angle = 120.0;
        }

        foreach (['distance' => $distance, 'size' => $size] as $key => $px) {
            if ($px > CanvasShadow::MAX_PX) {
                $this->invalidValue($blockPath, $key, sprintf('is at most %d canvas px', (int) CanvasShadow::MAX_PX));
            }
        }

        return new CanvasShadow(
            kind: $kind,
            color: $color,
            opacity: $opacity,
            angle: $angle,
            distance: $isGlow ? 0.0 : min($distance, CanvasShadow::MAX_PX),
            size: min($size, CanvasShadow::MAX_PX),
        );
    }

    /**
     * `opacity` is a fraction, not a percentage — the same 0…1 Fabric stores,
     * so nothing has to convert on either side of the round-trip.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readOpacity(string $path, array $raw): float
    {
        $value = $this->readNonNegativeNumber($path, $raw, 'opacity');

        if ($value === null) {
            return 1.0;
        }

        if ($value > 1.0) {
            $this->violation(self::join($path, 'opacity'), DslErrorCode::InvalidValue, sprintf(
                '%s.opacity is a fraction between 0 and 1 (0.6 = 60 %% opaque), not a percentage. Got %s.',
                $path,
                self::number($value),
            ));

            return 1.0;
        }

        return $value;
    }

    /**
     * A shape's fill: either a hex colour string or a gradient object — two
     * opaque colours as `{from, to}`, or 2…8 `stops` each with its own opacity.
     *
     * Deliberately NOT checked against the project's brand palette. The
     * editor's own swatches are suggestions and its picker takes any colour, so
     * a grammar that refused one would be stricter than the UI it describes —
     * off-brand fills are a lint (`ColorNotInPalette`), not a parse error.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readShapeFill(string $path, array $raw): null|string|CanvasShapeGradient
    {
        $value = $raw['fill'] ?? null;

        if ($value === null) {
            return null;
        }

        if (is_string($value)) {
            return $this->readHexColor($path, $raw, 'fill');
        }

        if (!self::isObject($value)) {
            $this->wrongType($path, 'fill', 'a hex colour string like "#c8102e", or a gradient object {type, angle, from, to} / {type, angle, stops}', $value);

            return null;
        }

        $fillPath = self::join($path, 'fill');
        $this->checkKeys($fillPath, $value, self::SHAPE_FILL_KEYS, 'a gradient fill');

        $type = $value['type'] ?? null;

        if (!is_string($type) || !in_array($type, [CanvasShapeGradient::TYPE_LINEAR, CanvasShapeGradient::TYPE_RADIAL], true)) {
            $this->violation(self::join($fillPath, 'type'), DslErrorCode::InvalidValue, sprintf(
                '%s.type must be "%s" or "%s". Got %s.',
                $fillPath,
                CanvasShapeGradient::TYPE_LINEAR,
                CanvasShapeGradient::TYPE_RADIAL,
                self::describe($type),
            ));

            return null;
        }

        // A radial gradient is centre-out, so an authored angle would be a
        // silent no-op. Pinning it keeps `toArray()` canonical.
        $angle = $type === CanvasShapeGradient::TYPE_RADIAL
            ? 90.0
            : $this->readGradientAngle($fillPath, $value);

        if (array_key_exists('stops', $value)) {
            if (array_key_exists('from', $value) || array_key_exists('to', $value)) {
                $this->violation($fillPath, DslErrorCode::InvalidValue, sprintf(
                    '%s takes either `from` + `to` (two opaque colours) or `stops` (any number of colours with opacity), not both.',
                    $fillPath,
                ));

                return null;
            }

            $stops = $this->readGradientStops($fillPath, $value);

            return $stops === null ? null : new CanvasShapeGradient($type, $angle, $stops);
        }

        $from = $this->requirePresent($fillPath, $value, 'from', 'The gradient\'s first colour, as a hex string (or use `stops`).')
            ? $this->readHexColor($fillPath, $value, 'from')
            : null;

        $to = $this->requirePresent($fillPath, $value, 'to', 'The gradient\'s second colour, as a hex string (or use `stops`).')
            ? $this->readHexColor($fillPath, $value, 'to')
            : null;

        if ($from === null || $to === null) {
            return null;
        }

        return CanvasShapeGradient::twoStop($type, $angle, $from, $to);
    }

    /**
     * `stops`: 2…MAX_STOPS objects `{at, color, opacity}` — `at` and `opacity`
     * are fractions 0…1 like the shape's own `opacity`; `opacity` defaults to 1.
     *
     * @param array<array-key, mixed> $raw
     * @return null|list<CanvasShapeGradientStop>
     */
    private function readGradientStops(string $path, array $raw): null|array
    {
        $value = $raw['stops'] ?? null;
        $stopsPath = self::join($path, 'stops');

        if (!is_array($value) || !array_is_list($value)) {
            $this->wrongType($path, 'stops', 'an array of stop objects {at, color, opacity}', $value);

            return null;
        }

        if (count($value) < 2 || count($value) > CanvasShapeGradient::MAX_STOPS) {
            $this->violation($stopsPath, DslErrorCode::InvalidValue, sprintf(
                '%s needs 2 to %d stops, got %d.',
                $stopsPath,
                CanvasShapeGradient::MAX_STOPS,
                count($value),
            ));

            return null;
        }

        $stops = [];
        $valid = true;

        foreach ($value as $position => $entry) {
            $stopPath = sprintf('%s[%d]', $stopsPath, $position);

            if (!self::isObject($entry)) {
                $this->violation($stopPath, DslErrorCode::InvalidType, sprintf(
                    '%s must be a stop object {at, color, opacity}, got %s.',
                    $stopPath,
                    self::describe($entry),
                ));
                $valid = false;

                continue;
            }

            $this->checkKeys($stopPath, $entry, self::SHAPE_FILL_STOP_KEYS, 'a gradient stop');

            $at = $this->requirePresent($stopPath, $entry, 'at', 'The stop\'s position, a fraction 0…1 (0 = start, 1 = end).')
                ? $this->readUnitFraction($stopPath, $entry, 'at', 'position along the gradient (0 = start, 0.5 = middle, 1 = end)')
                : null;
            $color = $this->requirePresent($stopPath, $entry, 'color', 'The stop\'s colour, as a hex string.')
                ? $this->readHexColor($stopPath, $entry, 'color')
                : null;
            $opacity = array_key_exists('opacity', $entry)
                ? $this->readUnitFraction($stopPath, $entry, 'opacity', 'opacity (0 = transparent, 0.6 = 60 % opaque, 1 = opaque)')
                : 1.0;

            if ($at === null || $color === null || $opacity === null) {
                $valid = false;

                continue;
            }

            $stops[] = CanvasShapeGradientStop::create($at, $color, $opacity);
        }

        return $valid ? $stops : null;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readUnitFraction(string $path, array $raw, string $key, string $meaning): null|float
    {
        $value = $this->readNumber($path, $raw, $key);

        if ($value === null) {
            return null;
        }

        if ($value < 0.0 || $value > 1.0) {
            $this->violation(self::join($path, $key), DslErrorCode::InvalidValue, sprintf(
                '%s.%s is a fraction between 0 and 1 — the %s — not a percentage. Got %s.',
                $path,
                $key,
                $meaning,
                self::number($value),
            ));

            return null;
        }

        return $value;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readGradientAngle(string $path, array $raw): float
    {
        $angle = $this->readNumber($path, $raw, 'angle');

        if ($angle === null) {
            // Top→bottom: the direction a reader's eye already travels, and the
            // one the editor's own picker starts on.
            return 90.0;
        }

        if ($angle < 0.0 || $angle >= 360.0) {
            $this->violation(self::join($path, 'angle'), DslErrorCode::InvalidValue, sprintf(
                '%s.angle is in degrees, 0 (left to right) up to but not including 360, clockwise. Got %s.',
                $path,
                self::number($angle),
            ));

            return 90.0;
        }

        return $angle;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function parseBackgroundElement(string $path, array $raw, null|string $id): null|BackgroundElement
    {
        $assetId = $this->readAssetId($path, $raw, 'asset');
        $fill = $this->readShapeFill($path, $raw);
        $fillable = $this->readBool($path, $raw, 'fillable', false);
        $opacity = $this->readOpacity($path, $raw);
        $blend = $this->readBlend($path, $raw);
        $adjust = $this->readAdjust($path, $raw);

        if ($adjust !== null && !$adjust->isNeutral() && $fill !== null) {
            $this->invalidValue($path, 'adjust', 'only applies to a picture background (asset), not to a colour fill');
            $adjust = null;
        }

        if ($assetId !== null && $fill !== null) {
            $this->violation(self::join($path, 'fill'), DslErrorCode::InvalidStructure, sprintf(
                '%s: a background is a picture OR a colour - give it "asset" (a gallery image id) or "fill" (a colour or gradient), not both. For a colour under a transparent picture, flatten the picture onto that colour first.',
                $path,
            ));
        }

        if ($id === null) {
            return null;
        }

        return new BackgroundElement($id, $assetId, $fillable, $fill, $opacity, $blend, $adjust ?? new ImageAdjustments());
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function parseContainerElement(string $path, array $raw, null|string $id): null|ContainerElement
    {
        $members = $this->readIdList($path, $raw, 'members');
        $children = $this->readIdList($path, $raw, 'children');
        $maxHeight = $this->readPositiveNumber($path, $raw, 'maxHeight');
        $gap = $this->readNonNegativeNumber($path, $raw, 'gap');
        $spaceAfter = $this->readNonNegativeNumber($path, $raw, 'spaceAfter');
        $minHeight = $this->readNonNegativeNumber($path, $raw, 'minHeight');
        $hidable = $this->readBool($path, $raw, 'hidable', false);
        $name = $this->readString($path, $raw, 'name');
        $name = $name === null || trim($name) === '' ? null : trim($name);
        $userMove = $this->readUserMove($path, $raw);
        $repeat = $this->readRepeat($path, $raw);
        $follows = $this->readFollows($path, $raw);

        if ($id === null) {
            return null;
        }

        return new ContainerElement($id, $members, $children, $maxHeight, $gap, $spaceAfter, $hidable, $name, $userMove, $repeat, $follows, $minHeight);
    }

    // -----------------------------------------------------------------
    // placement
    // -----------------------------------------------------------------

    /**
     * @param array<array-key, mixed> $raw
     */
    private function parsePlacement(string $path, array $raw, bool $allowHeight): null|Placement
    {
        $rawAt = $raw['at'] ?? null;
        $at = $rawAt === null ? null : $this->parseSemanticPlacement($path . '.at', $rawAt);

        $x = $this->readNumber($path, $raw, 'x');
        $y = $this->readNumber($path, $raw, 'y');
        $width = $this->readPositiveNumber($path, $raw, 'width');
        $height = $allowHeight ? $this->readPositiveNumber($path, $raw, 'height') : null;

        if ($rawAt === null) {
            $missing = [];

            foreach (['x', 'y', 'width'] as $key) {
                if (($raw[$key] ?? null) === null) {
                    $missing[] = $key;
                }
            }

            if ($missing !== []) {
                $this->violation($path, DslErrorCode::MissingKey, sprintf(
                    '%s has no resolvable placement: give it "at" (semantic placement, preferred - it adapts to every canvas size), or all of "x", "y" and "width" in canvas pixels. Missing: %s.',
                    $path,
                    implode(', ', $missing),
                ));

                return null;
            }
        }

        return new Placement($at, $x, $y, $width, $height);
    }

    private function parseSemanticPlacement(string $path, mixed $raw): null|SemanticPlacement
    {
        if (!$this->isObject($raw)) {
            $this->violation($path, DslErrorCode::InvalidType, sprintf(
                '%s must be an object, e.g. {"area": "top", "col": [1, 12]}. Got %s.',
                $path,
                self::describe($raw),
            ));

            return null;
        }

        $this->checkKeys($path, $raw, self::AT_KEYS, 'a semantic placement');

        $area = null;
        $rawArea = $raw['area'] ?? null;

        if ($rawArea === null) {
            $this->violation(self::join($path, 'area'), DslErrorCode::MissingKey, sprintf(
                '%s.area is required. Allowed areas: %s.',
                $path,
                implode(', ', PlacementArea::values()),
            ));
        } else {
            $area = is_string($rawArea) ? PlacementArea::tryFrom($rawArea) : null;

            if ($area === null) {
                $this->violation(self::join($path, 'area'), DslErrorCode::InvalidValue, sprintf(
                    '%s.area must be one of: %s. Got %s.',
                    $path,
                    implode(', ', PlacementArea::values()),
                    self::describe($rawArea),
                ));
            }
        }

        $columns = $this->readColumnSpan($path, $raw);
        $marginX = $this->readNonNegativeNumber($path, $raw, 'marginX') ?? 0.0;
        $marginY = $this->readNonNegativeNumber($path, $raw, 'marginY') ?? 0.0;
        $offsetX = $this->readNumber($path, $raw, 'offsetX') ?? 0.0;
        $offsetY = $this->readNumber($path, $raw, 'offsetY') ?? 0.0;

        if ($area === null || $columns === null) {
            return null;
        }

        return new SemanticPlacement($area, $columns[0], $columns[1], $marginX, $marginY, $offsetX, $offsetY);
    }

    /**
     * @param array<array-key, mixed> $raw
     * @return null|array{int, int}
     */
    private function readColumnSpan(string $path, array $raw): null|array
    {
        $rawCol = $raw['col'] ?? null;

        if ($rawCol === null) {
            return [1, SemanticPlacement::GRID_COLUMNS];
        }

        $shape = sprintf(
            '%s.col must be an array of two column numbers on the %d-column grid, e.g. [1, %d]',
            $path,
            SemanticPlacement::GRID_COLUMNS,
            SemanticPlacement::GRID_COLUMNS,
        );

        if (!is_array($rawCol) || !array_is_list($rawCol) || count($rawCol) !== 2) {
            $this->violation(self::join($path, 'col'), DslErrorCode::InvalidValue, sprintf(
                '%s. Got %s.',
                $shape,
                self::describe($rawCol),
            ));

            return null;
        }

        $start = $this->readColumn($path, 0, $rawCol[0]);
        $end = $this->readColumn($path, 1, $rawCol[1]);

        if ($start === null || $end === null) {
            return null;
        }

        if ($start > $end) {
            $this->violation(self::join($path, 'col'), DslErrorCode::InvalidValue, sprintf(
                '%s.col starts at column %d and ends at column %d - the start column must not be greater than the end column.',
                $path,
                $start,
                $end,
            ));

            return null;
        }

        return [$start, $end];
    }

    private function readColumn(string $path, int $position, mixed $value): null|int
    {
        $columnPath = sprintf('%s.col[%d]', $path, $position);

        if (is_float($value) && is_finite($value) && floor($value) === $value) {
            $value = (int) $value;
        }

        if (!is_int($value)) {
            $this->violation($columnPath, DslErrorCode::InvalidType, sprintf(
                '%s must be a whole column number between 1 and %d, got %s.',
                $columnPath,
                SemanticPlacement::GRID_COLUMNS,
                self::describe($value),
            ));

            return null;
        }

        if ($value < 1 || $value > SemanticPlacement::GRID_COLUMNS) {
            $this->violation($columnPath, DslErrorCode::InvalidValue, sprintf(
                '%s must be between 1 and %d, got %d.',
                $columnPath,
                SemanticPlacement::GRID_COLUMNS,
                $value,
            ));

            return null;
        }

        return $value;
    }

    // -----------------------------------------------------------------
    // input blocks
    // -----------------------------------------------------------------

    private function parseTextInput(string $path, mixed $raw): TextInputSpec
    {
        if ($raw === null) {
            return new TextInputSpec();
        }

        $inputPath = $path . '.input';

        if (!$this->isObject($raw)) {
            $this->violation($inputPath, DslErrorCode::InvalidType, sprintf(
                '%s must be an object, got %s.',
                $inputPath,
                self::describe($raw),
            ));

            return new TextInputSpec();
        }

        $this->checkKeys($inputPath, $raw, self::TEXT_INPUT_KEYS, 'a text input block');

        $maxLength = $this->readInt($inputPath, $raw, 'maxLength');

        if ($maxLength !== null && $maxLength < 1) {
            $this->invalidValue($inputPath, 'maxLength', sprintf('must be at least 1 character, got %d', $maxLength));
            $maxLength = null;
        }

        return new TextInputSpec(
            $this->readString($inputPath, $raw, 'name'),
            $maxLength,
            $this->readBool($inputPath, $raw, 'uppercase', false),
            $this->readBool($inputPath, $raw, 'hidable', false),
            $this->readBool($inputPath, $raw, 'locked', false),
            $this->readBool($inputPath, $raw, 'richText', false),
            $this->readString($inputPath, $raw, 'sampleValue'),
            $this->readFontList($inputPath, $raw, 'allowedFonts'),
            $this->readBool($inputPath, $raw, 'fontChoice', false),
            $this->readColorList($inputPath, $raw, 'allowedColors'),
        );
    }

    /**
     * The colour allowlist: absent / null = any colour, a list of hex colours
     * (normalized to lowercase `#rrggbb`; an empty list = colour locked).
     *
     * @param array<array-key, mixed> $raw
     * @return null|list<string>
     */
    private function readColorList(string $path, array $raw, string $key): null|array
    {
        $value = $raw[$key] ?? null;

        if ($value === null) {
            return null;
        }

        if (!is_array($value) || ($value !== [] && !array_is_list($value))) {
            $this->violation(self::join($path, $key), DslErrorCode::InvalidType, sprintf(
                '%s.%s must be an array of hex colours (or null for any colour), got %s.',
                $path,
                $key,
                self::describe($value),
            ));

            return null;
        }

        $colors = [];

        foreach ($value as $position => $entry) {
            $normalized = is_string($entry) ? RichText::normalizeHexColor($entry) : null;

            if ($normalized === null) {
                $this->violation(sprintf('%s.%s[%d]', $path, $key, $position), DslErrorCode::InvalidValue, sprintf(
                    '%s.%s[%d] must be a hex colour like "#c8102e", got %s.',
                    $path,
                    $key,
                    $position,
                    self::describe($entry),
                ));

                continue;
            }

            if (!in_array($normalized, $colors, true)) {
                $colors[] = $normalized;
            }
        }

        return $colors;
    }

    /**
     * A list of exact face strings — shape only; whether each names a real
     * project face is the compiler's call (the parser is context-free).
     *
     * @param array<array-key, mixed> $raw
     * @return list<string>
     */
    private function readFontList(string $path, array $raw, string $key): array
    {
        $value = $raw[$key] ?? null;

        if ($value === null) {
            return [];
        }

        if (!is_array($value) || ($value !== [] && !array_is_list($value))) {
            $this->violation(self::join($path, $key), DslErrorCode::InvalidType, sprintf(
                '%s.%s must be an array of face strings (as get_context lists them), got %s.',
                $path,
                $key,
                self::describe($value),
            ));

            return [];
        }

        $families = [];

        foreach ($value as $position => $entry) {
            if (!is_string($entry) || trim($entry) === '') {
                $this->violation(sprintf('%s.%s[%d]', $path, $key, $position), DslErrorCode::InvalidType, sprintf(
                    '%s.%s[%d] must be a face string, got %s.',
                    $path,
                    $key,
                    $position,
                    self::describe($entry),
                ));

                continue;
            }

            if (!in_array($entry, $families, true)) {
                $families[] = $entry;
            }
        }

        return $families;
    }

    private function parseImageInput(string $path, mixed $raw): null|ImageInputSpec
    {
        if ($raw === null) {
            return null;
        }

        $inputPath = $path . '.input';

        if (!$this->isObject($raw)) {
            $this->violation($inputPath, DslErrorCode::InvalidType, sprintf(
                '%s must be an object, got %s. Omit it entirely for a decorative image.',
                $inputPath,
                self::describe($raw),
            ));

            return null;
        }

        $this->checkKeys($inputPath, $raw, self::IMAGE_INPUT_KEYS, 'an image input block');

        return new ImageInputSpec(
            $this->readString($inputPath, $raw, 'name'),
            $this->readBool($inputPath, $raw, 'placeholder', true),
            $this->readBool($inputPath, $raw, 'allowMove', true),
            $this->readBool($inputPath, $raw, 'allowResize', true),
            $this->readBool($inputPath, $raw, 'allowRotate', false),
            $this->readBool($inputPath, $raw, 'hidable', false),
            $this->readDirectoryIds($inputPath, $raw),
        );
    }

    /**
     * @param array<array-key, mixed> $raw
     * @return list<string>
     */
    private function readDirectoryIds(string $path, array $raw): array
    {
        $rawList = $raw['allowedDirectories'] ?? null;

        if ($rawList === null) {
            return [];
        }

        if (!is_array($rawList) || ($rawList !== [] && !array_is_list($rawList))) {
            $this->violation(self::join($path, 'allowedDirectories'), DslErrorCode::InvalidType, sprintf(
                '%s.allowedDirectories must be an array of gallery folder ids (UUIDs from list_gallery); [] means the whole gallery is offered. Got %s.',
                $path,
                self::describe($rawList),
            ));

            return [];
        }

        $ids = [];

        foreach ($rawList as $position => $value) {
            if (!is_string($value) || !Uuid::isValid($value)) {
                $this->violation(sprintf('%s.allowedDirectories[%d]', $path, $position), DslErrorCode::InvalidValue, sprintf(
                    '%s.allowedDirectories[%d] must be a gallery folder id (a UUID as returned by list_gallery), got %s.',
                    $path,
                    $position,
                    self::describe($value),
                ));

                continue;
            }

            $ids[] = $value;
        }

        return $ids;
    }

    // -----------------------------------------------------------------
    // document-level checks
    // -----------------------------------------------------------------

    /**
     * @param array<int, DesignElement> $elements
     */
    private function checkDocument(array $elements, null|CanvasSpec $canvas): void
    {
        $this->checkSingleBackground($elements, $canvas);
        $this->checkContainers($elements);
    }

    /**
     * @param array<int, DesignElement> $elements
     */
    private function checkSingleBackground(array $elements, null|CanvasSpec $canvas): void
    {
        $firstIndex = null;

        foreach ($elements as $index => $element) {
            if (!$element instanceof BackgroundElement) {
                continue;
            }

            if ($firstIndex === null) {
                $firstIndex = $index;

                continue;
            }

            $this->violation(sprintf('elements[%d]', $index), DslErrorCode::InvalidStructure, sprintf(
                'elements[%d] is a second "background" element; a document may declare at most one (it compiles to the single background layer at the bottom of the stack). The first one is elements[%d].',
                $index,
                $firstIndex,
            ));
        }

        if ($firstIndex !== null && $canvas?->backgroundFill !== null) {
            $first = $elements[$firstIndex];

            if ($first instanceof BackgroundElement && $first->fill !== null) {
                $this->violation('canvas.background.fill', DslErrorCode::InvalidStructure, sprintf(
                    'canvas.background.fill and the "background" element at elements[%d] both define the background colour - keep the element\'s "fill" and drop canvas.background.',
                    $firstIndex,
                ));
            }
        }

        if ($firstIndex !== null && $canvas?->backgroundImageAssetId !== null) {
            $this->violation('canvas.background.image', DslErrorCode::InvalidStructure, sprintf(
                'canvas.background.image and the "background" element at elements[%d] both define the background layer - use one or the other. (canvas.background.fill is a flat colour and may be combined with a background element.)',
                $firstIndex,
            ));
        }
    }

    /**
     * @param array<int, DesignElement> $elements
     */
    private function checkContainers(array $elements): void
    {
        /** @var array<string, DesignElement> $byId */
        $byId = [];
        /** @var array<string, int> $indexById */
        $indexById = [];

        foreach ($elements as $index => $element) {
            $byId[$element->id] = $element;
            $indexById[$element->id] = $index;
        }

        /** @var array<string, ContainerElement> $containersById */
        $containersById = [];

        foreach ($elements as $element) {
            if ($element instanceof ContainerElement) {
                $containersById[$element->id] = $element;
            }
        }

        /** @var array<string, true> $linked both ends of every declared "follows" link */
        $linked = [];

        foreach ($containersById as $container) {
            if ($container->follows !== null && isset($containersById[$container->follows->containerId])) {
                $linked[$container->id] = true;
                $linked[$container->follows->containerId] = true;
            }
        }

        /** @var array<string, string> $parentOf child id => parent id */
        $parentOf = [];

        foreach ($elements as $index => $container) {
            if (!$container instanceof ContainerElement) {
                continue;
            }

            $path = sprintf('elements[%d]', $index);

            $this->checkContainerMembers($path, $container, $byId);
            $this->checkContainerChildren($path, $container, $byId, $containersById, $parentOf);

            // A repeatable row may be ONE item (a column of single scorers)
            // and a parent may hold nothing but its repeatable row — the
            // rows ARE its items (≡ CanvasContainer::fromArray()).
            // Either end of a "Navázat pod" link may be a single element too
            // (a lone text attached below the rows) — whether the link itself
            // is valid is the linter's business.
            $holdsRow = array_filter(
                $container->childIds,
                static fn (string $childId): bool => ($containersById[$childId] ?? null)?->repeat !== null,
            ) !== [];
            $minimum = $container->repeat !== null || $holdsRow || isset($linked[$container->id]) ? 1 : 2;

            if (count($container->referencedIds()) < $minimum) {
                $this->violation($path, DslErrorCode::InvalidStructure, sprintf(
                    '%s ("%s") groups %d item(s); a container needs at least 2 (members + children) — 1 for a repeatable row or an end of a "follows" link. A single-item container reflows nothing and is dropped by the canvas sanitizer, so it would silently disappear from the saved design.',
                    $path,
                    $container->id,
                    count($container->referencedIds()),
                ));
            }
        }

        $this->checkContainerCycles($containersById, $indexById);
        $this->checkRootContainerBounds($containersById, $indexById, $parentOf);
    }

    /**
     * @param array<string, DesignElement> $byId
     */
    private function checkContainerMembers(string $path, ContainerElement $container, array $byId): void
    {
        $seen = [];

        foreach ($container->memberIds as $position => $memberId) {
            $memberPath = sprintf('%s.members[%d]', $path, $position);

            if (isset($seen[$memberId])) {
                $this->violation($memberPath, DslErrorCode::InvalidStructure, sprintf(
                    '%s.members lists "%s" twice.',
                    $path,
                    $memberId,
                ));

                continue;
            }

            $seen[$memberId] = true;

            if ($memberId === $container->id) {
                $this->violation($memberPath, DslErrorCode::InvalidStructure, sprintf(
                    '%s.members contains the container\'s own id "%s".',
                    $path,
                    $memberId,
                ));

                continue;
            }

            $member = $byId[$memberId] ?? null;

            if ($member === null) {
                $this->violation($memberPath, DslErrorCode::UnknownReference, sprintf(
                    '%s.members references "%s", which no element declares.',
                    $path,
                    $memberId,
                ));

                continue;
            }

            if ($member instanceof ContainerElement) {
                $this->violation($memberPath, DslErrorCode::InvalidStructure, sprintf(
                    '%s.members references the container "%s". Nest a container by listing it in "children", not in "members".',
                    $path,
                    $memberId,
                ));

                continue;
            }

            if ($member instanceof BackgroundElement) {
                $this->violation($memberPath, DslErrorCode::InvalidStructure, sprintf(
                    '%s.members references the background layer "%s". The background is never a container member - it covers the whole canvas and does not flow.',
                    $path,
                    $memberId,
                ));

                continue;
            }
        }
    }

    /**
     * @param array<string, DesignElement> $byId
     * @param array<string, ContainerElement> $containersById
     * @param array<string, string> $parentOf
     */
    private function checkContainerChildren(
        string $path,
        ContainerElement $container,
        array $byId,
        array $containersById,
        array &$parentOf,
    ): void {
        $seen = [];

        foreach ($container->childIds as $position => $childId) {
            $childPath = sprintf('%s.children[%d]', $path, $position);

            if (isset($seen[$childId])) {
                $this->violation($childPath, DslErrorCode::InvalidStructure, sprintf(
                    '%s.children lists "%s" twice.',
                    $path,
                    $childId,
                ));

                continue;
            }

            $seen[$childId] = true;

            if ($childId === $container->id) {
                $this->violation($childPath, DslErrorCode::InvalidStructure, sprintf(
                    '%s.children contains the container\'s own id "%s" - a container cannot be nested inside itself.',
                    $path,
                    $childId,
                ));

                continue;
            }

            if (!isset($containersById[$childId])) {
                $code = isset($byId[$childId]) ? DslErrorCode::InvalidStructure : DslErrorCode::UnknownReference;
                $this->violation($childPath, $code, isset($byId[$childId])
                    ? sprintf('%s.children references "%s", which is not a container. List texts and decorative images in "members" instead.', $path, $childId)
                    : sprintf('%s.children references "%s", which no element declares.', $path, $childId));

                continue;
            }

            if (isset($parentOf[$childId])) {
                $this->violation($childPath, DslErrorCode::InvalidStructure, sprintf(
                    '%s.children references "%s", which is already nested in "%s". A container has exactly one parent.',
                    $path,
                    $childId,
                    $parentOf[$childId],
                ));

                continue;
            }

            $parentOf[$childId] = $container->id;
        }
    }

    /**
     * @param array<string, ContainerElement> $containersById
     * @param array<string, int> $indexById
     */
    private function checkContainerCycles(array $containersById, array $indexById): void
    {
        /** @var array<string, int> $state 1 = on the stack, 2 = finished */
        $state = [];
        /** @var list<string> $stack */
        $stack = [];
        /** @var array<string, true> $reported */
        $reported = [];

        foreach (array_keys($containersById) as $id) {
            if (($state[$id] ?? 0) === 0) {
                $this->visitContainer($id, $containersById, $indexById, $state, $stack, $reported);
            }
        }
    }

    /**
     * @param array<string, ContainerElement> $containersById
     * @param array<string, int> $indexById
     * @param array<string, int> $state
     * @param list<string> $stack
     * @param array<string, true> $reported
     */
    private function visitContainer(
        string $id,
        array $containersById,
        array $indexById,
        array &$state,
        array &$stack,
        array &$reported,
    ): void {
        $container = $containersById[$id] ?? null;

        if ($container === null) {
            return;
        }

        $state[$id] = 1;
        $stack[] = $id;

        foreach ($container->childIds as $childId) {
            if ($childId === $id || !isset($containersById[$childId])) {
                continue;
            }

            $childState = $state[$childId] ?? 0;

            if ($childState === 1) {
                $start = array_search($childId, $stack, true);
                $cycle = $start === false ? [$childId] : array_slice($stack, $start);
                $cycle[] = $childId;
                $signature = implode(' -> ', $cycle);

                if (!isset($reported[$signature])) {
                    $reported[$signature] = true;
                    $index = $indexById[$id] ?? 0;
                    $this->violation(sprintf('elements[%d]', $index), DslErrorCode::InvalidStructure, sprintf(
                        'elements[%d] closes a container cycle: %s. Nested containers must form a tree.',
                        $index,
                        $signature,
                    ));
                }

                continue;
            }

            if ($childState === 0) {
                $this->visitContainer($childId, $containersById, $indexById, $state, $stack, $reported);
            }
        }

        array_pop($stack);
        $state[$id] = 2;
    }

    /**
     * A ROOT container (one nobody nests) must carry `maxHeight`: it is the
     * bound that gates overflow and the only one the strict export reports on.
     * A nested container may omit it - its height is not a bound (plan §4.4).
     *
     * @param array<string, ContainerElement> $containersById
     * @param array<string, int> $indexById
     * @param array<string, string> $parentOf
     */
    private function checkRootContainerBounds(array $containersById, array $indexById, array $parentOf): void
    {
        foreach ($containersById as $id => $container) {
            if (isset($parentOf[$id]) || $container->maxHeight !== null) {
                continue;
            }

            $index = $indexById[$id] ?? 0;
            $this->violation(sprintf('elements[%d].maxHeight', $index), DslErrorCode::MissingKey, sprintf(
                'elements[%d].maxHeight is required for the top-level container "%s" - it is the flow bound that gates overflow. Only a container nested in another one may omit it.',
                $index,
                $id,
            ));
        }
    }

    // -----------------------------------------------------------------
    // scalar readers
    // -----------------------------------------------------------------

    /**
     * @param array<array-key, mixed> $raw
     */
    private function parseId(string $path, int $index, array $raw): null|string
    {
        if (!$this->requirePresent($path, $raw, 'id', 'A short, stable slug that identifies this element across set_design calls.')) {
            return null;
        }

        $value = $raw['id'] ?? null;

        if (!is_string($value)) {
            $this->wrongType($path, 'id', 'a string', $value);

            return null;
        }

        if (preg_match(self::SLUG_PATTERN, $value) !== 1 || strlen($value) > self::MAX_SLUG_LENGTH) {
            $this->invalidValue($path, 'id', sprintf(
                'must be a slug of at most %d characters: lowercase letters, digits, "-" and "_", starting with a letter or digit (e.g. "headline"). Got %s',
                self::MAX_SLUG_LENGTH,
                self::describe($value),
            ));

            return null;
        }

        if (isset($this->seenIds[$value])) {
            $this->violation(self::join($path, 'id'), DslErrorCode::DuplicateId, sprintf(
                '%s.id "%s" is already used by elements[%d]. Element ids must be unique - they are what carries input identity across set_design calls.',
                $path,
                $value,
                $this->seenIds[$value],
            ));

            return null;
        }

        $this->seenIds[$value] = $index;

        return $value;
    }

    /**
     * @param array<array-key, mixed> $raw
     * @return list<string>
     */
    private function readIdList(string $path, array $raw, string $key): array
    {
        $value = $raw[$key] ?? null;

        if ($value === null) {
            return [];
        }

        if (!is_array($value) || ($value !== [] && !array_is_list($value))) {
            $this->violation(self::join($path, $key), DslErrorCode::InvalidType, sprintf(
                '%s.%s must be an array of element ids, got %s.',
                $path,
                $key,
                self::describe($value),
            ));

            return [];
        }

        $ids = [];

        foreach ($value as $position => $entry) {
            if (!is_string($entry) || $entry === '') {
                $this->violation(sprintf('%s.%s[%d]', $path, $key, $position), DslErrorCode::InvalidType, sprintf(
                    '%s.%s[%d] must be an element id, got %s.',
                    $path,
                    $key,
                    $position,
                    self::describe($entry),
                ));

                continue;
            }

            $ids[] = $entry;
        }

        return $ids;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readString(string $path, array $raw, string $key): null|string
    {
        $value = $raw[$key] ?? null;

        if ($value === null) {
            return null;
        }

        if (!is_string($value)) {
            $this->wrongType($path, $key, 'a string', $value);

            return null;
        }

        return $value;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readNonEmptyString(string $path, array $raw, string $key): null|string
    {
        $value = $this->readString($path, $raw, $key);

        if ($value === null) {
            return null;
        }

        if (trim($value) === '') {
            $this->invalidValue($path, $key, 'must not be empty');

            return null;
        }

        return $value;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readBool(string $path, array $raw, string $key, bool $default): bool
    {
        $value = $raw[$key] ?? null;

        if ($value === null) {
            return $default;
        }

        if (!is_bool($value)) {
            $this->wrongType($path, $key, 'a boolean (true or false)', $value);

            return $default;
        }

        return $value;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readNumber(string $path, array $raw, string $key): null|float
    {
        $value = $raw[$key] ?? null;

        if ($value === null) {
            return null;
        }

        if (is_int($value)) {
            return (float) $value;
        }

        if (is_float($value) && is_finite($value)) {
            return $value;
        }

        $this->wrongType($path, $key, 'a number', $value);

        return null;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readPositiveNumber(string $path, array $raw, string $key): null|float
    {
        $value = $this->readNumber($path, $raw, $key);

        if ($value === null) {
            return null;
        }

        if ($value <= 0.0) {
            $this->invalidValue($path, $key, sprintf('must be greater than 0, got %s', self::number($value)));

            return null;
        }

        return $value;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readNonNegativeNumber(string $path, array $raw, string $key): null|float
    {
        $value = $this->readNumber($path, $raw, $key);

        if ($value === null) {
            return null;
        }

        if ($value < 0.0) {
            $this->invalidValue($path, $key, sprintf('must not be negative, got %s', self::number($value)));

            return null;
        }

        return $value;
    }

    /**
     * Accepts an integer, or a float with no fractional part (an agent writing
     * `1080.0` means 1080). Anything else is reported.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readInt(string $path, array $raw, string $key): null|int
    {
        $value = $raw[$key] ?? null;

        if ($value === null) {
            return null;
        }

        if (is_int($value)) {
            return $value;
        }

        if (is_float($value) && is_finite($value)) {
            if (floor($value) === $value && abs($value) < (float) PHP_INT_MAX) {
                return (int) $value;
            }

            $this->invalidValue($path, $key, sprintf('must be a whole number, got %s', self::number($value)));

            return null;
        }

        $this->wrongType($path, $key, 'a whole number', $value);

        return null;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readTextAlign(string $path, array $raw): TextAlign
    {
        $value = $raw['align'] ?? null;

        if ($value === null) {
            return TextAlign::Left;
        }

        $align = is_string($value) ? TextAlign::tryFrom($value) : null;

        if ($align === null) {
            $this->violation(self::join($path, 'align'), DslErrorCode::InvalidValue, sprintf(
                '%s.align must be one of: %s. Got %s.',
                $path,
                implode(', ', TextAlign::values()),
                self::describe($value),
            ));

            return TextAlign::Left;
        }

        return $align;
    }

    /**
     * Hex colour, normalized to lowercase `#rrggbb` through the app-wide
     * {@see RichText::normalizeHexColor()} — one implementation, so a colour
     * the fill page accepts is a colour the DSL accepts. `#fff` shorthand is
     * accepted and expanded; alpha channels are not supported.
     *
     * @param array<array-key, mixed> $raw
     */
    private function readHexColor(string $path, array $raw, string $key): null|string
    {
        $value = $raw[$key] ?? null;

        if ($value === null) {
            return null;
        }

        if (!is_string($value)) {
            $this->wrongType($path, $key, 'a hex colour string like "#c8102e"', $value);

            return null;
        }

        $normalized = RichText::normalizeHexColor($value);

        if ($normalized === null) {
            $this->invalidValue($path, $key, sprintf('must be a hex colour like "#c8102e" or "#fff", got %s', self::describe($value)));

            return null;
        }

        return $normalized;
    }

    /**
     * @param array<array-key, mixed> $raw
     */
    private function readAssetId(string $path, array $raw, string $key): null|string
    {
        $value = $raw[$key] ?? null;

        if ($value === null) {
            return null;
        }

        if (!is_string($value) || !Uuid::isValid($value)) {
            $this->violation(self::join($path, $key), DslErrorCode::InvalidValue, sprintf(
                '%s.%s must be a gallery image id (a UUID as returned by list_gallery or upload_image), not a file name or a URL. Got %s.',
                $path,
                $key,
                self::describe($value),
            ));

            return null;
        }

        return $value;
    }

    // -----------------------------------------------------------------
    // violation plumbing
    // -----------------------------------------------------------------

    /**
     * @param array<array-key, mixed> $data
     */
    private function requirePresent(string $path, array $data, string $key, string $hint = ''): bool
    {
        if (($data[$key] ?? null) !== null) {
            return true;
        }

        $full = self::join($path, $key);
        $this->violation($full, DslErrorCode::MissingKey, rtrim(sprintf('%s is required. %s', $full, $hint)));

        return false;
    }

    /**
     * @param array<array-key, mixed> $data
     * @param list<string> $allowed
     */
    private function checkKeys(string $path, array $data, array $allowed, string $subject): void
    {
        foreach (array_keys($data) as $rawKey) {
            $key = (string) $rawKey;

            if (in_array($key, $allowed, true)) {
                continue;
            }

            $suggestion = self::suggest($key, $allowed);
            $full = self::join($path, $key);

            $this->violation($full, DslErrorCode::UnknownKey, sprintf(
                '%s is not a valid key for %s.%s Allowed keys: %s.',
                $full,
                $subject,
                $suggestion === null ? '' : sprintf(' Did you mean "%s"?', $suggestion),
                implode(', ', $allowed),
            ));
        }
    }

    private function wrongType(string $path, string $key, string $expected, mixed $value): void
    {
        $full = self::join($path, $key);
        $this->violation($full, DslErrorCode::InvalidType, sprintf(
            '%s must be %s, got %s.',
            $full,
            $expected,
            self::describe($value),
        ));
    }

    private function invalidValue(string $path, string $key, string $requirement): void
    {
        $full = self::join($path, $key);
        $this->violation($full, DslErrorCode::InvalidValue, sprintf('%s %s.', $full, $requirement));
    }

    private function violation(string $path, DslErrorCode $code, string $message): void
    {
        // A message quotes what the document said — never its control
        // characters (a NUL cannot be stored in a JSONB column).
        $this->violations[] = new DslViolation(self::printable($path), $code, self::printable($message));
    }

    /**
     * No string of a design — a text, a name, a font, a key — may hold a
     * control character other than a line break (`\n`, `\r`) or a tab: C0
     * (U+0000–U+001F), DEL and C1 (U+007F–U+009F). They draw nothing, and a
     * NUL cannot be stored at all (Postgres 22P05 — 2026-11-13 a scan's
     * candidate holding one was a 500). One walk over the whole payload, so
     * the rule holds for every reader below and for keys nobody reads.
     *
     * Zero-width and bidi formatting characters (U+200B–U+200F, U+202A–U+202E,
     * U+2060–U+2069, U+FEFF) are NOT refused here: they are legitimate in
     * free text (emoji sequences, Arabic / Hebrew copy) and every place a
     * text is embedded escapes it. Names are stricter on the scan path only
     * ({@see \WBoost\Web\Services\AiScan\Template\ScanDesignLimits}).
     */
    private function checkControlCharacters(string $path, mixed $value, int $depth): void
    {
        if ($depth > self::MAX_WALK_DEPTH || $this->controlCharacterViolations >= self::MAX_CONTROL_CHARACTER_VIOLATIONS) {
            return;
        }

        if (is_string($value)) {
            $this->refuseControlCharacters($path, $value, 'must not contain');

            return;
        }

        if (!is_array($value)) {
            return;
        }

        foreach ($value as $key => $item) {
            $itemPath = is_int($key) ? sprintf('%s[%d]', $path, $key) : self::join($path, self::printable($key));

            if (is_string($key)) {
                $this->refuseControlCharacters($itemPath, $key, 'is a key that must not contain');
            }

            $this->checkControlCharacters($itemPath, $item, $depth + 1);
        }
    }

    private function refuseControlCharacters(string $path, string $value, string $verb): void
    {
        if (preg_match(self::CONTROL_CHARACTER_PATTERN, $value, $match) !== 1) {
            // Not valid UTF-8 (preg_match fails) is refused as well: a decoded
            // JSON document cannot hold it, a hand-built array can.
            if (preg_last_error() === PREG_NO_ERROR) {
                return;
            }

            $this->controlCharacterViolations++;
            $this->violation($path, DslErrorCode::InvalidValue, sprintf('%s is not valid UTF-8.', $path === '' ? 'The design' : $path));

            return;
        }

        $this->controlCharacterViolations++;
        $this->violation($path, DslErrorCode::InvalidValue, sprintf(
            '%s %s the control character U+%04X - only line breaks ("\\n") and tabs are allowed. Remove it.',
            $path === '' ? 'The design' : $path,
            $verb,
            mb_ord($match[0], 'UTF-8'),
        ));
    }

    /**
     * A string as it may appear in a message or a path: control characters
     * become spaces.
     */
    private static function printable(string $value): string
    {
        $clean = preg_replace(self::CONTROL_CHARACTER_PATTERN_ALL, ' ', $value);

        return $clean ?? (string) mb_convert_encoding($value, 'UTF-8', 'UTF-8');
    }

    /**
     * @phpstan-assert-if-true array<array-key, mixed> $value
     */
    private function isObject(mixed $value): bool
    {
        return is_array($value) && ($value === [] || !array_is_list($value));
    }

    private static function join(string $path, string $key): string
    {
        return $path === '' ? $key : $path . '.' . $key;
    }

    /**
     * Nearest valid key, or null when nothing is close enough.
     *
     * Plain edit distance is not enough for the mistakes agents actually make:
     * `fontSize` -> `size` is 4 edits away, so a distance threshold generous
     * enough to catch it would suggest nonsense everywhere else. Hence the
     * ladder: case-insensitive exact (a case typo), then suffix
     * (`fontSize`->`size`, `textAlign`->`align`), then prefix
     * (`fontFamily`->`font`), and only then Levenshtein for real typos
     * (`colour`->`color`), with a threshold scaled to the key's length so
     * short keys cannot be confused with each other (`at` never suggests `id`).
     *
     * @param list<string> $allowed
     */
    private static function suggest(string $unknown, array $allowed): null|string
    {
        $needle = strtolower($unknown);

        if ($needle === '') {
            return null;
        }

        foreach ($allowed as $candidate) {
            if (strtolower($candidate) === $needle) {
                return $candidate;
            }
        }

        foreach ([true, false] as $suffixPass) {
            $best = null;
            $bestLength = 0;

            foreach ($allowed as $candidate) {
                $lower = strtolower($candidate);
                $matches = $suffixPass
                    ? str_ends_with($needle, $lower)
                    : str_starts_with($needle, $lower);

                if (strlen($lower) >= 3 && $lower !== $needle && $matches && strlen($lower) > $bestLength) {
                    $best = $candidate;
                    $bestLength = strlen($lower);
                }
            }

            if ($best !== null) {
                return $best;
            }
        }

        $threshold = max(1, intdiv(strlen($needle), 3));
        $best = null;
        $bestDistance = PHP_INT_MAX;

        foreach ($allowed as $candidate) {
            $distance = levenshtein($needle, strtolower($candidate));

            if ($distance <= $threshold && $distance < $bestDistance) {
                $best = $candidate;
                $bestDistance = $distance;
            }
        }

        return $best;
    }

    private static function describe(mixed $value): string
    {
        if ($value === null) {
            return 'null';
        }

        if (is_bool($value)) {
            return 'a boolean (' . ($value ? 'true' : 'false') . ')';
        }

        if (is_int($value) || is_float($value)) {
            return 'a number (' . self::number($value) . ')';
        }

        if (is_string($value)) {
            return 'a string ("' . self::truncate($value) . '")';
        }

        if (is_array($value)) {
            return ($value === [] || !array_is_list($value)) ? 'an object' : 'an array';
        }

        return 'a ' . get_debug_type($value);
    }

    private static function number(int|float $value): string
    {
        if (is_float($value) && is_finite($value) && floor($value) === $value && abs($value) < (float) PHP_INT_MAX) {
            return (string) (int) $value;
        }

        return (string) $value;
    }

    private static function truncate(string $value): string
    {
        $collapsed = str_replace(["\n", "\r", "\t"], ' ', $value);

        return mb_strlen($collapsed) > 40
            ? mb_substr($collapsed, 0, 40) . '...'
            : $collapsed;
    }
}
