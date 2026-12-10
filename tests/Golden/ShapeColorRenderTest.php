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
use WBoost\Web\Services\SocialNetwork\ResolveShapeColorOverrides;
use WBoost\Web\Services\SocialNetwork\TextInputObjectBinder;
use WBoost\Web\Services\UploaderHelper;
use WBoost\Web\Tests\DataFixtures\TestDataFixture;
use WBoost\Web\Value\CanvasShapeGradient;
use WBoost\Web\Value\CanvasShapeGradientStop;
use WBoost\Web\Value\ResolvedImageOverrides;
use WBoost\Web\Value\ResolvedInputOverrides;

/**
 * End-to-end proof that a recolourable shape's pick reaches the real Gotenberg
 * pixels: the opened-up rectangle renders in the picked colour (fill AND
 * border for a `both` shape), the decorative neighbour stays as designed.
 *
 * @covers \WBoost\Web\Services\Editor\TemplateVariantImageRenderer
 */
#[Group('gotenberg')]
final class ShapeColorRenderTest extends KernelTestCase
{
    private const string SHAPE_ID = '77777777-7777-4777-8777-777777777777';

    public function testPickedColourRepaintsTheShapeInTheExport(): void
    {
        self::bootKernel();

        $variant = self::getContainer()->get(TemplateVariantRepository::class)
            ->get(Uuid::fromString(TestDataFixture::SOCIAL_NETWORK_TEMPLATE_VARIANT_1_ID));

        $variant->canvas = json_encode([
            'version' => '5.2.4',
            'objects' => [
                ['type' => 'Rect', 'left' => 0, 'top' => 0, 'width' => 400, 'height' => 400, 'fill' => '#ffffff', 'originX' => 'left', 'originY' => 'top'],
                [
                    'type' => 'Rect', 'left' => 40, 'top' => 40, 'width' => 200, 'height' => 200, 'originX' => 'left', 'originY' => 'top',
                    'fill' => '#112233', 'stroke' => '#000000', 'strokeWidth' => 20, 'strokeUniform' => true,
                    'inputId' => self::SHAPE_ID, 'colorChoice' => 'both', 'allowedColors' => ['#e74c3c'],
                ],
                [
                    'type' => 'Rect', 'left' => 300, 'top' => 300, 'width' => 80, 'height' => 80, 'originX' => 'left', 'originY' => 'top',
                    'fill' => '#112233', 'inputId' => '88888888-8888-4888-8888-888888888888',
                ],
            ],
        ], JSON_THROW_ON_ERROR);
        $variant->inputs = [];

        $colors = (new ResolveShapeColorOverrides())->forVariant($variant, [self::SHAPE_ID => '#E74C3C'], lenient: false);
        self::assertSame([self::SHAPE_ID => '#e74c3c'], $colors);

        $png = $this->realRenderer()->renderToBytes(
            $variant,
            (new ResolvedInputOverrides([], []))->withShapeColors($colors),
            ResolvedImageOverrides::none(),
        );

        $image = new Imagick();
        $image->readImageBlob($png);

        self::assertSame('#e74c3c', self::hexAt($image, 140, 140), 'the fill is repainted');
        self::assertSame('#e74c3c', self::hexAt($image, 40, 140), 'the border is repainted too (both)');
        self::assertSame('#112233', self::hexAt($image, 340, 340), 'the decorative shape keeps its colour');
    }

