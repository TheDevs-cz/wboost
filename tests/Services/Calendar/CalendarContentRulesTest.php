<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Services\Calendar;

use DateTimeImmutable;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use WBoost\Web\Exceptions\CalendarChangeForbidden;
use WBoost\Web\Exceptions\InvalidCalendarChange;
use WBoost\Web\Services\Calendar\CalendarContentRules;
use WBoost\Web\Value\Calendar\CalendarActor;
use WBoost\Web\Value\Calendar\CalendarContentOp;

/**
 * The content collection registry of docs/calendar/architecture.md §B.6.
 *
 * @covers \WBoost\Web\Services\Calendar\CalendarContentRules
 */
final class CalendarContentRulesTest extends TestCase
{
    private const string ASSET = '0196f000-0000-7000-8000-00000000000a';
    private const int YEAR = 2027;

    /**
     * One valid item per collection — every key of §B.6.
     *
     * @return array<string, array{string, array<string, mixed>}> collection → [id, item]
     */
    private static function validItems(): array
    {
        return [
            'clubs' => ['clubHasici', ['code' => 'SDH', 'name' => 'Sbor dobrovolných hasičů', 'pos' => 0]],
            'events' => ['eventPout1', ['date' => '2027-06-01', 'name' => 'Pouť', 'club' => 'clubHasici', 'icon' => self::ASSET]],
            'names' => ['nameBedrich', ['date' => '2027-03-01', 'name' => 'Bedřich']],
            'wasteKinds' => ['sklo', [
                'builtin' => 'sklo', 'name' => 'Sklo', 'on' => true, 'place' => 'u obchodu', 'mode' => 'rule', 'weekdays' => [0, 3],
                'interval' => '2e', 'from' => '2027-03-01', 'to' => '2027-10-31', 'dates' => ['2027-05-05'], 'pos' => 4,
            ]],
            'wasteExtras' => ['extraBio01', ['kind' => 'bio', 'date' => '2027-06-02']],
            'moonEdits' => ['moonEdit01', ['op' => 'add', 'date' => '2026-12-24', 'phase' => 3]],
            'shiftOps' => ['shiftOp001', [
                'name' => 'Válcovna', 'shifts' => [['letter' => 'R', 'from' => '06:00', 'to' => '14:00'], ['letter' => 'N', 'from' => '22:00', 'to' => '06:00']],
                'crews' => ['A', 'B', 'C', 'D'], 'pos' => 0,
            ]],
            'specialPages' => ['customPage1', [
                'kind' => 'text', 'on' => true, 'layout' => 0, 'position' => 'back', 'nextYear' => false, 'name' => 'Slovo starosty',
                'asset' => null, 'text' => "První odstavec\nDruhý odstavec", 'fileName' => 'slovo.docx', 'pos' => 5,
            ]],
            'pagePhotos' => ['w05', ['asset' => self::ASSET, 'zoom' => 1.25, 'px' => 0.5, 'py' => 0]],
            'pageCaptions' => ['pre', ['text' => 'Zima na návsi']],
            'pageImages' => ['sp:customPage1', ['head' => null, 'bg' => self::ASSET]],
            'pageQr' => ['w52', ['asset' => self::ASSET]],
            'pageEffects' => ['w05', [
                'photo' => [['kind' => 'dropShadow', 'on' => true, 'blend' => 'multiply', 'opacity' => 75, 'color' => '#000000', 'angle' => 120, 'distance' => 1.5, 'spread' => 0, 'size' => 3]],
                'logo' => null,
                'head' => null,
                'bg' => [['kind' => 'gradient', 'on' => false, 'blend' => 'normal', 'opacity' => 100, 'type' => 'radial', 'angle' => 90, 'scale' => 100, 'x' => 100, 'y' => 0, 'stops' => [['color' => '#000000', 'opacity' => 70, 'pos' => 0], ['color' => '#000000', 'opacity' => 0, 'pos' => 100]]]],
            ]],
            'pageSetup' => ['cover', ['layout' => 1, 'logo' => 'tc', 'logoSize' => 'l']],
            'pageContent' => ['sp:intro', [
                'heading' => 'Slovo starostky', 'salutation' => 'Milí občané,', 'body' => "První **odstavec**.\n\nDruhý *odstavec*.",
                'signName' => 'Ing. Jana Nováková', 'signRole' => 'starostka obce', 'photo' => ['asset' => self::ASSET, 'zoom' => 1.5, 'px' => 0.25, 'py' => 1],
            ]],
            'pageGroups' => ['groupUrad01', [
                'page' => 'sp:contacts', 'heading' => 'Obecní úřad',
                'lines' => [['label' => 'Telefon', 'value' => '+420 558 733 131'], ['label' => '', 'value' => 'Po a St 7 – 17'], ['label' => '', 'value' => '']],
                'highlight' => false, 'pos' => 0,
            ]],
        ];
    }

