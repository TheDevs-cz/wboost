<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Mcp\Design;

use PHPUnit\Framework\TestCase;
use WBoost\Web\Mcp\Design\DecompilationContext;
use WBoost\Web\Mcp\Design\DecompiledDesign;
use WBoost\Web\Mcp\Design\DesignAsset;
use WBoost\Web\Mcp\Design\DesignCompiler;
use WBoost\Web\Mcp\Design\DesignDecompiler;
use WBoost\Web\Mcp\Design\DesignIdentity;
use WBoost\Web\Mcp\Design\DesignLoss;
use WBoost\Web\Mcp\Design\DesignLossCode;
use WBoost\Web\Mcp\Design\Dsl\BackgroundElement;
use WBoost\Web\Mcp\Design\Dsl\CanvasSpec;
use WBoost\Web\Mcp\Design\Dsl\DslParser;
use WBoost\Web\Mcp\Design\Dsl\ImageElement;
use WBoost\Web\Mcp\Design\Dsl\Placement;
use WBoost\Web\Mcp\Design\Dsl\PlacementArea;
use WBoost\Web\Mcp\Design\Dsl\Rect;
use WBoost\Web\Mcp\Design\Dsl\ShapeElement;
use WBoost\Web\Mcp\Design\Dsl\TextElement;
use WBoost\Web\Mcp\Design\Geometry\GridResolver;
use WBoost\Web\Services\Editor\BackgroundLayer;
use WBoost\Web\Value\BackgroundMode;
use WBoost\Web\Value\CanvasBlendMode;
use WBoost\Web\Value\CanvasShapeGradient;
use WBoost\Web\Value\CanvasShapeKind;
use WBoost\Web\Value\CanvasShapeStroke;
use WBoost\Web\Value\EditorImageInput;
use WBoost\Web\Value\EditorTextInput;

/**
 * {@see DesignDecompiler} at unit level — the properties `DesignRoundTripTest`
 * exercises in bulk over real data, pinned here one at a time so a failure
 * names its cause.
 *
 * The two that matter most, and why:
 *
 * - **Slug naming is {@see DesignIdentity::fromInputs()}'s, exactly.** Not
 *   "also uses `DesignSlug`" — byte-identical, including the duplicate-name
 *   case that is the only way two honest implementations diverge. Diverging
 *   means a `get_design → set_design` re-mints every `inputId`, and nothing
 *   throws when it does.
 * - **Semantic placement is emitted only when it reproduces the pixel.** An
 *   `at` that resolved to a slightly different rect would move the design a
 *   little on every save, forever.
 *
 * No kernel: the decompiler reads nothing but its arguments, and
 * {@see BackgroundLayer} (the compiler's one dependency) has none either.
 */
final class DesignDecompilerTest extends TestCase
{
    private const int CANVAS = 1200;

    // -----------------------------------------------------------------
    // identity
    // -----------------------------------------------------------------

    public function testSlugNamingIsByteIdenticalToDesignIdentityFromInputs(): void
    {
        // Two texts and an image all called "Text", plus an unnamed one and a
        // Czech name that has to transliterate: everything that decides who
        // keeps the bare slug.
        $textInputs = [
            self::textInput('a', 'Text'),
            self::textInput('b', 'Zaškrtávací seznam'),
            self::textInput('c', 'Text'),
            self::textInput('d', null),
        ];
        $imageInputs = [
            self::imageInput('e', 'Text'),
            self::imageInput('f', null),
        ];

        $canvas = ['objects' => [
            self::textbox(['inputId' => 'a']),
            self::textbox(['inputId' => 'b']),
            self::textbox(['inputId' => 'c']),
            self::textbox(['inputId' => 'd']),
            self::image(['inputId' => 'e', 'imagePlaceholder' => true]),
            self::image(['inputId' => 'f', 'imagePlaceholder' => true]),
        ]];

        $decompiled = self::decompile($canvas, $textInputs, $imageInputs);

        self::assertSame(
            DesignIdentity::fromInputs($textInputs, $imageInputs)->toArray(),
            $decompiled->inputIdsBySlug,
            'The decompiler names slugs differently from DesignIdentity::fromInputs(); a get_design → set_design would re-mint inputIds.',
        );

        self::assertSame(
            ['text', 'zaskrtavaci-seznam', 'text-2', 'text-3', 'text-4', 'image'],
            array_keys($decompiled->inputIdsBySlug),
        );
    }

    /**
     * The whole point of §4.1: a design read out and written straight back
     * keeps every `inputId`, so saved fills, API consumers and container
     * membership all still resolve.
     */
    public function testGetDesignThenSetDesignPreservesEveryInputId(): void
    {
        $textInputs = [self::textInput('11111111-1111-4111-8111-111111111111', 'Nadpis')];
        $imageInputs = [self::imageInput('22222222-2222-4222-8222-222222222222', 'Foto')];

        $canvas = ['objects' => [
            self::textbox(['inputId' => 'ignored-unreliable-value']),
            self::image(['inputId' => '22222222-2222-4222-8222-222222222222', 'imagePlaceholder' => true]),
            self::image(['inputId' => '33333333-3333-4333-8333-333333333333']),
        ]];

        $decompiled = self::decompile($canvas, $textInputs, $imageInputs);
        $compiled = (new DesignCompiler(new BackgroundLayer()))->compile(
            $decompiled->document,
            CanvasComparison::compilationContext($decompiled->document, []),
            $decompiled->identity(),
        );

        self::assertSame(
            ['11111111-1111-4111-8111-111111111111'],
            array_map(static fn (EditorTextInput $input): string => $input->inputId, $compiled->textInputs),
            'The text input lost its id — note the canvas object carried a DIFFERENT one, and inputs[] is the authority (TextInputObjectBinder).',
        );
        self::assertSame(
            ['22222222-2222-4222-8222-222222222222'],
            array_map(static fn (EditorImageInput $input): string => $input->inputId, $compiled->imageInputs),
        );

        // The decorative image has no input row at all, and its id still has
        // to survive: containers address members by it.
        self::assertSame(
            '33333333-3333-4333-8333-333333333333',
            $compiled->objects()[2]['inputId'] ?? null,
        );
    }

