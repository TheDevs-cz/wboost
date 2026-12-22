<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Golden;

use Imagick;
use PHPUnit\Framework\Attributes\Group;
use Ramsey\Uuid\Uuid;
use Sensiolabs\GotenbergBundle\GotenbergScreenshotInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Cache\Adapter\ArrayAdapter;
use Symfony\Component\Cache\Adapter\TagAwareAdapter;
use WBoost\Web\Query\GetFonts;
use WBoost\Web\Repository\TemplateVariantRepository;
use WBoost\Web\Services\Editor\TemplateVariantImageRenderer;
use WBoost\Web\Services\SocialNetwork\AssetInliner;
use WBoost\Web\Services\SocialNetwork\CanvasPlaceholderGeometry;
use WBoost\Web\Services\SocialNetwork\ImagePlacement;
use WBoost\Web\Services\SocialNetwork\TextInputObjectBinder;
use WBoost\Web\Services\UploaderHelper;
use WBoost\Web\Tests\DataFixtures\TestDataFixture;
use WBoost\Web\Value\EditorTextInput;
use WBoost\Web\Value\ResolvedImageOverrides;
use WBoost\Web\Value\ResolvedInputOverrides;
use WBoost\Web\Value\RichText;

/**
 * „Pozadí textu“ exports exactly as designed: lanes behind the lines laid out
 * INSIDE the textbox's box (assets/editor/fabric_text_background.js, inlined
 * into the render template) — per-line or same width, the gap between them,
 * a fixed height that clips, a gradient across the whole background.
 *
 * Geometry is asserted where it does not depend on the fallback font's
 * glyph widths: lane i = padding.top + fontSize × 1.13 × lineHeight +
 * padding.bottom, lanes `gap` apart, sampled inside the padding where no
 * glyph can be.
 *
 * @covers \WBoost\Web\Services\Editor\TemplateVariantImageRenderer
 */
#[Group('gotenberg')]
final class TextBackgroundRenderTest extends KernelTestCase
{
    private const string RED = '#ff0000';
    private const string WHITE = '#ffffff';

    public function testPerLineLanesKeepTheirOwnWidthAndTheGapBetweenThem(): void
    {
        // fontSize 20 × 1.13 = 22.6 → lane = 10 + 22.6 + 10 = 42.6;
        // lane 0: y 20 … 62.6, gap 62.6 … 66.6, lane 1: 66.6 … 109.2.
        $image = $this->render('per-line', [
            self::text("AAAA\nAAAAAAAAAAAA", 20, 20, ['widthMode' => 'line', 'gap' => 4]),
        ]);

        self::assertSame(self::RED, self::hexAt($image, 25, 24), 'lane 0 top padding');
        self::assertSame(self::WHITE, self::hexAt($image, 25, 64), 'the gap between the lanes');
        self::assertSame(self::RED, self::hexAt($image, 25, 70), 'lane 1 top padding');
        self::assertSame(self::WHITE, self::hexAt($image, 25, 112), 'nothing below the last lane');

        $lane0 = self::runs($image, 24, 0, 400);
        $lane1 = self::runs($image, 70, 0, 400);
        self::assertCount(1, $lane0);
        self::assertCount(1, $lane1);
        // Fabric offsets an object by half its (default 1 px) stroke width,
        // so the edge pixel is anti-aliased.
        self::assertEqualsWithDelta(20, $lane0[0][0], 1, 'the lane starts at the box edge (left aligned)');
        self::assertLessThan($lane1[0][1] - 20, $lane0[0][1], 'the short line has the narrower lane');
    }

    public function testSameWidthAndNoGapIsOneShape(): void
    {
        $image = $this->render('one-shape', [
            self::text("AAAA\nAAAAAAAAAAAA", 20, 150, ['widthMode' => 'longest', 'gap' => 0]),
        ]);

        $lane0 = self::runs($image, 154, 0, 400);
        $lane1 = self::runs($image, 200, 0, 400);
        self::assertSame($lane1, $lane0, 'both lanes as wide as the longest line');
        // The lane boundary (y 192.6) is painted: lanes touch.
        self::assertSame(self::RED, self::hexAt($image, $lane0[0][1] - 2, 192));
        self::assertSame(self::RED, self::hexAt($image, $lane0[0][1] - 2, 193));
    }