    /**
     * Every page key of `pageContent` and `pageSetup` with a valid item.
     *
     * @return array<string, array<string, array<string, mixed>>>
     */
    private static function pageItems(): array
    {
        $photo = ['asset' => self::ASSET, 'zoom' => 1, 'px' => 0.5, 'py' => 0.5];

        return [
            'pageContent' => [
                'cover' => ['title' => 'Kalendář 2027', 'subtitle' => 'Obec Testov', 'note' => 'www.testov.cz', 'photo' => $photo],
                'back' => [
                    'heading' => '', 'footer' => 'Příloha zpravodaje', 'name' => 'Obec Testov', 'address' => "Hlavní 1\n739 85 Testov",
                    'phone' => '+420 558 000 111', 'email' => 'obec@testov.cz', 'web' => 'www.testov.cz', 'imprint' => 'Vydala obec Testov',
                ],
                'sp:intro' => ['heading' => '', 'salutation' => '', 'body' => '', 'signName' => '', 'signRole' => '', 'photo' => null],
                'sp:contacts' => ['heading' => 'Kontakty', 'notesHeading' => 'Poznámky', 'photo' => null],
                'sp:year' => ['heading' => '', 'note' => 'Svátky červeně'],
                'sp:waste' => ['heading' => 'Svoz odpadů', 'note' => 'Přistavujte prosím odpady před dnem svozu.'],
                'sp:notes' => ['heading' => 'Poznámky'],
            ],
            'pageSetup' => [
                'cover' => ['layout' => 3, 'logo' => 'title', 'logoSize' => 's'],
                'back' => ['logo' => false],
                'sp:intro' => ['align' => 'justify'],
                'sp:contacts' => ['clubLegend' => false, 'wasteLegend' => true, 'notes' => true],
            ],
        ];
    }

    public function testEveryContentPageHasItsOwnExactShape(): void
    {
        $items = self::pageItems();

        self::assertSame(CalendarContentRules::CONTENT_PAGE_KEYS, array_keys($items['pageContent']));
        self::assertSame(CalendarContentRules::SETUP_PAGE_KEYS, array_keys($items['pageSetup']));

        foreach ($items as $collection => $pages) {
            foreach ($pages as $key => $item) {
                self::assertSame($item, self::validate(new CalendarContentOp($collection, $key, $item)), $collection . ' ' . $key);
                self::assertInvalid(new CalendarContentOp($collection, $key, [...$item, 'layout2' => 0]), $key . ' + extra key');

                $missing = $item;
                unset($missing[(string) array_key_last($item)]);
                self::assertInvalid(new CalendarContentOp($collection, $key, $missing), $key . ' − last key');

                // The shape of ANOTHER page is not this page's shape.
                foreach ($pages as $otherKey => $other) {
                    if (array_keys($other) !== array_keys($item)) {
                        self::assertInvalid(new CalendarContentOp($collection, $key, $other), $key . ' with the item of ' . $otherKey);
                    }
                }
            }

            // Only the fixed page keys: no week page, no uploaded page, no invented one.
            foreach (['w05', 'pre', 'sp:customPage1', 'sp:image', 'intro', 'cover2'] as $key) {
                self::assertInvalid(new CalendarContentOp($collection, $key, reset($pages) ?: []), $collection . ' ' . $key);
            }
        }

        // Options exist only where a page has some.
        self::assertInvalid(new CalendarContentOp('pageSetup', 'sp:year', ['layout' => 0]), 'sp:year has no options');
        self::assertInvalid(new CalendarContentOp('pageSetup', 'sp:notes', []), 'sp:notes has no options');
    }