    public function testDuplicateInputIdsAreReportedRatherThanSilentlyRemapped(): void
    {
        $canvas = ['objects' => [
            self::image(['inputId' => 'dupe']),
            self::image(['inputId' => 'dupe']),
        ]];

        $decompiled = self::decompile($canvas, [], []);

        self::assertSame([DesignLossCode::IdentityRemapped], self::codes($decompiled));
        self::assertCount(1, $decompiled->inputIdsBySlug);
    }

    // -----------------------------------------------------------------
    // placement
    // -----------------------------------------------------------------

    public function testSemanticPlacementIsEmittedWhenTheElementSitsOnTheGrid(): void
    {
        $canvas = ['objects' => [
            // The whole top third, full width.
            self::textbox(['left' => 0, 'top' => 0, 'width' => self::CANVAS]),
            // Columns 2..11 of the same band — the grid edges of a 1200 px
            // canvas fall on every 100 px.
            self::textbox(['left' => 100, 'top' => 0, 'width' => 1000]),
        ]];

        $document = self::decompile($canvas, [], [])->document;
        $elements = $document->textElements();

        self::assertNotNull($elements[0]->placement->at);
        self::assertSame(PlacementArea::Top, $elements[0]->placement->at->area);
        self::assertSame([1, 12], [$elements[0]->placement->at->colStart, $elements[0]->placement->at->colEnd]);
        self::assertNull($elements[0]->placement->x, 'A semantic placement must not also carry absolute pixels.');

        self::assertNotNull($elements[1]->placement->at);
        self::assertSame([2, 11], [$elements[1]->placement->at->colStart, $elements[1]->placement->at->colEnd]);
    }

    public function testGeometryOffTheGridFallsBackToAbsolutePixels(): void
    {
        $canvas = ['objects' => [
            self::textbox(['left' => 137.5, 'top' => 55.25, 'width' => 402.75]),
        ]];

        $element = self::decompile($canvas, [], [])->document->textElements()[0];

        self::assertNull($element->placement->at, 'A hand-placed element must not be dressed up as grid-placed.');
        self::assertSame([137.5, 55.25, 402.75], array_slice(self::coordinates($element->placement), 0, 3));
    }

    public function testAnImageTakesItsBandHeightOnlyWhenTheBandActuallyMatches(): void
    {
        $canvas = ['objects' => [
            // Exactly the middle third: the band supplies the height.
            self::image(['left' => 0, 'top' => 400, 'width' => self::CANVAS, 'height' => 400]),
            // Same band, shorter: the height has to be written out.
            self::image(['left' => 0, 'top' => 400, 'width' => self::CANVAS, 'height' => 300]),
        ]];

        $elements = self::decompile($canvas, [], [])->document->imageElements();

        self::assertSame(PlacementArea::Middle, $elements[0]->placement->at?->area);
        self::assertNull($elements[0]->placement->height);

        self::assertSame(PlacementArea::Middle, $elements[1]->placement->at?->area);
        self::assertSame(300.0, $elements[1]->placement->height);
    }

    /**
     * A scaled textbox has no DSL representation as such — but a UNIFORMLY
     * scaled one is the same pixels as an unscaled one with a wider wrap and a
     * bigger font, which the DSL can say exactly. So it is flattened, not lost.
     */
    public function testAUniformlyScaledTextboxIsFlattenedIntoItsWidthAndFontSize(): void
    {
        $canvas = ['objects' => [
            self::textbox(['left' => 0, 'top' => 0, 'width' => 300, 'fontSize' => 20, 'scaleX' => 2, 'scaleY' => 2]),
        ]];

        $decompiled = self::decompile($canvas, [], []);
        $element = $decompiled->document->textElements()[0];

        self::assertSame(600.0, self::rect($element->placement)->width);
        self::assertSame(40.0, $element->size);
        self::assertSame([], $decompiled->losses, 'A uniform scale is expressible; nothing is lost.');
    }

    // -----------------------------------------------------------------
    // losses
    // -----------------------------------------------------------------

    public function testAnObjectKindTheDslHasNoWordForIsDroppedAndReported(): void
    {
        // A Group is the real remaining case: the render template builds one
        // for a lists-bearing rich text, and there is no DSL word for it.
        $canvas = ['objects' => [
            ['type' => 'Group', 'left' => 0, 'top' => 0, 'width' => 100, 'height' => 100],
            self::textbox([]),
        ]];

        $decompiled = self::decompile($canvas, [], []);

        self::assertCount(1, $decompiled->document->elements);
        self::assertSame([DesignLossCode::ObjectDropped], self::codes($decompiled));
        self::assertStringContainsString('"Group"', $decompiled->losses[0]->message);
        self::assertTrue($decompiled->losses[0]->destructive);
    }

    /**
     * Texts and images word their own opacity (2026-11-08), so it reads back
     * without a loss (the background has had one too since 2026-11-24).
     */
    public function testTextAndImageOpacityReadBackLosslessly(): void
    {
        $canvas = ['objects' => [
            self::textbox(['opacity' => 0.4]),
            self::image(['opacity' => 0.25, 'top' => 600.0, 'assetPath' => 'gallery/logo.png', 'name' => 'Logo']),
        ]];

        $decompiled = self::decompile($canvas, [self::textInput('t1', 'Nadpis')], [], self::context());

        self::assertSame([], $decompiled->losses, 'Opacity on a text or an image has a DSL word; nothing is lost.');
        self::assertSame(0.4, $decompiled->document->textElements()[0]->opacity);

        $images = array_values(array_filter(
            $decompiled->document->elements,
            static fn (object $element): bool => $element instanceof ImageElement,
        ));
        self::assertCount(1, $images);
        self::assertSame(0.25, $images[0]->opacity);
    }

