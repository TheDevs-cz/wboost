<?php

declare(strict_types=1);

namespace WBoost\Web\Value;

/**
 * A vector shape the designer opened up for RECOLOURING — "Uživatel může měnit
 * barvu" in the shape popover. The end user (fill page, API, MCP) may then
 * repaint the shape's fill, border or both in one colour from the admin's list
 * (or any colour, when the admin allowed that).
 *
 * Unlike {@see EditorTextInput} / {@see EditorImageInput} there is NO column
 * behind this: the whole definition lives on the canvas object as custom
 * properties (`colorChoice`, `allowedColors`, `colorFree`, plus the `inputId`
 * every shape already carries), and this class is a read-side view derived
 * from the canvas on demand. That keeps the save payload, the copy handlers,
 * group sync and the MCP compiler on their existing paths — a shape is still
 * just a canvas object — and makes it impossible for a separate list to drift
 * from the design.
 *
 * Eligibility is decided HERE, once, for every consumer (renderer, fill pages,
 * API listing, resolver): the shape must be visible and the painted part must
 * be a solid colour or a gradient {@see CanvasShapeGradient} can read. A
 * gradient takes the pick on EVERY stop, each keeping its own opacity (a
 * colour → transparent fade stays a fade in the new colour); its designed
 * colour is its most opaque stop. A border with no width paints nothing, so
 * `both` degrades to whichever part is paintable and a shape with neither is
 * simply not offered.
 *
 * A TEXT's „Pozadí textu“ the designer opened up for recolouring
 * (`textBackground.userColor`, {@see TextBackground}) is offered here too, as
 * target {@see ShapeColorTarget::Background} under the id
 * `<textInputId>:bg` ({@see backgroundInputId()}) — one pipeline for every
 * "the user picks a colour of a designed element" (resolver, API, fill pages,
 * MCP, documents), the text's own input untouched.
 */
