<?php

declare(strict_types=1);

namespace WBoost\Web\Value;

/**
 * What a user's colour pick on a recolourable shape repaints — the shape's
 * `colorChoice` custom property ({@see ShapeColorInput}). One pick, one colour:
 * `Both` paints the fill AND the border in it.
 *
 * `Background` is not a shape's `colorChoice`: it is a TEXT's „Pozadí textu“
 * opened up for recolouring ({@see TextBackground}, `textBackground.userColor`),
 * offered through the same pipeline under the id `<textInputId>:bg`.
 */
enum ShapeColorTarget: string
{
    case Fill = 'fill';
    case Stroke = 'stroke';
    case Both = 'both';
    case Background = 'background';

    public function paintsFill(): bool
    {
        return $this === self::Fill || $this === self::Both;
    }

    public function paintsStroke(): bool
    {
        return $this === self::Stroke || $this === self::Both;
    }

    /**
     * The values a SHAPE's `colorChoice` may take (the editor, the MCP DSL).
     *
     * @return list<self>
     */
    public static function shapeCases(): array
    {
        return [self::Fill, self::Stroke, self::Both];
    }
}