    /**
     * Režim prolnutí ("Styl vrstvy") reads back as `blend` and a shadow as
     * `shadow` on texts, images and shapes — and the background's opacity +
     * blend too (2026-11-24) — with no loss.
     */
    public function testBlendAndBackgroundOpacityReadBackLosslessly(): void
    {
        $canvas = ['objects' => [
            [
                'type' => 'Rect', 'left' => 0, 'top' => 0, 'width' => self::CANVAS, 'height' => self::CANVAS,
                'scaleX' => 1, 'scaleY' => 1, 'fill' => '#1d4ed8', 'shapeKind' => 'rectangle',
                'isBackground' => true, 'editorLocked' => true, 'inputId' => 'bg',
                'opacity' => 0.6, 'globalCompositeOperation' => 'multiply',
            ],
            self::textbox(['globalCompositeOperation' => 'soft-light', 'shadow' => ['color' => 'rgba(0,0,0,0.5)', 'blur' => 12, 'offsetX' => 10, 'offsetY' => 17.32, 'affectStroke' => false, 'nonScaling' => true]]),
            self::image(['globalCompositeOperation' => 'screen', 'top' => 600.0, 'assetPath' => 'gallery/logo.png', 'name' => 'Logo']),
            [
                'type' => 'Rect', 'shapeKind' => 'rectangle', 'left' => 0, 'top' => 0, 'width' => 300, 'height' => 300,
                'scaleX' => 1, 'scaleY' => 1, 'fill' => '#ff0000', 'name' => 'Tón',
                'globalCompositeOperation' => 'color',
            ],
        ]];

        $decompiled = self::decompile($canvas, [self::textInput('t1', 'Nadpis')], [], self::context());

        self::assertSame([], $decompiled->losses, 'Blend modes and the background opacity have a DSL word; nothing is lost.');

        $byKind = [];
        foreach ($decompiled->document->elements as $element) {
            $byKind[$element->kind()->value] = $element;
        }

        $background = $byKind['background'] ?? null;
        self::assertInstanceOf(BackgroundElement::class, $background);
        self::assertSame(0.6, $background->opacity);
        self::assertSame(CanvasBlendMode::Multiply, $background->blend);
        self::assertSame('multiply', $background->toArray()['blend']);

        self::assertInstanceOf(TextElement::class, $byKind['text'] ?? null);
        self::assertSame(CanvasBlendMode::SoftLight, $byKind['text']->blend);
        self::assertSame(['kind' => 'dropShadow', 'color' => '#000000', 'opacity' => 0.5, 'angle' => 120.0, 'distance' => 20.0, 'size' => 12.0], $byKind['text']->toArray()['shadow']);
        self::assertInstanceOf(ImageElement::class, $byKind['image'] ?? null);
        self::assertSame(CanvasBlendMode::Screen, $byKind['image']->blend);
        self::assertInstanceOf(ShapeElement::class, $byKind['shape'] ?? null);
        self::assertSame(CanvasBlendMode::Color, $byKind['shape']->blend);
        self::assertSame('color', $byKind['shape']->toArray()['blend']);
    }

    public function testAVectorShapeSurvivesWithItsKindFillAndBorder(): void
    {
        $canvas = ['objects' => [
            [
                'type' => 'Rect',
                'shapeKind' => 'line',
                'left' => 40, 'top' => 900, 'width' => 1000, 'height' => 6,
                'scaleX' => 1, 'scaleY' => 1,
                'fill' => '#C8102E',
                'stroke' => '#000000', 'strokeWidth' => 2, 'strokeDashArray' => [6, 4],
                'rx' => 3, 'ry' => 3,
                'opacity' => 0.5,
                'name' => 'Linka',
                'editorLocked' => true,
            ],
        ]];

        $decompiled = self::decompile($canvas, [], []);

        self::assertSame([], $decompiled->losses, 'Everything on this shape has a DSL word; nothing is lost.');

        $element = $decompiled->document->elements[0];
        self::assertInstanceOf(ShapeElement::class, $element);
        self::assertSame(CanvasShapeKind::Line, $element->shape);
        self::assertSame('linka', $element->id, 'The layer name becomes the slug.');
        self::assertSame('#c8102e', $element->fill);
        self::assertSame('#000000', $element->stroke);
        self::assertSame(2.0, $element->strokeWidth);
        self::assertSame(CanvasShapeStroke::Dashed, $element->strokeStyle);
        self::assertSame(3.0, $element->cornerRadius);
        self::assertSame(0.5, $element->opacity);
        self::assertTrue($element->locked);

        $rect = self::rect($element->placement);
        self::assertSame(1000.0, $rect->width);
        self::assertSame(6.0, $rect->height);
    }

    public function testARecolourableShapeDecompilesItsUserColorBlock(): void
    {
        $canvas = ['objects' => [
            [
                'type' => 'Rect', 'shapeKind' => 'rectangle',
                'left' => 0, 'top' => 0, 'width' => 400, 'height' => 40,
                'fill' => '#112233', 'name' => 'Pruh',
                'colorChoice' => 'stroke', 'allowedColors' => ['#C8102E', 'nope'], 'colorFree' => false,
            ],
            ['type' => 'Rect', 'shapeKind' => 'rectangle', 'left' => 0, 'top' => 100, 'width' => 10, 'height' => 10, 'fill' => '#000000'],
        ]];

        $decompiled = self::decompile($canvas, [], []);

        self::assertSame([], $decompiled->losses);
        [$band, $plain] = $decompiled->document->elements;
        self::assertInstanceOf(ShapeElement::class, $band);
        self::assertInstanceOf(ShapeElement::class, $plain);
        self::assertSame(['target' => 'stroke', 'colors' => ['#c8102e'], 'free' => false], $band->toArray()['userColor']);
        self::assertNull($plain->userColor);
    }

    public function testAShapeGradientRoundTripsAsTypeAngleAndTwoStops(): void
    {
        $canvas = ['objects' => [
            [
                'type' => 'Ellipse',
                'shapeKind' => 'ellipse',
                'left' => 0, 'top' => 0, 'width' => 400, 'height' => 200,
                'rx' => 200, 'ry' => 100,
                'fill' => [
                    'type' => 'linear',
                    'gradientUnits' => 'percentage',
                    'coords' => ['x1' => 0.5, 'y1' => 0.0, 'x2' => 0.5, 'y2' => 1.0],
                    'colorStops' => [
                        ['offset' => 1, 'color' => '#0000FF'],
                        ['offset' => 0, 'color' => '#FF0000'],
                    ],
                ],
            ],
        ]];

        $decompiled = self::decompile($canvas, [], []);

        self::assertSame([], $decompiled->losses);

        $element = $decompiled->document->elements[0];
        self::assertInstanceOf(ShapeElement::class, $element);
        $fill = $element->fill;
        self::assertInstanceOf(CanvasShapeGradient::class, $fill);
        self::assertSame('linear', $fill->type);
        // Stops arrive out of order; the reader sorts by offset.
        self::assertSame('#ff0000', $fill->from());
        self::assertSame('#0000ff', $fill->to());
        self::assertSame(90.0, $fill->angle, '0,0 → 0,1 is top-to-bottom, i.e. 90°.');
        self::assertSame(0.0, $element->cornerRadius, 'An ellipse\'s rx/ry are its radii, never a corner radius.');
    }

