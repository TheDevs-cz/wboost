<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Golden;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Process\ExecutableFinder;
use Symfony\Component\Process\Process;
use WBoost\Web\Value\CanvasContainer;

/**
 * The editor's container button (create / add to an existing container /
 * nest), images-only containers and "scale the whole container": the real JS
 * modules through node, results fed to the server's collection rules.
 *
 * @covers \WBoost\Web\Value\CanvasContainer
 */
final class ContainerMembershipTest extends TestCase
{
    private const array CONTAINERS = [
        ['id' => 'root', 'maxHeight' => 400, 'memberInputIds' => ['t1'], 'memberContainerIds' => ['a', 'b']],
        ['id' => 'a', 'maxHeight' => 100, 'memberInputIds' => ['a1', 'a2'], 'memberContainerIds' => []],
        ['id' => 'b', 'maxHeight' => 100, 'memberInputIds' => ['b1', 'b2'], 'memberContainerIds' => []],
        ['id' => 'other', 'maxHeight' => 100, 'memberInputIds' => ['o1', 'o2'], 'memberContainerIds' => []],
    ];

    /**
     * @param list<string> $ids `free*` = in no container, `bg` = the background
     */
    #[DataProvider('selections')]
    public function testWhatTheButtonDoes(array $ids, string $mode, null|string $target): void
    {
        $out = $this->run_(['op' => 'classify', 'containers' => self::CONTAINERS, 'selection' => array_map(
            static fn (string $id): array => ['inputId' => $id, 'candidate' => $id !== 'bg'],
            $ids,
        )]);

        self::assertSame($mode, $out['mode']);
        self::assertSame($target, $out['targetId'] ?? null);
    }

    /**
     * @return iterable<string, array{list<string>, string, null|string}>
     */
    public static function selections(): iterable
    {
        yield 'two icons, no text' => [['free1', 'free2'], 'create', null];
        yield 'one free element' => [['free1'], 'none', null];
        yield 'icons + one nested member' => [['free1', 'free2', 'a1'], 'add', 'a'];
        yield 'icons + members of two siblings' => [['free1', 'a1', 'b1'], 'add', 'root'];
        yield 'icon + the whole tree' => [['free1', 't1', 'a1', 'a2', 'b1', 'b2'], 'add', 'root'];
        yield 'two top-level containers' => [['a1', 'o1'], 'nest', null];
        yield 'two containers + a free element' => [['a1', 'o1', 'free1'], 'nest', null];
        yield 'members only' => [['a1', 'a2'], 'none', null];
        yield 'with the background' => [['free1', 'free2', 'bg'], 'none', null];
    }

    public function testAddedElementsSurviveTheSaveRules(): void
    {
        $out = $this->run_(['op' => 'add', 'containers' => self::CONTAINERS, 'targetId' => 'a', 'inputIds' => ['ig', 'fb', 'b1']]);

        self::assertTrue($out['ok']);
        self::assertIsArray($out['containers']);
        $a = CanvasContainer::findById(CanvasContainer::collectionFromCanvas([
            'containers' => $out['containers'],
            'objects' => array_map(static fn (string $id): array => ['type' => 'Image', 'inputId' => $id], ['t1', 'a1', 'a2', 'b1', 'b2', 'o1', 'o2', 'ig', 'fb']),
        ]), 'a');
        self::assertNotNull($a);
        // `b1` already belongs to a sibling: an element has ONE container.
        self::assertSame(['a1', 'a2', 'ig', 'fb'], $a->memberInputIds);
    }

    public function testScalingKeepsTheLook(): void
    {
        $out = $this->run_([
            'op' => 'scale', 'ratio' => 1.5, 'anchor' => ['left' => 100, 'top' => 200],
            'containers' => [
                ['id' => 'root', 'maxHeight' => 300, 'gap' => 10, 'spaceAfter' => 40, 'minHeight' => 100],
                ['id' => 'child', 'maxHeight' => 50, 'spaceAfter' => 8],
            ],
            'objects' => [
                ['type' => 'textbox', 'left' => 100, 'top' => 200, 'width' => 300, 'scaleX' => 1, 'scaleY' => 1, 'fontSize' => 37, 'strokeWidth' => 0, 'listIndent' => 20, 'textBackground' => ['gap' => 4]],
                ['type' => 'image', 'left' => 140, 'top' => 260, 'width' => 73, 'scaleX' => 0.5, 'scaleY' => 0.5, 'strokeWidth' => 0, 'frameRadius' => 12, 'shadow' => ['blur' => 6]],
                ['type' => 'rect', 'left' => 100, 'top' => 300, 'width' => 80, 'scaleX' => 1, 'scaleY' => 2, 'strokeWidth' => 4, 'strokeDashArray' => [12, 8]],
            ],
        ]);

        self::assertEquals([
            ['left' => 100, 'top' => 200, 'fontSize' => 55.5, 'width' => 450, 'listIndent' => 30, 'textBackground' => ['gap' => 6]],
            ['left' => 160, 'top' => 290, 'scaleX' => 0.75, 'scaleY' => 0.75, 'shadow' => ['blur' => 9], 'frameRadius' => 18],
            ['left' => 100, 'top' => 350, 'scaleX' => 1.5, 'scaleY' => 3, 'strokeWidth' => 6, 'strokeDashArray' => [18, 12]],
        ], $out['objects']);
        // The scaled block's own clearance lies outside it and stays.
        self::assertEquals([
            ['id' => 'root', 'props' => ['maxHeight' => 450, 'gap' => 15, 'minHeight' => 150]],
            ['id' => 'child', 'props' => ['maxHeight' => 75, 'spaceAfter' => 12]],
        ], $out['definitions']);
    }

    /**
     * @param array<string, mixed> $input
     *
     * @return array<string, mixed>
     */
    private function run_(array $input): array
    {
        $node = (new ExecutableFinder())->find('node');
        if ($node === null) {
            self::markTestSkipped('node is not available');
        }
        $root = dirname(__DIR__, 2);
        $process = new Process([$node, $root . '/tests/Fixtures/containers/container-membership-harness.cjs']);
        $process->setInput(json_encode(['dir' => $root . '/assets/controllers'] + $input, JSON_THROW_ON_ERROR));
        $process->mustRun();

        /** @var array<string, mixed> $decoded */
        $decoded = json_decode($process->getOutput(), true, flags: JSON_THROW_ON_ERROR);

        return $decoded;
    }
}
