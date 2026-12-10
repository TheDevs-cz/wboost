<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Value;

use PHPUnit\Framework\TestCase;
use WBoost\Web\Value\ShapeColorInput;
use WBoost\Web\Value\ShapeColorTarget;

/**
 * @covers \WBoost\Web\Value\ShapeColorInput
 */
final class ShapeColorInputTest extends TestCase
{
    private const string ID = '22222222-2222-4222-8222-222222222222';

    public function testReadsAnOpenedUpShapeFromTheCanvas(): void
    {
        $inputs = ShapeColorInput::collectionFromCanvas(['objects' => [
            ['type' => 'Textbox', 'inputId' => 'text', 'text' => 'x'],
            self::shape(['name' => 'Pruh', 'allowedColors' => ['#C8102E', 'fff', 'nope', '#c8102e'], 'colorFree' => true]),
            self::shape(['inputId' => 'decorative', 'colorChoice' => null]),
        ]]);

        self::assertCount(1, $inputs);
        $input = $inputs[0];
        self::assertSame(self::ID, $input->inputId);
        self::assertSame('Pruh', $input->name);
        self::assertSame(ShapeColorTarget::Fill, $input->target);
        self::assertSame(['#c8102e', '#ffffff'], $input->allowedColors);
        self::assertTrue($input->freeColor);
        self::assertSame('#112233', $input->defaultColor);
        self::assertSame(['#112233', '#c8102e', '#ffffff'], $input->colorOptions());
    }

    public function testListOnlyShapeAllowsTheDesignedColourAndTheList(): void
    {
        $input = ShapeColorInput::fromObject(self::shape(['allowedColors' => ['#c8102e']]));

        self::assertNotNull($input);
        self::assertFalse($input->freeColor);
        self::assertTrue($input->allows('#112233'));
        self::assertTrue($input->allows('#c8102e'));
        self::assertFalse($input->allows('#000000'));
    }

    public function testBothDegradesToThePaintablePart(): void
    {
        $gradient = ['type' => 'linear', 'colorStops' => []];

        $strokeOnly = ShapeColorInput::fromObject(self::shape(['colorChoice' => 'both', 'fill' => $gradient, 'stroke' => '#000', 'strokeWidth' => 4]));
        self::assertNotNull($strokeOnly);
        self::assertSame(ShapeColorTarget::Stroke, $strokeOnly->target);
        self::assertSame('#000000', $strokeOnly->defaultColor);

        $fillOnly = ShapeColorInput::fromObject(self::shape(['colorChoice' => 'both', 'stroke' => '#000', 'strokeWidth' => 0]));
        self::assertNotNull($fillOnly);
        self::assertSame(ShapeColorTarget::Fill, $fillOnly->target);

        $both = ShapeColorInput::fromObject(self::shape(['colorChoice' => 'both', 'stroke' => '#000000', 'strokeWidth' => 2]));
        self::assertNotNull($both);
        self::assertSame(ShapeColorTarget::Both, $both->target);
        self::assertSame('#112233', $both->defaultColor, 'the fill is the designed colour of a both-shape');
    }

    public function testNothingPaintableIsNotOffered(): void
    {
        self::assertNull(ShapeColorInput::fromObject(self::shape(['fill' => ['type' => 'radial']])), 'gradient fill');
        self::assertNull(ShapeColorInput::fromObject(self::shape(['colorChoice' => 'stroke'])), 'no border');
        self::assertNull(ShapeColorInput::fromObject(self::shape(['visible' => false])), 'design-hidden');
        self::assertNull(ShapeColorInput::fromObject(self::shape(['colorChoice' => 'everything'])), 'unknown part');
        self::assertNull(ShapeColorInput::fromObject(['type' => 'image', 'inputId' => 'x', 'colorChoice' => 'fill', 'fill' => '#fff']), 'not a shape');
    }

    public function testPaintRepaintsOnlyTheTargetedParts(): void
    {
        $object = self::shape(['colorChoice' => 'both', 'stroke' => '#000000', 'strokeWidth' => 2]);
        $input = ShapeColorInput::fromObject($object);
        self::assertNotNull($input);

        $painted = $input->paint($object, '#abcdef');
        self::assertSame('#abcdef', $painted['fill']);
        self::assertSame('#abcdef', $painted['stroke']);

        $strokeObject = self::shape(['colorChoice' => 'stroke', 'stroke' => '#000000', 'strokeWidth' => 2]);
        $strokeInput = ShapeColorInput::fromObject($strokeObject);
        self::assertNotNull($strokeInput);
        $painted = $strokeInput->paint($strokeObject, '#abcdef');
        self::assertSame('#112233', $painted['fill']);
        self::assertSame('#abcdef', $painted['stroke']);
    }

    public function testAGradientFillIsRecolourableAndItsMostOpaqueStopIsTheDesignedColour(): void
    {
        $input = ShapeColorInput::fromObject(self::shape(['colorChoice' => 'both', 'fill' => self::fade()]));

        self::assertNotNull($input);
        self::assertSame(ShapeColorTarget::Fill, $input->target, 'both degrades to the fill: no border');
        self::assertSame('#005e56', $input->defaultColor);
        self::assertTrue($input->allows('#005e56'));
    }