    public function testAShapeStretchedByItsScaleDecompilesToTheDisplayedBox(): void
    {
        $canvas = ['objects' => [
            [
                'type' => 'Circle',
                'shapeKind' => 'circle',
                'left' => 100, 'top' => 100, 'width' => 200, 'height' => 200, 'radius' => 100,
                'scaleX' => 1.5, 'scaleY' => 0.5,
                'fill' => '#000000',
            ],
        ]];

        $decompiled = self::decompile($canvas, [], []);

        $element = $decompiled->document->elements[0];
        self::assertInstanceOf(ShapeElement::class, $element);

        $rect = self::rect($element->placement);
        self::assertSame(300.0, $rect->width);
        self::assertSame(100.0, $rect->height);
        self::assertSame([], $decompiled->losses, 'A scaled shape is expressible as its displayed box.');
    }

    public function testADesignHiddenLayerIsDroppedWithoutConsumingAnInputSlot(): void
    {
        $textInputs = [self::textInput('a', 'Nadpis'), self::textInput('b', 'Popisek')];

        $canvas = ['objects' => [
            self::textbox(['left' => 0, 'top' => 0]),
            self::textbox(['left' => 0, 'top' => 500, 'visible' => false]),
            self::textbox(['left' => 0, 'top' => 900]),
        ]];

        $decompiled = self::decompile($canvas, $textInputs, []);

        // Plan §4.1-3: the hidden textbox is not in inputs[], so it must not
        // shift the binding of everything after it.
        self::assertSame(
            ['nadpis' => 'a', 'popisek' => 'b'],
            $decompiled->inputIdsBySlug,
        );
        self::assertSame([DesignLossCode::ObjectDropped], self::codes($decompiled));
    }

    public function testAVisibleBackgroundBelowTheTopOfTheStackIsReportedAsRestacked(): void
    {
        $canvas = ['objects' => [
            self::image(['left' => 0, 'top' => 0, 'assetPath' => 'gallery/logo.png']),
            self::image(['isBackground' => true, 'left' => 0, 'top' => 0, 'assetPath' => 'gallery/bg.png']),
        ]];

        $decompiled = self::decompile($canvas, [], [], self::context());

        self::assertSame([DesignLossCode::ObjectRestacked], self::codes($decompiled));
        self::assertSame('background', $decompiled->document->elements[0]->id, 'The background must lead the document, since the compiler pins it to stack index 0.');
    }

    /**
     * A colour background LAYER (an `isBackground` Rect over the canvas) reads
     * back as the `background` element with its `fill`, leads the document,
     * and survives compile → decompile → compile byte-for-byte.
     */
    public function testAColourBackgroundLayerRoundTripsAsABackgroundElementWithAFill(): void
    {
        $design = DslParser::parse([
            'canvas' => ['width' => self::CANVAS, 'height' => self::CANVAS],
            'elements' => [
                ['kind' => 'text', 'id' => 'nadpis', 'text' => 'Ahoj', 'font' => 'Rubik (Rubik Bold)', 'size' => 40, 'x' => 80, 'y' => 80, 'width' => 600],
                ['kind' => 'background', 'id' => 'pozadi', 'fill' => '#eef8fc'],
            ],
        ]);
        $context = CanvasComparison::compilationContext($design, []);
        $compiled = (new DesignCompiler(new BackgroundLayer()))->compile($design, $context, DesignIdentity::fresh());

        // A stored layer the editor moved below another object is still found.
        $decompiled = self::decompile($compiled->canvas, $compiled->textInputs, $compiled->imageInputs);

        self::assertSame([], $decompiled->losses, 'A colour background has a DSL word; nothing is lost.');

        $background = $decompiled->document->backgroundElement();
        self::assertNotNull($background);
        self::assertSame($decompiled->document->elements[0], $background);
        self::assertNull($background->assetId);
        self::assertSame('#eef8fc', $background->fill);

        $recompiled = (new DesignCompiler(new BackgroundLayer()))->compile($decompiled->document, $context, $decompiled->identity());
        self::assertSame($compiled->objects()[0], $recompiled->objects()[0]);
    }

    public function testAColourBackgroundLayerMovedOffTheBleedBoxIsReportedAsSnappingBack(): void
    {
        $canvas = ['objects' => [
            ['type' => 'Rect', 'shapeKind' => 'rectangle', 'isBackground' => true, 'editorLocked' => true, 'left' => 100, 'top' => 0, 'width' => 500, 'height' => 500, 'scaleX' => 1, 'scaleY' => 1, 'fill' => '#ff0000'],
        ]];

        $decompiled = self::decompile($canvas, [], []);

        self::assertSame([DesignLossCode::TransformDropped], self::codes($decompiled));
        self::assertSame('#ff0000', $decompiled->document->backgroundElement()?->fill);
    }

    public function testTransformsAndPaintingTheDslCannotCarryAreReported(): void
    {
        $canvas = ['objects' => [
            self::textbox([
                'angle' => 12,
                'styles' => [['start' => 0, 'end' => 3, 'style' => ['fill' => '#ff0000']]],
                'underline' => true,
                'charSpacing' => 4000,
                'fill' => ['type' => 'linear'],
            ]),
            self::image(['flipY' => true, 'cropX' => 20, 'filters' => ['grayscale'], 'shadow' => ['color' => '#000000'], 'editorLocked' => true]),
        ]];

        $decompiled = self::decompile($canvas, [], []);

        self::assertSame(
            [DesignLossCode::StyleDropped, DesignLossCode::TransformDropped],
            self::codes($decompiled),
        );
        self::assertGreaterThanOrEqual(8, count($decompiled->losses), 'Each unrepresentable property gets its own sentence.');
        self::assertSame('#000000', $decompiled->document->textElements()[0]->color, 'A gradient fill degrades to the default colour.');
    }