    public function testTextsOfAPageAreCleanedAndCapped(): void
    {
        $cover = self::pageItems()['pageContent']['cover'];

        // Control characters go; a one-line field keeps no line break.
        $stored = self::validate(new CalendarContentOp('pageContent', 'cover', [...$cover, 'title' => "Kalen\u{0}dář\n2027\t!", 'photo' => null]));
        self::assertSame('Kalendář 2027 !', $stored['title'] ?? null);

        // The body keeps its paragraphs and its marks — it is plain text, never HTML.
        $intro = self::pageItems()['pageContent']['sp:intro'];
        $body = "Odstavec **tučně**\u{7}\r\n\r\n<b>není</b> HTML & *kurzíva*";
        $stored = self::validate(new CalendarContentOp('pageContent', 'sp:intro', [...$intro, 'body' => $body]));
        self::assertSame("Odstavec **tučně**\r\n\r\n<b>není</b> HTML & *kurzíva*", $stored['body'] ?? null);

        self::assertNotNull(self::validate(new CalendarContentOp('pageContent', 'sp:intro', [...$intro, 'body' => str_repeat('ž', CalendarContentRules::MAX_BODY_LENGTH)])));
        self::assertInvalid(new CalendarContentOp('pageContent', 'sp:intro', [...$intro, 'body' => str_repeat('ž', CalendarContentRules::MAX_BODY_LENGTH + 1)]), 'body too long');

        // An address has at most six lines.
        $back = self::pageItems()['pageContent']['back'];
        self::assertNotNull(self::validate(new CalendarContentOp('pageContent', 'back', [...$back, 'address' => "1\n2\n3\n4\n5\n6\n"])));

        try {
            self::validate(new CalendarContentOp('pageContent', 'back', [...$back, 'address' => "1\n2\n3\n4\n5\n6\n7"]));
            self::fail('seven address lines');
        } catch (InvalidCalendarChange $invalid) {
            self::assertSame('Adresa může mít nejvýše 6 řádků.', $invalid->getMessage());
        }
    }

    public function testGroupsAreCappedInLinesAndInNumber(): void
    {
        [$id, $group] = self::validItems()['pageGroups'];
        $line = ['label' => 'Telefon', 'value' => '558 733 131'];

        $group['lines'] = array_fill(0, CalendarContentRules::MAX_GROUP_LINES, $line);
        self::assertNotNull(self::validate(new CalendarContentOp('pageGroups', $id, $group)));

        $group['lines'][] = $line;

        try {
            self::validate(new CalendarContentOp('pageGroups', $id, $group));
            self::fail('31 lines');
        } catch (InvalidCalendarChange $invalid) {
            self::assertSame('Skupina může mít nejvýše 30 řádků.', $invalid->getMessage());
        }

        // The cap on the number of groups counts what the calendar already holds; replacing a stored group is always possible.
        [, $group] = self::validItems()['pageGroups'];
        $rules = new CalendarContentRules();
        $now = new DateTimeImmutable('2026-11-11');
        $full = array_fill(0, CalendarContentRules::MAX_GROUPS, $group);
        $op = new CalendarContentOp('pageGroups', $id, $group);

        self::assertNotNull($rules->validate($op, CalendarActor::client(), self::YEAR, [], null, $now, array_slice($full, 1)));
        self::assertNotNull($rules->validate($op, CalendarActor::client(), self::YEAR, [], $group, $now, $full));

        $this->expectException(InvalidCalendarChange::class);
        $this->expectExceptionMessage('Skupin kontaktů může být nejvýše 60.');
        $rules->validate($op, CalendarActor::client(), self::YEAR, [], null, $now, $full);
    }