    /**
     * A gradient stop's opacity reaches the real export: a white 0 % → 100 %
     * fade laid over black reads black at the top, mid-grey in the middle and
     * white at the bottom. The alpha rides inside the stop colour
     * (`rgba(…)`, see CanvasShapeGradient::stopColor) — if Fabric ever
     * dropped it, the whole overlay would render solid white.
     */
    public function testATransparentGradientStopFadesOverWhatIsBelow(): void
    {
        self::bootKernel();

        $variant = self::getContainer()->get(TemplateVariantRepository::class)
            ->get(Uuid::fromString(TestDataFixture::SOCIAL_NETWORK_TEMPLATE_VARIANT_1_ID));

        $overlay = new CanvasShapeGradient(CanvasShapeGradient::TYPE_LINEAR, 90.0, [
            CanvasShapeGradientStop::create(0.0, '#ffffff', 0.0),
            CanvasShapeGradientStop::create(1.0, '#ffffff', 1.0),
        ]);

        $variant->canvas = json_encode([
            'version' => '5.2.4',
            'objects' => [
                ['type' => 'Rect', 'left' => 0, 'top' => 0, 'width' => 400, 'height' => 400, 'fill' => '#000000', 'originX' => 'left', 'originY' => 'top'],
                [
                    'type' => 'Rect', 'left' => 0, 'top' => 0, 'width' => 400, 'height' => 400, 'originX' => 'left', 'originY' => 'top',
                    'shapeKind' => 'rectangle', 'fill' => $overlay->toFabric(),
                ],
            ],
        ], JSON_THROW_ON_ERROR);
        $variant->inputs = [];

        $png = $this->realRenderer()->renderToBytes($variant, new ResolvedInputOverrides([], []), ResolvedImageOverrides::none());

        $image = new Imagick();
        $image->readImageBlob($png);

        self::assertLessThan(0x10, self::redAt($image, 200, 2), 'top: fully transparent white, the black shows through');
        self::assertEqualsWithDelta(0x80, self::redAt($image, 200, 200), 0x14, 'middle: half-transparent white over black is grey');
        self::assertGreaterThan(0xf0, self::redAt($image, 200, 397), 'bottom: opaque white');
    }

    /**
     * A recolourable GRADIENT shape (the "Přechod" fade): the pick repaints
     * every stop and each stop keeps its opacity — a red 100 % → 0 % fade
     * over black, recoloured to white, reads white at the top, black at the
     * bottom. Before 2026-12-10 a gradient fill was not offered at all.
     */
    public function testPickedColourRepaintsAGradientFadeKeepingItsTransparency(): void
    {
        self::bootKernel();

        $variant = self::getContainer()->get(TemplateVariantRepository::class)
            ->get(Uuid::fromString(TestDataFixture::SOCIAL_NETWORK_TEMPLATE_VARIANT_1_ID));

        $fade = new CanvasShapeGradient(CanvasShapeGradient::TYPE_LINEAR, 90.0, [
            CanvasShapeGradientStop::create(0.0, '#ff0000', 1.0),
            CanvasShapeGradientStop::create(1.0, '#ff0000', 0.0),
        ]);

        $variant->canvas = json_encode([
            'version' => '5.2.4',
            'objects' => [
                ['type' => 'Rect', 'left' => 0, 'top' => 0, 'width' => 400, 'height' => 400, 'fill' => '#000000', 'originX' => 'left', 'originY' => 'top'],
                [
                    'type' => 'Rect', 'left' => 0, 'top' => 0, 'width' => 400, 'height' => 400, 'originX' => 'left', 'originY' => 'top',
                    'shapeKind' => 'rectangle', 'fill' => $fade->toFabric(), 'strokeWidth' => 0,
                    'inputId' => self::SHAPE_ID, 'colorChoice' => 'both', 'allowedColors' => ['#ffffff'],
                ],
            ],
        ], JSON_THROW_ON_ERROR);
        $variant->inputs = [];

        $colors = (new ResolveShapeColorOverrides())->forVariant($variant, [self::SHAPE_ID => '#ffffff'], lenient: false);
        self::assertSame([self::SHAPE_ID => '#ffffff'], $colors);

        $png = $this->realRenderer()->renderToBytes(
            $variant,
            (new ResolvedInputOverrides([], []))->withShapeColors($colors),
            ResolvedImageOverrides::none(),
        );

        $image = new Imagick();
        $image->readImageBlob($png);

        $top = $image->getImagePixelColor(200, 2)->getColor();
        self::assertGreaterThan(0xf0, $top['b'], 'top: the opaque stop takes the pick (white, not red)');
        self::assertSame($top['r'], $top['b'], 'top: white, no red tint');
        $middle = $image->getImagePixelColor(200, 200)->getColor();
        self::assertSame($middle['r'], $middle['b'], 'middle: half-transparent WHITE over black is grey, no red left');
        self::assertLessThan(0x10, self::redAt($image, 200, 397), 'bottom: the transparent stop stays transparent');
    }

    private static function redAt(Imagick $image, int $x, int $y): int
    {
        return (int) $image->getImagePixelColor($x, $y)->getColor()['r'];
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
            $projectDir . '/assets/fabric/fabric-7.3.1.min.js',
            $projectDir . '/assets/editor/fabric_break_word.js',
            $projectDir . '/assets/editor/container_layout.js',
            $projectDir . '/assets/editor/rich_text_runs.js',
            $projectDir . '/assets/editor/rich_text_blocks.js',
            new TagAwareAdapter(new ArrayAdapter()),
        );
    }
}