    public function testTheListAndChecklistInputStackIsReportedRatherThanQuietlyDisabled(): void
    {
        $canvas = ['objects' => [self::textbox([]), self::textbox([])]];

        $decompiled = self::decompile($canvas, [
            new EditorTextInput('a', 'Odrážky', null, false, false, null, false, richText: true, lists: true),
            new EditorTextInput('b', 'Seznam', null, false, false, 'Nápověda', false, richText: true, lists: true, listCheckboxes: true, checklist: true),
        ], []);

        self::assertSame([DesignLossCode::InputFeatureDropped], self::codes($decompiled));

        $messages = implode("\n", array_map(static fn (DesignLoss $loss): string => $loss->message, $decompiled->losses));
        self::assertStringContainsString('bulleted and numbered lists', $messages);
        self::assertStringContainsString('CHECKLIST component', $messages);
        self::assertStringContainsString('description', $messages);
    }

    public function testALegacyCanvasModeBackgroundIsReportedAsNonDestructive(): void
    {
        $canvas = ['objects' => [self::textbox([])]];

        $decompiled = $this->decompiler()->decompile(
            $canvas,
            [],
            [],
            self::CANVAS,
            self::CANVAS,
            BackgroundMode::Canvas,
            DecompilationContext::empty(),
        );

        self::assertSame([DesignLossCode::CanvasFeatureDropped], self::codes($decompiled));
        self::assertFalse($decompiled->losses[0]->destructive, 'A canvas-level background survives a set_design untouched — it lives on the variant row.');
        self::assertSame([], $decompiled->destructiveLosses());
    }

    public function testAPictureThatIsNotAGalleryRowIsReportedAsUnnameable(): void
    {
        $canvas = ['objects' => [
            self::image(['isBackground' => true, 'assetPath' => 'custom-templates/019f/background-123.png']),
        ]];

        $decompiled = self::decompile($canvas, [], []);

        self::assertSame([DesignLossCode::AssetUnresolved], self::codes($decompiled));
        self::assertStringContainsString('NO background', $decompiled->losses[0]->message);
    }

    /**
     * The compiler refuses a fillable background with no picture (there would
     * be no object to carry the flag). A decompiler that emitted one anyway
     * would hand the agent a document that cannot compile.
     */
    public function testAFillableBackgroundWhosePictureIsUnnameableLosesItsFillableFlag(): void
    {
        $canvas = ['objects' => [
            self::image(['isBackground' => true, 'imagePlaceholder' => true, 'assetPath' => 'custom-templates/019f/bg.png']),
        ]];

        $decompiled = self::decompile($canvas, [], []);
        $element = $decompiled->document->backgroundElement();

        self::assertNotNull($element);
        self::assertNull($element->assetId);
        self::assertFalse($element->fillable);
    }

    // -----------------------------------------------------------------
    // containers
    // -----------------------------------------------------------------

    public function testContainerMembershipIsTranslatedToSlugsAndSanitizedToWhatTheParserAccepts(): void
    {
        $textInputs = [self::textInput('t1', 'Nadpis'), self::textInput('t2', 'Popisek')];
        $imageInputs = [self::imageInput('img', 'Foto')];

        $canvas = [
            'objects' => [
                self::textbox(['top' => 0]),
                self::textbox(['top' => 100]),
                self::image(['inputId' => 'img', 'imagePlaceholder' => true, 'top' => 200]),
            ],
            'containers' => [
                // A fillable image slot flows in a container since 2026-11
                // (plan P2a) — it survives the round trip like a text.
                ['id' => 'body', 'maxHeight' => 400, 'memberInputIds' => ['t1', 't2', 'img']],
                // Left with one member once the unknown one is dropped.
                ['id' => 'stray', 'maxHeight' => 200, 'memberInputIds' => ['t1', 'nobody']],
            ],
        ];

        $decompiled = self::decompile($canvas, $textInputs, $imageInputs);
        $containers = $decompiled->document->containerElements();

        self::assertCount(1, $containers);
        self::assertSame('body', $containers[0]->id);
        self::assertSame(['nadpis', 'popisek', 'foto'], $containers[0]->memberIds);
        self::assertSame([DesignLossCode::InputFeatureDropped], self::codes($decompiled));

        // And the whole document must still parse — a container the parser
        // rejects would turn a lossy design into a broken tool response.
        self::assertSame(
            $decompiled->document->toArray(),
            DslParser::parse($decompiled->document->toArray())->toArray(),
        );
    }

    public function testARepeatableSingleTextRowKeepsItsLimits(): void
    {
        $canvas = [
            'objects' => [self::textbox(['top' => 0]), self::textbox(['top' => 100])],
            'containers' => [
                ['id' => 'list', 'maxHeight' => 400, 'memberInputIds' => [], 'memberContainerIds' => ['row']],
                ['id' => 'row', 'maxHeight' => 400, 'memberInputIds' => ['t1'], 'repeat' => ['max' => 5, 'min' => 1, 'default' => 3]],
            ],
        ];

        $decompiled = self::decompile($canvas, [self::textInput('t1', 'Střelec'), self::textInput('t2', 'Popisek')], []);
        $byId = [];
        foreach ($decompiled->document->containerElements() as $container) {
            $byId[$container->id] = $container;
        }

        self::assertSame(['list', 'row'], array_keys($byId), 'the one-member row and its list parent survive');
        self::assertSame(['max' => 5, 'min' => 1, 'default' => 3], $byId['row']->repeat?->toArray());
        self::assertNull($byId['list']->repeat);
        self::assertSame([], $decompiled->losses);
    }