    /**
     * A negative gap: the lanes overlap, the second line moves up by it and
     * the box is that much shorter. lane = 42.6, gap -15 → lane 1 starts at
     * 20 + 27.6 = 47.6 and ends at 90.2 (it would be 105.2 at gap 0).
     */
    public function testANegativeGapOverlapsTheLanes(): void
    {
        $image = $this->render('negative-gap', [
            self::text("AAAA\nAAAAAAAAAAAA", 20, 20, ['widthMode' => 'line', 'gap' => -15]),
        ]);

        $column = self::columnRuns($image, 24, 0, 200);
        self::assertCount(1, $column, 'one continuous shape');
        self::assertEqualsWithDelta(20, $column[0][0], 1);
        self::assertEqualsWithDelta(89, $column[0][1], 1.5, 'the stack is shorter by the overlap');

        // Both lines are drawn over the overlapping lanes.
        self::assertSame([true, true], [self::hasGlyph($image, 30, 45), self::hasGlyph($image, 58, 73)]);
    }

    /**
     * In a list every item is its own Textbox — with an overlap larger than
     * the padding the next item's lane must still not cover the previous
     * item's glyphs (all lanes paint before all glyphs).
     */
    public function testANegativeGapInAListNeverCoversTheGlyphs(): void
    {
        $inputId = '99999999-9999-4999-8999-999999999999';
        $render = function (int $gap, string $label) use ($inputId): Imagick {
            $value = "HHHH\nHHHH";
            $rich = RichText::fromRaw([['text' => $value]], strict: true, inputLabel: 'Seznam', rawLines: ['ul', 'ul'], listsAllowed: true);

            return $this->render($label, [self::text("A\nB", 20, 20, ['widthMode' => 'box', 'gap' => $gap]) + ['inputId' => $inputId]], [
                new EditorTextInput($inputId, 'Seznam', null, false, false, null, false, richText: true, lists: true, listItemSpacing: 0.0),
            ], new ResolvedInputOverrides([$inputId => $value], [], [$inputId => $rich]));
        };

        // gap -22: lane 1 starts at 40.6, across the first line's glyphs
        // (line box 30 … 52.6) — but its own glyphs only start at 50.6+.
        $overlapping = $render(-22, 'negative-gap-list');
        $apart = $render(0, 'zero-gap-list');

        $first = self::whitePixels($apart, 30, 49);
        self::assertGreaterThan(0, $first);
        self::assertSame($first, self::whitePixels($overlapping, 30, 49), 'the first item is drawn whole');

        $column = self::columnRuns($overlapping, 24, 0, 200);
        self::assertCount(1, $column);
        self::assertEqualsWithDelta(20 + 42.6 + 20.6, $column[0][1] + 1, 1.5);
    }

    public function testAFixedHeightFillsAndClips(): void
    {
        // Box mode (the element's width), fixed 40 px, a text needing ~4
        // lanes — everything outside 300 … 340 is clipped, the lane fills the
        // whole 360 × 40 rectangle.
        $image = $this->render('fixed-height', [
            self::text("AAAA AAAA AAAA AAAA AAAA AAAA AAAA AAAA AAAA AAAA AAAA AAAA AAAA AAAA", 20, 300, ['widthMode' => 'box', 'gap' => 0, 'fixedHeight' => 40], 360),
        ]);

        self::assertSame(self::RED, self::hexAt($image, 21, 301), 'the top-left corner of the fixed box');
        self::assertSame(self::RED, self::hexAt($image, 378, 338), 'the bottom-right corner of the fixed box');
        self::assertSame(self::WHITE, self::hexAt($image, 200, 343), 'below the fixed height: clipped, no lane, no glyph');
        self::assertSame(self::WHITE, self::hexAt($image, 200, 297), 'above the fixed height: clipped');
    }

    public function testAGradientSpansTheWholeBackground(): void
    {
        $image = $this->render('gradient', [
            self::text('AAAA', 20, 20, [
                'widthMode' => 'box',
                'gap' => 0,
                'fill' => [
                    'type' => 'linear', 'gradientUnits' => 'percentage',
                    'coords' => ['x1' => 0, 'y1' => 0.5, 'x2' => 1, 'y2' => 0.5],
                    'colorStops' => [['offset' => 0, 'color' => '#ff0000'], ['offset' => 1, 'color' => '#0000ff']],
                ],
            ], 360),
        ]);

        $left = $image->getImagePixelColor(22, 24)->getColor();
        $right = $image->getImagePixelColor(377, 24)->getColor();
        self::assertGreaterThan(230, $left['r']);
        self::assertLessThan(25, $left['b']);
        self::assertGreaterThan(230, $right['b']);
        self::assertLessThan(25, $right['r']);
    }

