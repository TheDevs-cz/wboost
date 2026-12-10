<?php

declare(strict_types=1);

namespace WBoost\Web\Api\Templates;

/**
 * Text-style metrics of one text input — everything a consumer needs to
 * re-measure the wrapped height of a filled text with a Fabric runtime
 * (e.g. to mirror container reflow client-side). The wrap width is the
 * input's `frame.width` minus a background's horizontal padding.
 */
final readonly class TemplateVariantInputTextStyleResponse
{
    public function __construct(
        public string $fontFamily,
        public float $fontSize,
        public float $lineHeight,
        public float $charSpacing,
        /** Fabric horizontal alignment: left|center|right|justify. */
        public string $textAlign = 'left',
        /**
         * „Pozadí textu“ geometry, null without a background:
         * `{padding: {top, right, bottom, left}, gap, fixedHeight}` (canvas
         * px; fixedHeight null = grows with the text). The box holds the
         * background, so a measure wraps at frame.width − left − right and
         * every line is top + fontSize × 1.13 × lineHeight + bottom, lines
         * `gap` apart (or exactly `fixedHeight`).
         *
         * @var null|array{padding: array{top: float, right: float, bottom: float, left: float}, gap: float, fixedHeight: null|float}
         */
        public null|array $background = null,
    ) {
    }
}