    /**
     * "Navázat pod": a single-text footer attached below a list root that
     * holds only its single-text row — both one-member ends survive, the
     * link reads back as `follows: {container, gap}` with the gap explicit,
     * and compiling the document again gives the same containers.
     */
    public function testAFollowsLinkRoundTripsThroughTheDsl(): void
    {
        $canvas = [
            'objects' => [self::textbox(['top' => 0]), self::textbox(['top' => 300])],
            'containers' => [
                ['id' => 'list', 'maxHeight' => 250, 'memberInputIds' => [], 'memberContainerIds' => ['row'], 'gap' => 20],
                ['id' => 'row', 'maxHeight' => 250, 'memberInputIds' => ['t1'], 'memberContainerIds' => [], 'repeat' => ['max' => 5, 'min' => 1, 'default' => 2]],
                ['id' => 'footer', 'maxHeight' => 100, 'memberInputIds' => ['t2'], 'memberContainerIds' => [], 'follows' => ['containerId' => 'list', 'gap' => 15]],
            ],
        ];

        $decompiled = self::decompile($canvas, [self::textInput('t1', 'Výsledek'), self::textInput('t2', 'Patička')], []);
        $byId = [];
        foreach ($decompiled->document->containerElements() as $container) {
            $byId[$container->id] = $container;
        }

        self::assertSame(['list', 'row', 'footer'], array_keys($byId));
        self::assertSame(['container' => 'list', 'gap' => 15.0], $byId['footer']->follows?->toArray());
        self::assertNull($byId['list']->follows);
        self::assertSame([], $decompiled->losses);

        // The document parses (the single-text footer is a link end) …
        $document = DslParser::parse($decompiled->document->toArray());
        self::assertSame($decompiled->document->toArray(), $document->toArray());

        // … and compiles back to the same definitions.
        $compiled = (new DesignCompiler(new BackgroundLayer()))->compile(
            $document,
            CanvasComparison::compilationContext($document, []),
            $decompiled->identity(),
        );
        $compiledById = array_column($compiled->canvas['containers'], null, 'id');
        self::assertSame(['containerId' => 'list', 'gap' => 15.0], $compiledById['footer']['follows'] ?? null);
        self::assertArrayNotHasKey('follows', $compiledById['list']);
        self::assertSame(
            ['footer' => 'list'],
            \WBoost\Web\Value\CanvasContainer::validFollowLinks(\WBoost\Web\Value\CanvasContainer::collectionFromCanvas($compiled->canvas)),
        );
    }

    public function testAContainerMinHeightRoundTrips(): void
    {
        $canvas = [
            'objects' => [self::textbox(['top' => 0]), self::textbox(['top' => 100])],
            'containers' => [
                ['id' => 'box', 'maxHeight' => 400, 'memberInputIds' => ['t1', 't2'], 'memberContainerIds' => [], 'minHeight' => 250],
            ],
        ];

        $decompiled = self::decompile($canvas, [self::textInput('t1', 'A'), self::textInput('t2', 'B')], []);
        $box = $decompiled->document->containerElements()[0];
        self::assertSame(250.0, $box->minHeight);
        self::assertSame([], $decompiled->losses);

        $document = DslParser::parse($decompiled->document->toArray());
        $compiled = (new DesignCompiler(new BackgroundLayer()))->compile(
            $document,
            CanvasComparison::compilationContext($document, []),
            $decompiled->identity(),
        );
        self::assertSame(250.0, $compiled->canvas['containers'][0]['minHeight'] ?? null);
    }

    public function testAFollowsTargetWithARemappedIdFollowsItsNewSlug(): void
    {
        $canvas = [
            'objects' => [self::textbox(['top' => 0]), self::textbox(['top' => 100]), self::textbox(['top' => 300]), self::textbox(['top' => 400])],
            'containers' => [
                ['id' => 'Horní blok', 'maxHeight' => 250, 'memberInputIds' => ['t1', 't2'], 'memberContainerIds' => []],
                ['id' => 'dole', 'maxHeight' => 250, 'memberInputIds' => ['t3', 't4'], 'memberContainerIds' => [], 'follows' => ['containerId' => 'Horní blok', 'gap' => 0]],
            ],
        ];

        $decompiled = self::decompile($canvas, [self::textInput('t1', 'A'), self::textInput('t2', 'B'), self::textInput('t3', 'C'), self::textInput('t4', 'D')], []);
        $byId = [];
        foreach ($decompiled->document->containerElements() as $container) {
            $byId[$container->id] = $container;
        }

        self::assertCount(2, $byId);
        $topSlug = array_key_first($byId);
        self::assertNotSame('Horní blok', $topSlug);
        self::assertSame(['container' => $topSlug, 'gap' => 0.0], $byId['dole']->follows?->toArray());
    }

    public function testAMergedRowDecompilesItsLegacySlots(): void
    {
        $slots = [['t1' => 'old-scorer-2'], ['t1' => 'old-scorer-3']];
        $canvas = [
            'objects' => [self::textbox(['top' => 0]), self::textbox(['top' => 100])],
            'containers' => [
                ['id' => 'list', 'maxHeight' => 400, 'memberInputIds' => [], 'memberContainerIds' => ['row']],
                ['id' => 'row', 'maxHeight' => 400, 'memberInputIds' => ['t1'], 'repeat' => ['max' => 5, 'min' => 1, 'default' => 3, 'slots' => $slots]],
            ],
        ];

        $decompiled = self::decompile($canvas, [self::textInput('t1', 'Střelec'), self::textInput('t2', 'Popisek')], []);
        $row = null;
        foreach ($decompiled->document->containerElements() as $container) {
            if ($container->id === 'row') {
                $row = $container;
            }
        }

        self::assertNotNull($row);
        self::assertSame($slots, $row->repeat?->slots);
        self::assertSame(['max' => 5, 'min' => 1, 'default' => 3, 'slots' => $slots], $row->toArray()['repeat'] ?? null, 'get_design hands the agent the slots to send back');
        self::assertSame([], $decompiled->losses);
    }

    public function testAHidableContainerKeepsItsFlagAndLabel(): void
    {
        $canvas = [
            'objects' => [self::textbox(['top' => 0]), self::textbox(['top' => 100])],
            'containers' => [
                ['id' => 'bubble', 'maxHeight' => 400, 'memberInputIds' => ['t1', 't2'], 'hidable' => true, 'name' => 'Bublina'],
            ],
        ];

        $decompiled = self::decompile($canvas, [self::textInput('t1', 'Nadpis'), self::textInput('t2', 'Popisek')], []);
        $container = $decompiled->document->containerElements()[0];

        self::assertTrue($container->hidable);
        self::assertSame('Bublina', $container->name);
        self::assertSame([], $decompiled->losses);
    }