    /**
     * A list value renders as a block stack of Textboxes: the lanes still
     * start at the box's left edge (the bullet sits INSIDE them, the item
     * text is indented through its left padding), one lane per item, the
     * gap between them.
     */
    public function testListItemsKeepTheirBulletsInsideTheLanes(): void
    {
        $inputId = '77777777-7777-4777-8777-777777777777';
        $text = self::text("A\nB", 20, 20, ['widthMode' => 'longest', 'gap' => 6]) + ['inputId' => $inputId];
        $rich = RichText::fromRaw(
            [['text' => "Item one\nItem two"]],
            strict: true,
            inputLabel: 'Seznam',
            rawLines: ['ul', 'ul'],
            listsAllowed: true,
        );

        $image = $this->render('list', [$text], [
            new EditorTextInput($inputId, 'Seznam', null, false, false, null, false, richText: true, lists: true, listItemSpacing: 0.0),
        ], new ResolvedInputOverrides([$inputId => "Item one\nItem two"], [], [$inputId => $rich]));

        // Down the lanes' left padding: two lanes, separated by the gap.
        $lanes = self::columnRuns($image, 22, 0, 200);
        self::assertCount(2, $lanes, 'one lane per item');
        self::assertEqualsWithDelta(20, $lanes[0][0], 1);
        self::assertEqualsWithDelta(42.6, $lanes[0][1] - $lanes[0][0] + 1, 1.5, 'lane = padding + line + padding');
        self::assertEqualsWithDelta(6, $lanes[1][0] - $lanes[0][1] - 1, 1.5, 'the gap between the items');

        // The bullet (white, the text colour) is painted ON the lane, right
        // of the left padding — never covered by it.
        $bulletRow = (int) round(20 + 10 + 11);
        $white = 0;
        for ($x = 30; $x < 40; $x++) {
            if (self::hexAt($image, $x, $bulletRow) === self::WHITE) {
                $white++;
            }
        }
        self::assertGreaterThan(0, $white, 'the bullet is visible inside the first lane');
        self::assertSame(self::RED, self::hexAt($image, 25, $bulletRow), 'left of the bullet: the lane');
    }

    /**
     * The user's pick for a recolourable background (`<inputId>:bg`, the
     * shape-colour pipeline) repaints the bars and nothing else — the
     * glyphs keep their colour.
     */
    public function testTheUsersBackgroundPickRepaintsOnlyTheBars(): void
    {
        $inputId = '88888888-8888-4888-8888-888888888888';
        $text = self::text('AAAA', 20, 20, ['userColor' => ['colors' => ['#0000ff'], 'free' => false]]) + ['inputId' => $inputId];

        $image = $this->render('user-pick', [$text], [
            new EditorTextInput($inputId, 'Nadpis', null, false, false, null, false),
        ], new ResolvedInputOverrides([], [], shapeColors: [$inputId . ':bg' => '#0000ff']));

        self::assertSame('#0000ff', self::hexAt($image, 24, 24), 'the bar takes the pick');
        $white = 0;
        for ($x = 30; $x < 80; $x++) {
            if (self::hexAt($image, $x, 37) === self::WHITE) {
                $white++;
            }
        }
        self::assertGreaterThan(0, $white, 'the glyphs stay white');
    }

    /**
     * @param array<string, mixed> $background
     * @return array<string, mixed>
     */
    private static function text(string $text, int $left, int $top, array $background, int $width = 360): array
    {
        return [
            'type' => 'Textbox', 'originX' => 'left', 'originY' => 'top',
            'left' => $left, 'top' => $top, 'width' => $width,
            'text' => $text, 'fontFamily' => 'Arial', 'fontSize' => 20, 'lineHeight' => 1,
            'fill' => '#ffffff',
            'textBackground' => $background + [
                'fill' => self::RED,
                'padding' => ['top' => 10, 'right' => 10, 'bottom' => 10, 'left' => 10],
                'fixedHeight' => null,
            ],
        ];
    }

