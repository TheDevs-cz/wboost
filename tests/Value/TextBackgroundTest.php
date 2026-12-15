<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Value;

use PHPUnit\Framework\TestCase;
use WBoost\Web\Value\TextBackground;

final class TextBackgroundTest extends TestCase
{
    public function testReadsTheCanonicalShapeOfATextbox(): void
    {
        $background = TextBackground::fromObject([
            'type' => 'Textbox',
            'textBackground' => [
                'fill' => '#285E58',
                'padding' => ['top' => 10, 'right' => '20', 'bottom' => -5, 'left' => 99999],
                'widthMode' => 'longest',
                'gap' => 4,
                'fixedHeight' => 0,
                'userColor' => ['colors' => ['#ABCDEF', 'nope', '#abcdef'], 'free' => true],
            ],
        ]);

        self::assertNotNull($background);
        self::assertSame(10.0, $background->paddingTop);
        self::assertSame(20.0, $background->paddingRight);
        self::assertSame(0.0, $background->paddingBottom, 'negative padding clamps to 0');
        self::assertSame(TextBackground::MAX_PX, $background->paddingLeft, 'capped like the JS');
        self::assertSame('longest', $background->widthMode);
        self::assertSame(4.0, $background->gap);
        self::assertNull($background->fixedHeight, '0 = no fixed height');
        self::assertTrue($background->userColor);
        self::assertSame(['#abcdef'], $background->userColors);
        self::assertTrue($background->userColorFree);
        self::assertSame('#285e58', $background->dominantColor());
    }

    public function testTheGapMayBeNegative(): void
    {
        $background = TextBackground::fromRaw(['fill' => '#000000', 'gap' => '-12.5']);
        self::assertNotNull($background);
        self::assertSame(-12.5, $background->gap);
        self::assertSame(-12.5, $background->toCanvas()['gap']);
        self::assertSame(40.0 + 2 * 27.5, $background->stackHeight(40.0, 3));
        self::assertSame(-6.25, TextBackground::scaledRaw(['fill' => '#000000', 'gap' => -12.5], 0.5)['gap']);

        $extreme = TextBackground::fromRaw(['fill' => '#000000', 'gap' => -99999]);
        self::assertSame(-TextBackground::MAX_PX, $extreme?->gap, 'capped like the JS');
        self::assertSame(42.0, $extreme->stackHeight(40.0, 3), 'a line still advances by 1 px');
    }

    public function testOffOrUnusableIsNull(): void
    {
        self::assertNull(TextBackground::fromObject(['type' => 'Textbox']));
        self::assertNull(TextBackground::fromObject(['type' => 'Textbox', 'textBackground' => null]));
        self::assertNull(TextBackground::fromObject(['type' => 'Textbox', 'textBackground' => ['fill' => '']]));
        self::assertNull(TextBackground::fromObject(['type' => 'Rect', 'textBackground' => ['fill' => '#000000']]), 'texts only');
        self::assertNull(TextBackground::fromRaw(['fill' => ['colorStops' => [['offset' => 0, 'color' => '#000']]]]), 'a gradient needs two stops');
    }

    public function testUnknownWidthModeFallsBackToPerLine(): void
    {
        self::assertSame('line', TextBackground::fromRaw(['fill' => '#000000', 'widthMode' => 'zigzag'])?->widthMode);
    }

    public function testScalingProjectsEveryPxValue(): void
    {
        $scaled = TextBackground::scaledRaw([
            'fill' => '#000000',
            'padding' => ['top' => 10, 'right' => 20, 'bottom' => 10, 'left' => 20],
            'gap' => 4,
            'fixedHeight' => 100,
            'widthMode' => 'line',
        ], 0.5);

        self::assertSame(['top' => 5.0, 'right' => 10.0, 'bottom' => 5.0, 'left' => 10.0], $scaled['padding']);
        self::assertSame(2.0, $scaled['gap']);
        self::assertSame(50.0, $scaled['fixedHeight']);
        self::assertSame('line', $scaled['widthMode']);
        self::assertNull(TextBackground::scaledRaw(['fill' => '#000', 'fixedHeight' => null], 2.0)['fixedHeight']);
    }

    public function testRecolouringKeepsAGradientsStopsAndOpacity(): void
    {
        $raw = TextBackground::recolouredRaw([
            'fill' => [
                'type' => 'linear',
                'gradientUnits' => 'percentage',
                'coords' => ['x1' => 0, 'y1' => 0, 'x2' => 1, 'y2' => 0],
                'colorStops' => [['offset' => 0, 'color' => '#ff0000'], ['offset' => 1, 'color' => 'rgba(255,0,0,0.5)']],
            ],
            'gap' => 3,
        ], '#00ff00');

        self::assertIsArray($raw['fill']);
        self::assertSame('linear', $raw['fill']['type']);
        $stops = $raw['fill']['colorStops'];
        self::assertIsArray($stops);
        self::assertIsArray($stops[0]);
        self::assertIsArray($stops[1]);
        self::assertSame('#00ff00', $stops[0]['color']);
        self::assertSame('rgba(0,255,0,0.5)', $stops[1]['color'], 'each stop keeps its own opacity');
        self::assertSame(3, $raw['gap']);

        self::assertSame('#00ff00', TextBackground::recolouredRaw(['fill' => '#123456'], '#00ff00')['fill']);
    }
}