    public function testAContactsGroupOverTheItemLimitIsRefusedByItsNameWithWhatToDo(): void
    {
        // 30 lines inside every character cap, but 3-byte characters: the JSON outgrows MAX_ITEM_BYTES (K35)
        [$id, $group] = self::validItems()['pageGroups'];
        $group['heading'] = 'Spolky';
        $group['lines'] = array_fill(0, CalendarContentRules::MAX_GROUP_LINES, ['label' => str_repeat('€', 40), 'value' => str_repeat('€', 200)]);

        $this->expectException(InvalidCalendarChange::class);
        $this->expectExceptionMessage('Skupina kontaktů „Spolky“ je příliš dlouhá na uložení. Zkraťte některé řádky, nebo ji rozdělte do dvou skupin.');
        self::validate(new CalendarContentOp('pageGroups', $id, $group));
    }

    public function testEveryCollectionOfTheContentHasAValidItemAndIsRebuiltExactly(): void
    {
        $items = self::validItems();

        self::assertEqualsCanonicalizing(array_values(array_diff(CalendarContentRules::COLLECTIONS, ['comments'])), array_keys($items));

        foreach ($items as $collection => [$id, $item]) {
            self::assertSame($item, self::validate(new CalendarContentOp($collection, $id, $item)), $collection);
            // A delete only needs a valid id.
            self::assertNull(self::validate(new CalendarContentOp($collection, $id, null)), $collection);
        }
    }

    public function testAnItemMustHaveExactlyTheKnownKeys(): void
    {
        foreach (self::validItems() as $collection => [$id, $item]) {
            self::assertInvalid(new CalendarContentOp($collection, $id, [...$item, 'extra' => 1]), $collection . ' + extra key');

            $missing = $item;
            unset($missing[(string) array_key_first($item)]);
            self::assertInvalid(new CalendarContentOp($collection, $id, $missing), $collection . ' − first key');
        }
    }

