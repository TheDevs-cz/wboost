<?php

declare(strict_types=1);

namespace WBoost\Web\Value;

/**
 * „Pozadí textu“ — a background behind a Textbox's lines (the custom canvas
 * prop `textBackground`), drawn by the classic-script patch
 * `assets/editor/fabric_text_background.js` on all three surfaces (editor,
 * fill pages, headless render). This class is the PHP mirror of that
 * patch's `normalize()` plus the server-side operations on the prop: group
 * projection, user recolouring and the MCP DSL's vocabulary.
 *
 * The background lives INSIDE the textbox's box (its width / height are the
 * background's outer extent, the text is laid out inside the padding), so
 * every box consumer sees it without knowing about it. Lane i = padding.top
 * + line i's glyph height × lineHeight + padding.bottom; lanes are
 * `gap` apart (negative = they overlap); `widthMode` decides how wide each lane is; a `fixedHeight`
 * makes the box exactly that tall (the stack centred, the rest clipped).
 */
final readonly class TextBackground
{
    public const string WIDTH_LINE = 'line';
    public const string WIDTH_LONGEST = 'longest';
    public const string WIDTH_BOX = 'box';

    /** @var list<string> */
    public const array WIDTH_MODES = [self::WIDTH_LINE, self::WIDTH_LONGEST, self::WIDTH_BOX];

    /** Same cap as the JS `MAX_PX` (padding, gap). */
    public const float MAX_PX = 2000.0;
    public const float MAX_FIXED_HEIGHT = 20000.0;
    /** Same floor as the JS `MIN_PITCH`: a negative gap never stops the lines from advancing. */
    public const float MIN_PITCH = 1.0;

    /**
     * @param string|array<array-key, mixed> $fill `#rrggbb` or a Fabric gradient object (percentage units)
     * @param list<string> $userColors lowercase `#rrggbb` swatches the end user may pick (manual + custom)
     */
    public function __construct(
        public string|array $fill,
        public float $paddingTop = 0.0,
        public float $paddingRight = 0.0,
        public float $paddingBottom = 0.0,
        public float $paddingLeft = 0.0,
        public string $widthMode = self::WIDTH_LINE,
        public float $gap = 0.0,
        public null|float $fixedHeight = null,
        /** „Barva pro uživatele“: the end user may recolour the background. */
        public bool $userColor = false,
        public array $userColors = [],
        public bool $userColorFree = false,
    ) {
    }

    /**
     * The canonical background of a canvas object, or null (off / unusable).
     * Mirrors `normalize()` in fabric_text_background.js — keep them in step.
     *
     * @param array<array-key, mixed> $object a decoded canvas object
     */
    public static function fromObject(array $object): null|self
    {
        $type = $object['type'] ?? null;
        if (!is_string($type) || strtolower($type) !== 'textbox') {
            return null;
        }

        return self::fromRaw($object['textBackground'] ?? null);
    }

    public static function fromRaw(mixed $raw): null|self
    {
        if (!is_array($raw)) {
            return null;
        }

        $fill = $raw['fill'] ?? null;
        if (is_string($fill)) {
            if (trim($fill) === '') {
                return null;
            }
        } elseif (!is_array($fill) || !is_array($fill['colorStops'] ?? null) || count($fill['colorStops']) < 2) {
            return null;
        }

        $padding = is_array($raw['padding'] ?? null) ? $raw['padding'] : [];
        $widthMode = $raw['widthMode'] ?? null;
        $fixed = $raw['fixedHeight'] ?? null;
        $fixedHeight = is_numeric($fixed) && (float) $fixed > 0.0 ? min(self::MAX_FIXED_HEIGHT, (float) $fixed) : null;

        $userColors = [];
        $user = is_array($raw['userColor'] ?? null) ? $raw['userColor'] : null;
        foreach (is_array($user['colors'] ?? null) ? $user['colors'] : [] as $color) {
            $normalized = is_string($color) ? RichText::normalizeHexColor($color) : null;
            if ($normalized !== null && !in_array($normalized, $userColors, true)) {
                $userColors[] = $normalized;
            }
        }

        return new self(
            fill: $fill,
            paddingTop: self::px($padding['top'] ?? null),
            paddingRight: self::px($padding['right'] ?? null),
            paddingBottom: self::px($padding['bottom'] ?? null),
            paddingLeft: self::px($padding['left'] ?? null),
            widthMode: is_string($widthMode) && in_array($widthMode, self::WIDTH_MODES, true) ? $widthMode : self::WIDTH_LINE,
            gap: self::signedPx($raw['gap'] ?? null),
            fixedHeight: $fixedHeight,
            userColor: $user !== null,
            userColors: $userColors,
            userColorFree: $user !== null && ($user['free'] ?? false) === true,
        );
    }

    /**
     * The fill as one `#rrggbb` — the solid colour, or a gradient's most
     * opaque stop. Null when the fill cannot be read (an unparseable colour).
     */
    public function dominantColor(): null|string
    {
        if (is_string($this->fill)) {
            return RichText::normalizeHexColor($this->fill);
        }

        return CanvasShapeGradient::fromFabric($this->fill)?->dominantColor();
    }

    /**
     * The canvas prop with the fill repainted in one colour: a solid fill
     * becomes the colour, a gradient keeps type / coords / units and every
     * stop's offset + opacity ({@see CanvasShapeGradient::recoloured()}).
     *
     * @param array<array-key, mixed> $raw the object's `textBackground` value
     * @return array<array-key, mixed>
     */
    public static function recolouredRaw(array $raw, string $color): array
    {
        $gradient = CanvasShapeGradient::fromFabric($raw['fill'] ?? null);
        if ($gradient !== null && is_array($raw['fill'] ?? null)) {
            $fill = $raw['fill'];
            $fill['colorStops'] = $gradient->recoloured($color)->toFabric()['colorStops'];
            $raw['fill'] = $fill;

            return $raw;
        }

        $raw['fill'] = $color;

        return $raw;
    }

    /**
     * The prop projected into another dimension: every px value (padding,
     * gap, fixed height) scales by the width ratio — the same ratio the
     * projector scales the text's fontSize by, so the background keeps its
     * proportion to the glyphs. Mirrors `scaleTextBackground` in group_sync.js.
     *
     * @param array<array-key, mixed> $raw
     * @return array<array-key, mixed>
     */
    public static function scaledRaw(array $raw, float $ratio): array
    {
        if (is_array($raw['padding'] ?? null)) {
            $padding = $raw['padding'];
            foreach (['top', 'right', 'bottom', 'left'] as $side) {
                if (is_numeric($padding[$side] ?? null)) {
                    $padding[$side] = self::round((float) $padding[$side] * $ratio);
                }
            }
            $raw['padding'] = $padding;
        }

        foreach (['gap', 'fixedHeight'] as $key) {
            if (is_numeric($raw[$key] ?? null)) {
                $raw[$key] = self::round((float) $raw[$key] * $ratio);
            }
        }

        return $raw;
    }

    /**
     * The canvas prop (the editor's shape of it).
     *
     * @return array<string, mixed>
     */
    public function toCanvas(): array
    {
        $raw = [
            'fill' => $this->fill,
            'padding' => [
                'top' => $this->paddingTop,
                'right' => $this->paddingRight,
                'bottom' => $this->paddingBottom,
                'left' => $this->paddingLeft,
            ],
            'widthMode' => $this->widthMode,
            'gap' => $this->gap,
            'fixedHeight' => $this->fixedHeight,
        ];

        if ($this->userColor) {
            $raw['userColor'] = ['colors' => $this->userColors, 'free' => $this->userColorFree];
        }

        return $raw;
    }

    /**
     * Height of `$lines` equal lanes stacked with the gap (no fixed height).
     */
    public function stackHeight(float $lane, int $lines): float
    {
        return $lane + max(self::MIN_PITCH, $lane + $this->gap) * (max(1, $lines) - 1);
    }

    private static function signedPx(mixed $value): float
    {
        return is_numeric($value) ? max(-self::MAX_PX, min(self::MAX_PX, (float) $value)) : 0.0;
    }

    private static function px(mixed $value): float
    {
        if (!is_numeric($value)) {
            return 0.0;
        }

        return min(self::MAX_PX, max(0.0, (float) $value));
    }

    private static function round(float $value): float
    {
        return round($value, 2);
    }
}