    public function testUserMoveReadsBackOnElementsAndContainersButNotOnAPlaceholder(): void
    {
        $move = ['vertical' => true, 'horizontal' => false, 'maxUp' => 120.0, 'maxDown' => 0.0, 'maxLeft' => null, 'maxRight' => null];
        $canvas = [
            'objects' => [
                self::textbox(['top' => 0, 'userMove' => $move]),
                self::textbox(['top' => 100]),
                self::image(['left' => 0, 'top' => 600, 'width' => 200, 'height' => 100, 'assetPath' => 'gallery/logo.png', 'userMove' => ['horizontal' => true]]),
                self::image(['inputId' => 'slot', 'imagePlaceholder' => true, 'top' => 800, 'assetPath' => 'gallery/pic.png', 'userMove' => $move]),
            ],
            'containers' => [
                ['id' => 'body', 'maxHeight' => 400, 'memberInputIds' => ['t1', 't2'], 'userMove' => $move],
            ],
        ];

        $decompiled = self::decompile($canvas, [self::textInput('t1', 'Nadpis'), self::textInput('t2', 'Popisek')], [self::imageInput('slot', 'Foto')], self::context());

        self::assertSame($move, $decompiled->document->textElements()[0]->userMove?->toArray());
        self::assertNull($decompiled->document->textElements()[1]->userMove);
        $images = $decompiled->document->imageElements();
        self::assertTrue($images[0]->userMove?->horizontal);
        self::assertNull($images[1]->userMove, 'a placeholder frame never moves');
        self::assertSame($move, $decompiled->document->containerElements()[0]->userMove?->toArray());
        $movePaths = array_values(array_filter(
            array_map(static fn (DesignLoss $loss): string => $loss->path, $decompiled->losses),
            static fn (string $path): bool => str_ends_with($path, '.userMove'),
        ));
        self::assertCount(1, $movePaths, 'only the placeholder\'s inert flag is reported');
    }

    // -----------------------------------------------------------------
    // fit rules (the compiler's, inverted)
    // -----------------------------------------------------------------

    public function testAPlaceholderReportsItsFrameAndADecorativeImageItsDisplayedBox(): void
    {
        $canvas = ['objects' => [
            // Placeholder: the frame IS the slot, whatever the picture's ratio.
            self::image([
                'inputId' => 'slot', 'imagePlaceholder' => true,
                'left' => 100, 'top' => 100, 'width' => 800, 'height' => 600,
                'scaleX' => 0.5, 'scaleY' => 0.25, 'assetPath' => 'gallery/pic.png',
            ]),
            // Decorative: uniformly scaled, so its displayed box already has
            // the picture's ratio and contain-fitting it again is the identity.
            self::image([
                'left' => 0, 'top' => 0, 'width' => 400, 'height' => 200,
                'scaleX' => 0.5, 'scaleY' => 0.5, 'assetPath' => 'gallery/logo.png',
            ]),
        ]];

        $decompiled = self::decompile($canvas, [], [self::imageInput('slot', 'Foto')], self::context());
        $images = $decompiled->document->imageElements();

        self::assertSame([100.0, 100.0, 400.0, 150.0], self::coordinates($images[0]->placement));
        self::assertSame([0.0, 0.0, 200.0, 100.0], self::coordinates($images[1]->placement));
        self::assertSame([], $decompiled->losses);
    }

    public function testANonUniformlyStretchedDecorativeImageIsReported(): void
    {
        $canvas = ['objects' => [
            self::image(['left' => 0, 'top' => 0, 'width' => 400, 'height' => 200, 'scaleX' => 1, 'scaleY' => 2, 'assetPath' => 'gallery/logo.png']),
        ]];

        $decompiled = self::decompile($canvas, [], [], self::context());

        self::assertSame([DesignLossCode::TransformDropped], self::codes($decompiled));
        self::assertStringContainsString('contain-fits', $decompiled->losses[0]->message);
    }

    public function testADecorativeImagesHorizontalMirrorRoundTripsButAPlaceholdersIsReported(): void
    {
        $canvas = ['objects' => [
            self::image(['flipX' => true, 'assetPath' => 'gallery/logo.png']),
            self::image(['inputId' => 'slot', 'imagePlaceholder' => true, 'flipX' => true, 'assetPath' => 'gallery/pic.png']),
        ]];

        $decompiled = self::decompile($canvas, [], [self::imageInput('slot', 'Foto')], self::context());
        $images = $decompiled->document->imageElements();

        self::assertTrue($images[0]->mirror, 'The editor\'s "Zrcadlit vodorovně" must survive an MCP round-trip.');
        self::assertFalse($images[1]->mirror);
        self::assertSame([DesignLossCode::TransformDropped], self::codes($decompiled));
        self::assertCount(1, $decompiled->losses);
        self::assertStringContainsString('elements[1]', $decompiled->losses[0]->path);
    }

    public function testADecorativeImageKeepsItsDesignerNameThroughAnOptedOutInputBlock(): void
    {
        $canvas = ['objects' => [
            self::image(['name' => 'Logo', 'assetPath' => 'gallery/logo.png']),
        ]];

        $element = self::decompile($canvas, [], [], self::context())->document->imageElements()[0];

        self::assertNotNull($element->input);
        self::assertSame('Logo', $element->input->name);
        self::assertFalse($element->input->placeholder, 'Naming a decorative image must not make it fillable.');
    }

    // -----------------------------------------------------------------
    // defaults
    // -----------------------------------------------------------------

    /**
     * A canvas that omits a text property renders with Fabric's default, so
     * emitting that default reproduces the canvas exactly and nothing is lost.
     * (The font then fails at COMPILE time, with the project's face list
     * attached — plan §4.2-10 — which is the message worth giving.)
     */
    public function testLetterSpacingReadsBackAsTheDslsOwnKeyWithoutALoss(): void
    {
        $canvas = ['objects' => [self::textbox(['charSpacing' => 40])]];

        $decompiled = self::decompile($canvas, [], []);
        $element = $decompiled->document->textElements()[0];

        self::assertSame(40.0, $element->letterSpacing);
        self::assertSame(40.0, $element->toArray()['letterSpacing']);
        self::assertSame([], $decompiled->losses);
        // and a text without tracking does not grow a key
        self::assertArrayNotHasKey('letterSpacing', self::decompile(['objects' => [self::textbox([])]], [], [])->document->textElements()[0]->toArray());
    }