final readonly class ShapeColorInput
{
    /**
     * @param list<string> $allowedColors lowercase `#rrggbb` swatches the admin
     *        picked (manual colours + custom ones), in the admin's order
     */
    public function __construct(
        public string $inputId,
        public null|string $name,
        public ShapeColorTarget $target,
        public array $allowedColors,
        /** "Libovolná barva": any hex goes, the list is only a suggestion. */
        public bool $freeColor,
        /** The designed colour of the painted part (fill first) — always allowed. */
        public string $defaultColor,
        /** The text whose background this is (target Background), else null. */
        public null|string $ownerInputId = null,
    ) {
    }

    public const string BACKGROUND_SUFFIX = ':bg';

    public static function backgroundInputId(string $textInputId): string
    {
        return $textInputId . self::BACKGROUND_SUFFIX;
    }

    /**
     * Every colour the user may pick when the free picker is off: the designed
     * colour first (the "reset" swatch), then the admin's list.
     *
     * @return list<string>
     */
    public function colorOptions(): array
    {
        return array_values(array_unique([$this->defaultColor, ...$this->allowedColors]));
    }

    /**
     * @param string $color normalized lowercase `#rrggbb`
     */
    public function allows(string $color): bool
    {
        return $this->freeColor || in_array($color, $this->colorOptions(), true);
    }

    /**
     * @return list<self> in canvas (stack) order, bottom first
     */
    public static function collectionFromCanvasJson(string $canvasJson): array
    {
        $canvas = json_decode($canvasJson, true);

        return is_array($canvas) ? self::collectionFromCanvas($canvas) : [];
    }

    /**
     * @param array<array-key, mixed> $canvas decoded canvas JSON
     * @return list<self>
     */
    public static function collectionFromCanvas(array $canvas): array
    {
        $objects = $canvas['objects'] ?? null;
        if (!is_array($objects)) {
            return [];
        }

        $inputs = [];
        $seen = [];

        foreach ($objects as $object) {
            if (!is_array($object)) {
                continue;
            }

            $input = self::fromObject($object);

            // Shared inputIds only ever happen across DIMENSIONS of a group;
            // inside one canvas a duplicate (a paste the editor failed to
            // re-mint) must not become two fields for one id.
            if ($input !== null && !isset($seen[$input->inputId])) {
                $seen[$input->inputId] = true;
                $inputs[] = $input;
            }
        }

        return $inputs;
    }

    /**
     * The recolourable view of ONE canvas object, or null when it is not a
     * shape, is not opened up, is design-hidden, or has nothing paintable.
     *
     * @param array<array-key, mixed> $object
     */
    public static function fromObject(array $object): null|self
    {
        $type = $object['type'] ?? null;
        if (is_string($type) && strtolower($type) === 'textbox') {
            return self::fromTextbox($object);
        }

        if (!CanvasShape::isShapeType(is_string($type) ? $type : null)) {
            return null;
        }

        if (($object['visible'] ?? true) === false) {
            return null;
        }

        $inputId = $object['inputId'] ?? null;
        $declared = is_string($object['colorChoice'] ?? null) ? ShapeColorTarget::tryFrom($object['colorChoice']) : null;
        if (!is_string($inputId) || $inputId === '' || $declared === null) {
            return null;
        }

        $fill = self::solidColor($object['fill'] ?? null)
            ?? CanvasShapeGradient::fromFabric($object['fill'] ?? null)?->dominantColor();
        $strokeWidth = $object['strokeWidth'] ?? 0;
        $stroke = (is_int($strokeWidth) || is_float($strokeWidth)) && $strokeWidth > 0
            ? self::solidColor($object['stroke'] ?? null)
            : null;

        $target = self::effectiveTarget($declared, $fill !== null, $stroke !== null);
        if ($target === null) {
            return null;
        }

        $allowed = [];
        $rawAllowed = $object['allowedColors'] ?? null;
        foreach (is_array($rawAllowed) ? $rawAllowed : [] as $color) {
            $normalized = is_string($color) ? RichText::normalizeHexColor($color) : null;
            if ($normalized !== null && !in_array($normalized, $allowed, true)) {
                $allowed[] = $normalized;
            }
        }

        $name = $object['name'] ?? null;

        return new self(
            inputId: $inputId,
            name: is_string($name) && trim($name) !== '' ? $name : null,
            target: $target,
            allowedColors: $allowed,
            freeColor: ($object['colorFree'] ?? false) === true,
            defaultColor: $target->paintsFill() ? (string) $fill : (string) $stroke,
        );
    }

    /**
     * A text's recolourable background (see the class doc), or null.
     *
     * @param array<array-key, mixed> $object
     */
    private static function fromTextbox(array $object): null|self
    {
        if (($object['visible'] ?? true) === false) {
            return null;
        }

        $inputId = $object['inputId'] ?? null;
        $background = TextBackground::fromObject($object);
        if (!is_string($inputId) || $inputId === '' || $background === null || !$background->userColor) {
            return null;
        }

        $default = $background->dominantColor();
        if ($default === null) {
            return null;
        }

        $name = $object['name'] ?? null;

        return new self(
            inputId: self::backgroundInputId($inputId),
            name: is_string($name) && trim($name) !== '' ? trim($name) . ' – pozadí' : null,
            target: ShapeColorTarget::Background,
            allowedColors: $background->userColors,
            freeColor: $background->userColorFree,
            defaultColor: $default,
            ownerInputId: $inputId,
        );
    }

    /**
     * Repaint a canvas object in a picked colour — the parts the shape's
     * EFFECTIVE target names, nothing else. The caller has already validated
     * the colour against {@see allows()}.
     *
     * @param array<string, mixed> $object
     * @return array<string, mixed>
     */
    public function paint(array $object, string $color): array
    {
        if ($this->target === ShapeColorTarget::Background) {
            if (is_array($object['textBackground'] ?? null)) {
                $object['textBackground'] = TextBackground::recolouredRaw($object['textBackground'], $color);
            }

            return $object;
        }
        if ($this->target->paintsFill()) {
            $fill = $object['fill'] ?? null;
            $gradient = CanvasShapeGradient::fromFabric($fill);

            if ($gradient !== null && is_array($fill)) {
                // Only the stops change: type, coords and units stay as designed.
                $fill['colorStops'] = $gradient->recoloured($color)->toFabric()['colorStops'];
                $object['fill'] = $fill;
            } else {
                $object['fill'] = $color;
            }
        }

        if ($this->target->paintsStroke()) {
            $object['stroke'] = $color;
        }

        return $object;
    }

    private static function effectiveTarget(ShapeColorTarget $declared, bool $hasFill, bool $hasStroke): null|ShapeColorTarget
    {
        return match (true) {
            $declared === ShapeColorTarget::Both && $hasFill && $hasStroke => ShapeColorTarget::Both,
            $declared->paintsFill() && $hasFill => ShapeColorTarget::Fill,
            $declared->paintsStroke() && $hasStroke => ShapeColorTarget::Stroke,
            default => null,
        };
    }

    /**
     * A Fabric paint value as `#rrggbb` — null for a gradient (an object, read
     * by {@see CanvasShapeGradient::fromFabric()} instead),
     * `transparent`, an empty string or anything else that is not one hex
     * colour.
     */
    private static function solidColor(mixed $paint): null|string
    {
        return is_string($paint) ? RichText::normalizeHexColor($paint) : null;
    }
}