    /**
     * @param array<string, mixed> $change
     */
    #[DataProvider('provideInvalidValues')]
    public function testInvalidValuesAreRefused(string $collection, array $change): void
    {
        [$id, $item] = self::validItems()[$collection];

        self::assertInvalid(new CalendarContentOp($collection, $id, [...$item, ...$change]), json_encode($change, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
    }

    /**
     * @return iterable<array{string, array<string, mixed>}>
     */
    public static function provideInvalidValues(): iterable
    {
        yield ['clubs', ['code' => 'SEDMZNA']];
        yield ['clubs', ['name' => str_repeat('a', 61)]];
        yield ['clubs', ['pos' => '1']];
        yield ['clubs', ['pos' => -1]];
        yield ['events', ['name' => str_repeat('a', 81)]];
        yield ['events', ['name' => 5]];
        yield ['events', ['date' => '1. 6. 2027']];
        yield ['events', ['date' => '2027-02-29']];
        yield ['events', ['date' => '2026-11-30']];
        yield ['events', ['date' => '2028-02-01']];
        yield ['events', ['club' => 'no spaces!']];
        yield ['events', ['icon' => 'not-an-asset-id']];
        yield ['events', ['icon' => '0196f000-0000-7000-8000-00000000dead']];
        yield ['names', ['name' => str_repeat('a', 41)]];
        yield ['wasteKinds', ['builtin' => 'kov']];
        yield ['wasteKinds', ['name' => str_repeat('a', 31)]];
        yield ['wasteKinds', ['on' => 1]];
        yield ['wasteKinds', ['place' => str_repeat('a', 41)]];
        yield ['wasteKinds', ['mode' => 'random']];
        yield ['wasteKinds', ['weekdays' => []]];
        yield ['wasteKinds', ['weekdays' => [7]]];
        yield ['wasteKinds', ['weekdays' => [1, 1]]];
        yield ['wasteKinds', ['weekdays' => ['a' => 1]]];
        yield ['wasteKinds', ['interval' => '3w']];
        yield ['wasteKinds', ['from' => '2027-10-31', 'to' => '2027-03-01']];
        yield ['wasteKinds', ['dates' => ['2027-13-01']]];
        yield ['wasteKinds', ['dates' => '2027-05-05']];
        yield ['wasteExtras', ['kind' => '']];
        yield ['moonEdits', ['op' => 'move']];
        yield ['moonEdits', ['phase' => 4]];
        yield ['shiftOps', ['shifts' => []]];
        yield ['shiftOps', ['shifts' => array_fill(0, 5, ['letter' => 'R', 'from' => '06:00', 'to' => '14:00'])]];
        yield ['shiftOps', ['shifts' => [['letter' => 'RAN', 'from' => '06:00', 'to' => '14:00']]]];
        yield ['shiftOps', ['shifts' => [['letter' => 'R', 'from' => '6:00', 'to' => '14:00']]]];
        yield ['shiftOps', ['shifts' => [['letter' => 'R', 'from' => '06:00', 'to' => '24:00']]]];
        yield ['shiftOps', ['shifts' => [['letter' => 'R', 'from' => '06:00']]]];
        yield ['shiftOps', ['crews' => ['A', 'B', 'C']]];
        yield ['shiftOps', ['crews' => ['A', 'B', 'C', 'DDD']]];
        yield ['specialPages', ['kind' => 'poster']];
        yield ['specialPages', ['position' => 'middle']];
        yield ['specialPages', ['text' => str_repeat('a', 6001)]];
        yield ['specialPages', ['fileName' => str_repeat('a', 121)]];
        yield ['specialPages', ['layout' => 1.5]];
        yield ['pagePhotos', ['asset' => null]];
        yield ['pagePhotos', ['zoom' => 0.9]];
        yield ['pagePhotos', ['zoom' => 5.1]];
        yield ['pagePhotos', ['rotate' => 180.5]];
        yield ['pagePhotos', ['rotate' => -181]];
        yield ['pagePhotos', ['rotate' => '90']];
        yield ['pagePhotos', ['flip' => false]];
        yield ['pagePhotos', ['flip' => 'yes']];
        yield ['pagePhotos', ['px' => 1.01]];
        yield ['pagePhotos', ['py' => '0.5']];
        yield ['pageCaptions', ['text' => str_repeat('a', 501)]];
        yield ['pageImages', ['bg' => '0196f000-0000-7000-8000-00000000dead']];
        yield ['pageQr', ['asset' => null]];
        yield ['specialPages', ['kind' => 'cover']];
        yield ['pageSetup', ['layout' => 4]];
        yield ['pageSetup', ['layout' => '1']];
        yield ['pageSetup', ['logo' => 'bottom']];
        yield ['pageSetup', ['logoSize' => 'xl']];
        yield ['pageContent', ['heading' => str_repeat('a', 81)]];
        yield ['pageContent', ['heading' => null]];
        yield ['pageContent', ['salutation' => str_repeat('a', 81)]];
        yield ['pageContent', ['body' => ['<p>html</p>']]];
        yield ['pageContent', ['signName' => str_repeat('a', 81)]];
        yield ['pageContent', ['photo' => self::ASSET]];
        yield ['pageContent', ['photo' => ['asset' => self::ASSET]]];
        yield ['pageContent', ['photo' => ['asset' => '0196f000-0000-7000-8000-00000000dead', 'zoom' => 1, 'px' => 0.5, 'py' => 0.5]]];
        yield ['pageContent', ['photo' => ['asset' => self::ASSET, 'zoom' => 5.5, 'px' => 0.5, 'py' => 0.5]]];
        yield ['pageContent', ['photo' => ['asset' => self::ASSET, 'zoom' => 1, 'px' => 0.5, 'py' => 0.5, 'flip' => false]]];
        yield ['pageContent', ['photo' => ['asset' => self::ASSET, 'zoom' => 1, 'px' => 0.5, 'py' => 0.5, 'rotate' => 200]]];
        yield ['pageContent', ['photo' => ['asset' => self::ASSET, 'zoom' => 1, 'px' => 0.5, 'py' => 0.5, 'url' => 'https://example.com/x.jpg']]];
        yield ['pageGroups', ['page' => 'cover']];
        yield ['pageGroups', ['page' => 'sp:intro']];
        yield ['pageGroups', ['heading' => str_repeat('a', 81)]];
        yield ['pageGroups', ['lines' => 'Telefon: 1']];
        yield ['pageGroups', ['lines' => ['Telefon: 1']]];
        yield ['pageGroups', ['lines' => [['label' => 'Telefon']]]];
        yield ['pageGroups', ['lines' => [['label' => 'Telefon', 'value' => '1', 'bold' => true]]]];
        yield ['pageGroups', ['lines' => [['label' => str_repeat('a', 41), 'value' => '1']]]];
        yield ['pageGroups', ['lines' => [['label' => 'a', 'value' => str_repeat('a', 201)]]]];
        yield ['pageGroups', ['lines' => ['a' => ['label' => 'a', 'value' => 'b']]]];
        yield ['pageGroups', ['highlight' => 'yes']];
        yield ['pageGroups', ['pos' => -1]];
    }

    /**
     * The crop of a photo (feedback K14): `rotate` and `flip` are optional — an item without them is
     * the pre-K14 shape and stays valid — and are stored only as sent; `flip` has one spelling (true).
     */
    public function testPhotoCropTakesOptionalRotationAndMirror(): void
    {
        $plain = ['asset' => self::ASSET, 'zoom' => 1, 'px' => 0.5, 'py' => 0.5];
        $turned = [...$plain, 'zoom' => 5, 'rotate' => -92.5, 'flip' => true];

        self::assertSame($plain, self::validate(new CalendarContentOp('pagePhotos', 'w05', $plain)));
        self::assertSame($turned, self::validate(new CalendarContentOp('pagePhotos', 'w05', $turned)));
        self::assertSame([...$plain, 'rotate' => 180], self::validate(new CalendarContentOp('pagePhotos', 'w05', [...$plain, 'rotate' => 180])));
        self::assertSame([...$plain, 'flip' => true], self::validate(new CalendarContentOp('pagePhotos', 'w05', [...$plain, 'flip' => true])));

        $intro = self::pageItems()['pageContent']['sp:intro'];
        $stored = self::validate(new CalendarContentOp('pageContent', 'sp:intro', [...$intro, 'photo' => $turned]));
        self::assertSame($turned, $stored['photo'] ?? null);

        self::assertInvalid(new CalendarContentOp('pagePhotos', 'w05', [...$turned, 'flipY' => true]), 'unknown crop key');
        self::assertInvalid(new CalendarContentOp('pagePhotos', 'w05', ['asset' => self::ASSET, 'zoom' => 1, 'px' => 0.5, 'rotate' => 0]), 'missing py');
    }

    public function testCaptionsTakeFiveHundredCharactersAndKeepTheirLineBreaks(): void
    {
        // K33: 500 characters (was 80), counted as characters, not bytes
        $long = str_repeat('ž', CalendarContentRules::CAPTION_MAX);
        self::assertSame(['text' => $long], self::validate(new CalendarContentOp('pageCaptions', 'w05', ['text' => $long])));
        self::assertInvalid(new CalendarContentOp('pageCaptions', 'w05', ['text' => $long . 'x']), '501 characters');
        // a typed line break is kept; CR and tabs are normalised
        self::assertSame(['text' => "Zámek v zimě\nfoto J. Novák"], self::validate(new CalendarContentOp('pageCaptions', 'w05', ['text' => "Zámek v zimě\r\nfoto\tJ. Novák"])));
    }

    public function testIdsAndPageKeys(): void
    {
        $caption = ['text' => 'x'];

        foreach (['pre', 'post', 'w01', 'w53', 'cover', 'back', 'sp:intro', 'sp:Ab3_dE-9'] as $pageKey) {
            self::assertSame($caption, self::validate(new CalendarContentOp('pageCaptions', $pageKey, $caption)), $pageKey);
        }

        foreach (['w5', 'w123', 'week05', 'sp:', 'sp:has space', '', 'cover2'] as $pageKey) {
            self::assertInvalid(new CalendarContentOp('pageCaptions', $pageKey, $caption), $pageKey);
        }

        $name = ['date' => '2027-03-01', 'name' => 'Bedřich'];

        foreach (['a', 'kom', 'Ab3dEf9hIjKlMnOp', str_repeat('a', 40), 'with_under-dash'] as $id) {
            self::assertSame($name, self::validate(new CalendarContentOp('names', $id, $name)), $id);
        }

        foreach (['', str_repeat('a', 41), 'sp:intro', 'a b', 'ě', '../x'] as $id) {
            self::assertInvalid(new CalendarContentOp('names', $id, $name), $id);
        }

        self::assertInvalid(new CalendarContentOp('layouts', 'abcdefgh', ['a' => 1]), 'unknown collection');
    }

    public function testItemSizeCap(): void
    {
        // 400 dates fit; the count cap stops more.
        [$id, $kind] = self::validItems()['wasteKinds'];
        $kind['dates'] = array_fill(0, CalendarContentRules::MAX_WASTE_DATES, '2027-05-05');
        self::assertNotNull(self::validate(new CalendarContentOp('wasteKinds', $id, $kind)));

        $kind['dates'][] = '2027-05-06';
        self::assertInvalid(new CalendarContentOp('wasteKinds', $id, $kind), '401 dates');

        // A special page may be larger than an ordinary item (its text).
        [$id, $page] = self::validItems()['specialPages'];
        $page['text'] = str_repeat('ž', 6000);
        self::assertNotNull(self::validate(new CalendarContentOp('specialPages', $id, $page)));

        // „Prázdná strana“ (K20 P2): a page with no content of its own, for own layers
        $blank = ['kind' => 'blank', 'on' => true, 'layout' => 0, 'position' => 'front', 'nextYear' => false, 'name' => 'Prázdná strana', 'asset' => null, 'text' => null, 'fileName' => null, 'pos' => 6];
        self::assertSame($blank, self::validate(new CalendarContentOp('specialPages', 'blankPage01', $blank)));
    }

    public function testClientWhitelist(): void
    {
        $rules = new CalendarContentRules();

        // Handoff: the client fills photos, captions, waste, events (+ clubs), names and comments —
        // and, since 2026-11-12, the texts, photos and contact groups of the cover, the back and
        // the special pages. NOT what those pages look like (pageSetup) nor which exist (specialPages).
        $clientMayWrite = ['pagePhotos', 'pageCaptions', 'wasteKinds', 'wasteExtras', 'events', 'clubs', 'names', 'comments', 'pageContent', 'pageGroups'];
        $allowed = [];

        foreach (CalendarContentRules::COLLECTIONS as $collection) {
            $op = new CalendarContentOp($collection, 'abcdefgh', null);

            // The designer may write everything.
            $rules->assertWritable($op, CalendarActor::designer());

            try {
                $rules->assertWritable($op, CalendarActor::client());
                $allowed[] = $collection;
            } catch (CalendarChangeForbidden $forbidden) {
                self::assertSame('Tuto změnu může udělat jen grafik.', $forbidden->getMessage());
            }
        }

        self::assertEqualsCanonicalizing($clientMayWrite, $allowed);
        self::assertNotContains('pageSetup', $allowed);
        self::assertNotContains('specialPages', $allowed);

        // No field of the client's collections chooses a layout, a logo or the existence of a page.
        foreach (self::pageItems()['pageContent'] as $key => $item) {
            self::assertSame([], array_intersect(array_keys($item), ['layout', 'logo', 'logoSize', 'align', 'on', 'kind', 'position', 'clubLegend', 'wasteLegend', 'notes']), $key);
        }

        // Anything unknown is not on the whitelist either.
        $this->expectException(CalendarChangeForbidden::class);
        $rules->assertWritable(new CalendarContentOp('design', 'abcdefgh', null), CalendarActor::client());
    }

    public function testCommentsAreInsertOnlyAndStamped(): void
    {
        $now = new DateTimeImmutable('2026-11-11T10:00:00+00:00');
        $rules = new CalendarContentRules();
        $op = new CalendarContentOp('comments', 'comment001', ['date' => '2027-06-01', 'text' => '  Jiná fotka  ', 'author' => 'designer', 'at' => 'yesterday']);

        $stored = $rules->validate($op, CalendarActor::client(), self::YEAR, [], null, $now);
        self::assertSame(['date' => '2027-06-01', 'text' => 'Jiná fotka', 'author' => 'client', 'at' => '2026-11-11T10:00:00+00:00'], $stored);

        // Sent again unchanged, later: exactly the stored item (so it is skipped).
        self::assertSame($stored, $rules->validate($op, CalendarActor::designer(), self::YEAR, [], $stored, $now->modify('+1 day')));

        // The designer may move the date (year change); author and time stay.
        $moved = $rules->validate(new CalendarContentOp('comments', 'comment001', ['date' => '2027-06-02', 'text' => 'Jiná fotka']), CalendarActor::designer(), self::YEAR, [], $stored, $now->modify('+1 day'));
        self::assertSame(['date' => '2027-06-02', 'text' => 'Jiná fotka', 'author' => 'client', 'at' => '2026-11-11T10:00:00+00:00'], $moved);

        foreach ([
            'client moves the date' => [['date' => '2027-06-02', 'text' => 'Jiná fotka'], CalendarActor::client()],
            'designer rewrites the text' => [['date' => '2027-06-01', 'text' => 'Přepsáno'], CalendarActor::designer()],
            'empty text' => [['date' => '2027-06-01', 'text' => '   '], CalendarActor::client()],
            'too long' => [['date' => '2027-06-01', 'text' => str_repeat('a', 501)], CalendarActor::client()],
            'unknown key' => [['date' => '2027-06-01', 'text' => 'x', 'resolved' => true], CalendarActor::client()],
        ] as $case => [$value, $actor]) {
            try {
                $rules->validate(new CalendarContentOp('comments', 'comment001', $value), $actor, self::YEAR, [], $case === 'empty text' || $case === 'too long' || $case === 'unknown key' ? null : $stored, $now);
                self::fail($case);
            } catch (InvalidCalendarChange $invalid) {
                self::assertNotSame('', $invalid->getMessage(), $case);
            }
        }

        $this->expectException(InvalidCalendarChange::class);
        $this->expectExceptionMessage('Komentáře nelze mazat.');
        $rules->validate(new CalendarContentOp('comments', 'comment001', null), CalendarActor::designer(), self::YEAR, [], $stored, $now);
    }

    public function testAssetIdsOfAnOp(): void
    {
        $rules = new CalendarContentRules();
        $items = self::validItems();

        self::assertSame([self::ASSET], $rules->assetIds(new CalendarContentOp('events', 'eventPout1', $items['events'][1])));
        self::assertSame([self::ASSET], $rules->assetIds(new CalendarContentOp('pageImages', 'w05', $items['pageImages'][1])));
        self::assertSame([], $rules->assetIds(new CalendarContentOp('names', 'nameBedrich', $items['names'][1])));
        self::assertSame([], $rules->assetIds(new CalendarContentOp('pagePhotos', 'w05', null)));
        // The photo of a cover / special page is a nested reference.
        self::assertSame([self::ASSET], $rules->assetIds(new CalendarContentOp('pageContent', 'sp:intro', $items['pageContent'][1])));
        self::assertSame([], $rules->assetIds(new CalendarContentOp('pageContent', 'cover', ['title' => 'x', 'photo' => null])));
        self::assertSame([], $rules->assetIds(new CalendarContentOp('pageContent', 'cover', ['photo' => 'not-an-object'])));
        // Upper-case ids are the same asset.
        self::assertSame([self::ASSET], $rules->assetIds(new CalendarContentOp('pageQr', 'w05', ['asset' => strtoupper(self::ASSET)])));
    }

    /**
     * @return null|array<string, mixed>
     */
    private static function validate(CalendarContentOp $op): null|array
    {
        return (new CalendarContentRules())->validate($op, CalendarActor::designer(), self::YEAR, [self::ASSET => true], null, new DateTimeImmutable('2026-11-11'));
    }

    private static function assertInvalid(CalendarContentOp $op, string $case): void
    {
        try {
            self::validate($op);
        } catch (InvalidCalendarChange $invalid) {
            self::assertNotSame('', $invalid->getMessage());

            return;
        }

        self::fail('Should be refused: ' . $case);
    }
}