    public function testATextBackgroundReadsBackAsTheDslsBackgroundBlock(): void
    {
        $canvas = ['objects' => [self::textbox(['textBackground' => [
            'fill' => '#285e58',
            'padding' => ['top' => 8, 'right' => 8, 'bottom' => 8, 'left' => 8],
            'widthMode' => 'line',
            'gap' => 3,
            'fixedHeight' => null,
            'userColor' => ['colors' => ['#ffd400'], 'free' => true],
        ]])]];

        $decompiled = self::decompile($canvas, [], []);
        $element = $decompiled->document->textElements()[0];

        self::assertSame([
            'fill' => '#285e58',
            'padding' => 8.0,
            'width' => 'line',
            'gap' => 3.0,
            'userColor' => ['colors' => ['#ffd400'], 'free' => true],
        ], $element->toArray()['background']);
        self::assertSame([], $decompiled->losses);
        self::assertArrayNotHasKey('background', self::decompile(['objects' => [self::textbox([])]], [], [])->document->textElements()[0]->toArray());
    }

    public function testMissingTextPropertiesDecompileToFabricsOwnDefaults(): void
    {
        $canvas = ['objects' => [['type' => 'Textbox', 'left' => 0, 'top' => 0, 'width' => 400]]];

        $decompiled = self::decompile($canvas, [], []);
        $element = $decompiled->document->textElements()[0];

        self::assertSame('Times New Roman', $element->font);
        self::assertSame(40.0, $element->size);
        self::assertSame(TextElement::DEFAULT_COLOR, $element->color);
        self::assertSame(TextElement::DEFAULT_LINE_HEIGHT, $element->lineHeight);
        self::assertSame(0.0, $element->letterSpacing);
        self::assertSame('', $element->text);
        self::assertSame([], $decompiled->losses);
    }

    public function testFabricRgbColoursAreNormalizedToTheDslsHexNotation(): void
    {
        $canvas = ['objects' => [
            self::textbox(['fill' => 'rgb(200,16,46)']),
            self::textbox(['fill' => 'rgba(0,78,124,1)']),
            self::textbox(['fill' => 'rgba(0,0,0,0.5)']),
        ]];

        $decompiled = self::decompile($canvas, [], []);
        $elements = $decompiled->document->textElements();

        self::assertSame('#c8102e', $elements[0]->color);
        self::assertSame('#004e7c', $elements[1]->color);
        self::assertSame('#000000', $elements[2]->color, 'The DSL has no alpha; a translucent fill degrades and is reported.');
        self::assertSame([DesignLossCode::StyleDropped], self::codes($decompiled));
    }

    // -----------------------------------------------------------------
    // helpers
    // -----------------------------------------------------------------

    private function decompiler(): DesignDecompiler
    {
        return new DesignDecompiler();
    }

    /**
     * Resolve a placement the way the compiler will — semantic or absolute,
     * the caller should not have to care which the decompiler chose.
     */
    private static function rect(Placement $placement): Rect
    {
        return GridResolver::resolvePlacement($placement, new CanvasSpec(self::CANVAS, self::CANVAS));
    }

    /**
     * @return array{float, float, float, null|float}
     */
    private static function coordinates(Placement $placement): array
    {
        $rect = self::rect($placement);

        return [$rect->x, $rect->y, $rect->width, $rect->height];
    }

    /**
     * @param array<array-key, mixed> $canvas
     * @param list<EditorTextInput> $textInputs
     * @param list<EditorImageInput> $imageInputs
     */
    private static function decompile(
        array $canvas,
        array $textInputs,
        array $imageInputs,
        null|DecompilationContext $context = null,
    ): DecompiledDesign {
        return (new DesignDecompiler())->decompile(
            $canvas,
            $textInputs,
            $imageInputs,
            self::CANVAS,
            self::CANVAS,
            BackgroundMode::Layer,
            $context ?? DecompilationContext::empty(),
        );
    }

    /**
     * Two gallery pictures, both 400 x 200 — enough for the fit inversions and
     * for the background cover check.
     */
    private static function context(): DecompilationContext
    {
        return new DecompilationContext([
            'gallery/logo.png' => new DesignAsset('44444444-4444-4444-8444-444444444444', 'gallery/logo.png', 'https://example.invalid/gallery/logo.png', 400, 200),
            'gallery/pic.png' => new DesignAsset('55555555-5555-4555-8555-555555555555', 'gallery/pic.png', 'https://example.invalid/gallery/pic.png', 800, 600),
            'gallery/bg.png' => new DesignAsset('66666666-6666-4666-8666-666666666666', 'gallery/bg.png', 'https://example.invalid/gallery/bg.png', self::CANVAS, self::CANVAS),
        ]);
    }

    /**
     * @return list<DesignLossCode>
     */
    private static function codes(DecompiledDesign $decompiled): array
    {
        /** @var array<string, DesignLossCode> $codes */
        $codes = [];

        foreach ($decompiled->losses as $loss) {
            $codes[$loss->code->value] = $loss->code;
        }

        ksort($codes);

        return array_values($codes);
    }

    /**
     * @param array<string, mixed> $overrides
     * @return array<string, mixed>
     */
    private static function textbox(array $overrides): array
    {
        return $overrides + [
            'type' => 'Textbox',
            'left' => 0.0,
            'top' => 0.0,
            'width' => 400.0,
            'fontSize' => 24.0,
            'fontFamily' => 'Rubik (Rubik Bold)',
            'fill' => '#111111',
            'textAlign' => 'left',
            'lineHeight' => 1.16,
            'text' => 'Stand-in',
        ];
    }

    /**
     * @param array<string, mixed> $overrides
     * @return array<string, mixed>
     */
    private static function image(array $overrides): array
    {
        return $overrides + [
            'type' => 'Image',
            'left' => 0.0,
            'top' => 0.0,
            'width' => 400.0,
            'height' => 200.0,
            'scaleX' => 1.0,
            'scaleY' => 1.0,
        ];
    }

    private static function textInput(string $inputId, null|string $name): EditorTextInput
    {
        return new EditorTextInput($inputId, $name, null, false, false, null, false);
    }

    private static function imageInput(string $inputId, null|string $name): EditorImageInput
    {
        return new EditorImageInput($inputId, $name, null, true, true, false, false, []);
    }
}