    /**
     * @param list<array<string, mixed>> $objects
     * @param list<EditorTextInput> $inputs
     */
    private function render(string $label, array $objects, array $inputs = [], null|ResolvedInputOverrides $overrides = null): Imagick
    {
        self::bootKernel();

        $variant = self::getContainer()->get(TemplateVariantRepository::class)
            ->get(Uuid::fromString(TestDataFixture::SOCIAL_NETWORK_TEMPLATE_VARIANT_1_ID));

        $variant->canvas = json_encode([
            'version' => '5.2.4',
            'objects' => [
                ['type' => 'Rect', 'left' => 0, 'top' => 0, 'width' => 400, 'height' => 400, 'fill' => '#ffffff', 'originX' => 'left', 'originY' => 'top'],
                ...$objects,
            ],
        ], JSON_THROW_ON_ERROR);
        $variant->inputs = $inputs;

        $png = $this->realRenderer()->renderToBytes($variant, $overrides ?? new ResolvedInputOverrides([], []), ResolvedImageOverrides::none());

        $dump = getenv('TEXT_BACKGROUND_RENDER_DUMP');
        if (is_string($dump) && $dump !== '') {
            file_put_contents(sprintf('%s/%s.png', $dump, $label), $png);
        }

        $image = new Imagick();
        $image->readImageBlob($png);

        return $image;
    }

    private static function hasGlyph(Imagick $image, int $fromY, int $toY): bool
    {
        return self::whitePixels($image, $fromY, $toY, 70) > 0;
    }

    /** White (glyph) pixels of the rows, inside the lanes' left part. */
    private static function whitePixels(Imagick $image, int $fromY, int $toY, int $toX = 200): int
    {
        $count = 0;
        for ($y = $fromY; $y <= $toY; $y++) {
            for ($x = 30; $x < $toX; $x++) {
                $count += self::hexAt($image, $x, $y) === self::WHITE ? 1 : 0;
            }
        }

        return $count;
    }

    /**
     * Inclusive [start, end] runs of red pixels on one horizontal scan line.
     *
     * @return list<array{int, int}>
     */
    private static function runs(Imagick $image, int $y, int $from, int $to): array
    {
        $runs = [];
        $start = null;

        for ($x = $from; $x < $to; $x++) {
            $painted = self::hexAt($image, $x, $y) === self::RED;

            if ($painted && $start === null) {
                $start = $x;
            } elseif (!$painted && $start !== null) {
                $runs[] = [$start, $x - 1];
                $start = null;
            }
        }

        if ($start !== null) {
            $runs[] = [$start, $to - 1];
        }

        return $runs;
    }

    /**
     * Inclusive [start, end] runs of red pixels down one column.
     *
     * @return list<array{int, int}>
     */
    private static function columnRuns(Imagick $image, int $x, int $from, int $to): array
    {
        $runs = [];
        $start = null;

        for ($y = $from; $y < $to; $y++) {
            $painted = self::hexAt($image, $x, $y) === self::RED;

            if ($painted && $start === null) {
                $start = $y;
            } elseif (!$painted && $start !== null) {
                $runs[] = [$start, $y - 1];
                $start = null;
            }
        }

        if ($start !== null) {
            $runs[] = [$start, $to - 1];
        }

        return $runs;
    }

    private static function hexAt(Imagick $image, int $x, int $y): string
    {
        $color = $image->getImagePixelColor($x, $y)->getColor();

        return sprintf('#%02x%02x%02x', $color['r'], $color['g'], $color['b']);
    }

    private function realRenderer(): TemplateVariantImageRenderer
    {
        $container = self::getContainer();
        $geometry = new CanvasPlaceholderGeometry();
        $projectDir = (string) $container->getParameter('kernel.project_dir');

        return new TemplateVariantImageRenderer(
            $container->get(GotenbergScreenshotInterface::class),
            $container->get(GetFonts::class),
            $container->get(AssetInliner::class),
            $geometry,
            new TextInputObjectBinder($geometry),
            new ImagePlacement(),
            $container->get(UploaderHelper::class),
            $projectDir . '/assets/fabric/fabric-7.4.0.min.js',
            $projectDir . '/assets/editor/fabric_break_word.js',
            $projectDir . '/assets/editor/container_layout.js',
            $projectDir . '/assets/editor/rich_text_runs.js',
            $projectDir . '/assets/editor/rich_text_blocks.js',
            new TagAwareAdapter(new ArrayAdapter()),
            $projectDir . '/assets/editor/fabric_line_style.js',
            $projectDir . '/assets/editor/fabric_image_frame.js',
            $projectDir . '/assets/editor/fabric_text_background.js',
        );
    }
}
