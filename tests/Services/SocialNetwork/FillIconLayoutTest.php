<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Services\SocialNetwork;

use PHPUnit\Framework\Attributes\CoversNothing;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Process\ExecutableFinder;
use Symfony\Component\Process\Process;

/**
 * No icon of the fill overlay may cover another one — the REAL client module
 * (assets/controllers/fill_icon_layout.js) run in node. Reported 2026-12-11:
 * a full-canvas photo and the recolourable gradient over it hung their icons
 * on the same corner, so the photo's was unreachable.
 *
 * @phpstan-type Rect array{x: float, y: float, width: float, height: float}
 * @phpstan-type Item array{rect: Rect, box: Rect, area: float}
 */
#[CoversNothing]
final class FillIconLayoutTest extends TestCase
{
    private const array BOUNDS = ['width' => 314.0, 'height' => 392.0];

    public function testThePhotoUnderAGradientGetsItsIconNextToTheGradients(): void
    {
        $photo = $this->item(284, 4, 0, 0, 314, 392);
        $gradient = $this->item(283.9, 4, 0.2, 0, 313.7, 253);

        [$photoShift, $gradientShift] = $this->place([$photo, $gradient]);

        self::assertSame([0.0, 0.0], $gradientShift, 'the smaller element keeps its corner');
        self::assertEqualsWithDelta(-30.1, $photoShift[0], 0.01, 'side by side: one icon + the gap to the left');
        self::assertSame(0.0, $photoShift[1]);
    }

    public function testIconsThatCoverNothingStayWhereTheyAre(): void
    {
        $shifts = $this->place([
            $this->item(100, 100, 20, 111, 95, 40),
            $this->item(127, 100, 60, 111, 82, 40),
            $this->item(200, 300, 120, 311, 95, 40),
        ]);

        self::assertSame([[0.0, 0.0], [0.0, 0.0], [0.0, 0.0]], $shifts);
    }

    public function testAMovedIconNeverPushesAwayOneThatWasFine(): void
    {
        // Big + medium collide; the free spot right next to them is taken by
        // a third, even bigger element whose icon collides with nobody.
        $items = [
            $this->item(200, 4, 10, 0, 205, 200),
            $this->item(200, 4, 100, 0, 115, 100),
            $this->item(170, 4, 0, 0, 190, 390),
        ];
        $shifts = $this->place($items);

        self::assertSame([0.0, 0.0], $shifts[1]);
        self::assertSame([0.0, 0.0], $shifts[2]);
        $this->assertNothingCovered($items, $shifts);
    }

    public function testACrowdOnOneCornerIsSpreadInsideTheArtwork(): void
    {
        $items = [];
        for ($i = 0; $i < 12; $i++) {
            $items[] = $this->item(284, 4, $i, 0, 314 - $i, 392 - $i);
        }
        $chip = ['x' => 250.0, 'y' => 4.0, 'width' => 30.0, 'height' => 20.0];
        $shifts = $this->place($items, [$chip]);

        $this->assertNothingCovered($items, $shifts, [$chip]);
        foreach ($shifts as $i => $shift) {
            $x = $items[$i]['rect']['x'] + $shift[0];
            $y = $items[$i]['rect']['y'] + $shift[1];
            self::assertTrue($x >= 0 && $x + 26 <= 314 && $y >= 0 && $y + 26 <= 392);
        }
    }

    public function testWithNoRoomAtAllItStillAnswers(): void
    {
        $items = array_fill(0, 5, $this->item(0, 0, 0, 0, 30, 30));

        self::assertCount(5, $this->place($items, [], ['width' => 30.0, 'height' => 30.0]));
    }

    /**
     * @return Item
     */
    private function item(float $iconX, float $iconY, float $x, float $y, float $width, float $height): array
    {
        return [
            'rect' => ['x' => $iconX, 'y' => $iconY, 'width' => 26.0, 'height' => 26.0],
            'box' => ['x' => $x, 'y' => $y, 'width' => $width, 'height' => $height],
            'area' => $width * $height,
        ];
    }

    /**
     * @param list<Item> $items
     * @param list<array{float, float}> $shifts
     * @param list<Rect> $obstacles
     */
    private function assertNothingCovered(array $items, array $shifts, array $obstacles = []): void
    {
        $rects = $obstacles;
        foreach ($items as $i => $item) {
            $rect = $item['rect'];
            $rect['x'] += $shifts[$i][0];
            $rect['y'] += $shifts[$i][1];
            $rects[] = $rect;
        }

        foreach ($rects as $i => $a) {
            foreach (array_slice($rects, $i + 1) as $b) {
                self::assertFalse(
                    $a['x'] + $a['width'] > $b['x'] + 0.5 && $b['x'] + $b['width'] > $a['x'] + 0.5
                    && $a['y'] + $a['height'] > $b['y'] + 0.5 && $b['y'] + $b['height'] > $a['y'] + 0.5,
                    'two icons overlap',
                );
            }
        }
    }

    /**
     * @param list<Item> $items
     * @param list<Rect> $obstacles
     * @param array{width: float, height: float} $bounds
     * @return list<array{float, float}>
     */
    private function place(array $items, array $obstacles = [], array $bounds = self::BOUNDS): array
    {
        $node = (new ExecutableFinder())->find('node');
        if ($node === null) {
            self::markTestSkipped('node is not installed');
        }

        $projectDir = dirname(__DIR__, 3);
        $process = new Process([$node, $projectDir . '/tests/Fixtures/fill-icon-layout-harness.cjs']);
        $process->setInput(json_encode([
            'module' => $projectDir . '/assets/controllers/fill_icon_layout.js',
            'items' => $items,
            'bounds' => $bounds,
            'obstacles' => $obstacles,
        ], JSON_THROW_ON_ERROR));
        $process->mustRun();

        /** @var list<array{dx: float|int, dy: float|int}> $result */
        $result = json_decode($process->getOutput(), true, flags: JSON_THROW_ON_ERROR);

        return array_map(static fn (array $shift): array => [(float) $shift['dx'], (float) $shift['dy']], $result);
    }
}