    public function testPaintRecoloursEveryGradientStopAndKeepsItsOpacity(): void
    {
        $object = self::shape(['fill' => self::fade()]);
        $input = ShapeColorInput::fromObject($object);
        self::assertNotNull($input);

        $painted = $input->paint($object, '#a2c62c');
        $fill = $painted['fill'];

        self::assertIsArray($fill);
        self::assertSame([
            ['offset' => 0, 'color' => '#a2c62c'],
            ['offset' => 0.4, 'color' => 'rgba(162,198,44,0)'],
        ], $fill['colorStops']);
        self::assertSame(self::fade()['coords'], $fill['coords'], 'the geometry stays as designed');
        self::assertSame('percentage', $fill['gradientUnits']);
        self::assertSame('linear', $fill['type']);
    }

    public function testAMultiColourGradientTakesThePickOnEveryStop(): void
    {
        $object = self::shape(['fill' => [
            'type' => 'radial',
            'gradientUnits' => 'percentage',
            'coords' => ['x1' => 0.5, 'y1' => 0.5, 'r1' => 0, 'x2' => 0.5, 'y2' => 0.5, 'r2' => 0.5],
            'colorStops' => [['offset' => 0, 'color' => 'rgba(255,0,0,0.5)'], ['offset' => 1, 'color' => '#0000ff']],
        ]]);
        $input = ShapeColorInput::fromObject($object);
        self::assertNotNull($input);
        self::assertSame('#0000ff', $input->defaultColor, 'the opaque stop beats the half-transparent one');

        $fill = $input->paint($object, '#ffffff')['fill'];
        self::assertIsArray($fill);
        self::assertSame([
            ['offset' => 0, 'color' => 'rgba(255,255,255,0.5)'],
            ['offset' => 1, 'color' => '#ffffff'],
        ], $fill['colorStops']);
    }

    public function testDuplicateIdsInOneCanvasYieldOneField(): void
    {
        $inputs = ShapeColorInput::collectionFromCanvasJson((string) json_encode(['objects' => [self::shape([]), self::shape([])]]));

        self::assertCount(1, $inputs);
        self::assertSame([], ShapeColorInput::collectionFromCanvasJson('{}'));
    }

    /**
     * The prod "Přechod" layer: a brand colour fading out at 40 %.
     *
     * @return array<string, mixed>
     */
    private static function fade(): array
    {
        return [
            'type' => 'linear',
            'coords' => ['x1' => 0.159, 'x2' => 0.841, 'y1' => 0.134, 'y2' => 0.866],
            'offsetX' => 0,
            'offsetY' => 0,
            'colorStops' => [['color' => '#005e56', 'offset' => 0], ['color' => 'rgba(33,92,86,0)', 'offset' => 0.4]],
            'gradientUnits' => 'percentage',
        ];
    }

    /**
     * „Pozadí textu“ opened up for recolouring rides the same pipeline under
     * `<textInputId>:bg`, painting only the background — never the glyphs.
     */
    public function testATextsRecolourableBackgroundIsOfferedUnderItsOwnId(): void
    {
        $text = [
            'type' => 'Textbox',
            'inputId' => self::ID,
            'fill' => '#ffffff',
            'text' => 'Nadpis',
            'textBackground' => ['fill' => self::fade(), 'gap' => 4, 'userColor' => ['colors' => ['#00FF00'], 'free' => false]],
        ];

        $input = ShapeColorInput::fromObject($text);

        self::assertNotNull($input);
        self::assertSame(self::ID . ':bg', $input->inputId);
        self::assertSame(ShapeColorTarget::Background, $input->target);
        self::assertSame(self::ID, $input->ownerInputId);
        self::assertSame('#005e56', $input->defaultColor, 'the gradient\'s most opaque stop');
        self::assertSame(['#005e56', '#00ff00'], $input->colorOptions());
        self::assertFalse($input->allows('#123456'));

        $painted = $input->paint($text, '#00ff00');
        self::assertSame('#ffffff', $painted['fill'], 'the glyphs keep their colour');
        self::assertIsArray($painted['textBackground']);
        self::assertSame(4, $painted['textBackground']['gap']);
        self::assertIsArray($painted['textBackground']['fill']);
        self::assertSame('linear', $painted['textBackground']['fill']['type']);

        unset($text['textBackground']['userColor']);
        self::assertNull(ShapeColorInput::fromObject($text), 'not opened up = not offered');
        self::assertNull(ShapeColorInput::fromObject(self::shape(['colorChoice' => 'background'])), 'a shape cannot declare the text target');
    }

    /**
     * @param array<string, mixed> $overrides
     * @return array<string, mixed>
     */
    private static function shape(array $overrides): array
    {
        return [
            'type' => 'Rect',
            'inputId' => self::ID,
            'shapeKind' => 'rectangle',
            'fill' => '#112233',
            'stroke' => null,
            'strokeWidth' => 0,
            'colorChoice' => 'fill',
            ...$overrides,
        ];
    }
}
