<?php

declare(strict_types=1);

namespace WBoost\Web\Services\Calendar;

use PhpOffice\PhpSpreadsheet\Cell\DataType;
use PhpOffice\PhpSpreadsheet\Cell\DataValidation;
use PhpOffice\PhpSpreadsheet\Shared\Date;
use PhpOffice\PhpSpreadsheet\Spreadsheet;
use PhpOffice\PhpSpreadsheet\Style\NumberFormat;
use PhpOffice\PhpSpreadsheet\Worksheet\Worksheet;
use PhpOffice\PhpSpreadsheet\Writer\Xlsx;
use WBoost\Web\Entity\Calendar;

/**
 * „Stáhnout vzor“ of the spreadsheet import (K10b, contacts K35): an `.xlsx`
 * built for one calendar — the table in the shape the import reads first (one
 * row per collection / per event / per contact line), the calendar's year in
 * the example dates, its waste kinds / clubs offered as a drop-down list, its
 * current contact groups as the rows (else examples), and a sheet „Návod“.
 * Answered as a buffered string (never a flushing StreamedResponse — see
 * CLAUDE.md, FrankenPHP).
 */
final class CalendarImportTemplate
{
    public const array KINDS = ['waste', 'events', 'contacts'];

    /** The contact groups of the vzor of a calendar without any (heading, highlight, lines). */
    private const array CONTACT_EXAMPLES = [
        ['Obecní úřad', false, [['Telefon', '558 123 456'], ['E-mail', 'podatelna@obec.cz'], ['Úřední hodiny', 'Po a St 8–17 h']]],
        ['Tísňová volání', true, [['Hasiči', '150'], ['Záchranná služba', '155'], ['Policie', '158'], ['Tísňová linka', '112']]],
    ];

    public function fileName(Calendar $calendar, string $kind): string
    {
        $base = match ($kind) {
            'waste' => 'odpady',
            'events' => 'akce',
            'contacts' => 'kontakty',
            default => throw new \InvalidArgumentException($kind),
        };

        return sprintf('%s-vzor-%d.xlsx', $base, $calendar->year);
    }

    public function build(Calendar $calendar, string $kind): string
    {
        $book = new Spreadsheet();
        $book->getProperties()->setCreator('WBoost')->setTitle(match ($kind) {
            'waste' => 'Svoz odpadů',
            'events' => 'Akce a spolky',
            'contacts' => 'Důležité kontakty',
            default => throw new \InvalidArgumentException($kind),
        });

        $sheet = $book->getActiveSheet();
        $lists = new Worksheet($book, 'Seznamy');

        match ($kind) {
            'waste' => $this->waste($calendar, $sheet, $lists),
            'events' => $this->events($calendar, $sheet, $lists),
            default => $this->contacts($calendar, $sheet, $lists),
        };

        $book->addSheet($lists);
        $lists->setSheetState(Worksheet::SHEETSTATE_HIDDEN);

        $guide = new Worksheet($book, 'Návod');
        $book->addSheet($guide);
        $lines = match ($kind) {
            'waste' => [
                'Jak vyplnit tabulku svozu odpadů',
                'Každý svoz je jeden řádek: datum (např. 7. 1. ' . $calendar->year . ') a druh odpadu. Místo svozu je nepovinné.',
                'Druh vyberte ze seznamu, nebo napište vlastní — v kalendáři ho pak přiřadíte nebo založíte jako nový.',
                'Termíny jednoho druhu z tabulky nahradí jeho dosavadní termíny (při načtení lze zvolit „Přidat k termínům“).',
                'Kalendář přijme data od 1. 12. ' . ($calendar->year - 1) . ' do 31. 1. ' . ($calendar->year + 1) . '.',
            ],
            'events' => [
                'Jak vyplnit tabulku akcí',
                'Každá akce je jeden řádek: datum (např. 14. 2. ' . $calendar->year . '), název akce a pořadatel.',
                'Pořadatele zadejte zkratkou (nejvýše 6 znaků, např. SDH) nebo názvem spolku — známý spolek se přiřadí, nový se založí.',
                'Akce, která v kalendáři už je (stejné datum, název i pořadatel), se znovu nepřidá.',
                'Kalendář přijme data od 1. 12. ' . ($calendar->year - 1) . ' do 31. 1. ' . ($calendar->year + 1) . '.',
            ],
            default => [
                'Jak vyplnit tabulku kontaktů',
                'Každý řádek je jeden řádek kontaktu: skupina (např. Obecní úřad), popisek (Telefon) a hodnota (558 123 456).',
                'Řádky se stejnou skupinou tvoří jednu skupinu; prázdná skupina pokračuje v té předchozí. Bez popisku se hodnota vytiskne jako volný text.',
                'Zvýraznit: „ano“ u tísňových čísel — skupina se vytiskne výrazněji (jako v kalendáři „Zvýraznit (tísňová čísla)“).',
                'Skupina má nejvýše ' . CalendarContentRules::MAX_GROUP_LINES . ' řádků, popisek nejvýše 40 znaků, hodnota nejvýše 200 znaků, název skupiny nejvýše 80 znaků.',
                'Při načtení zvolíte, zda tabulka nahradí současné kontakty, nebo se k nim přidá.',
                'Máte tabulku po institucích (Název · Telefon · E-mail · Adresa)? Nahrajte ji tak, jak je — každá instituce bude skupina.',
            ],
        };

        foreach ($lines as $i => $line) {
            $guide->setCellValue('A' . ($i + 1), $line);
        }

        $guide->getStyle('A1')->getFont()->setBold(true)->setSize(13);
        $guide->getColumnDimension('A')->setWidth(110);
        $book->setActiveSheetIndex(0);

        $writer = new Xlsx($book);
        $handle = fopen('php://temp', 'r+b');
        \assert($handle !== false);
        $writer->save($handle);
        rewind($handle);
        $bytes = (string) stream_get_contents($handle);
        fclose($handle);
        $book->disconnectWorksheets();

        return $bytes;
    }

    private function waste(Calendar $calendar, Worksheet $sheet, Worksheet $lists): void
    {
        $sheet->setTitle('Odpady');
        $names = [];

        foreach (self::sortedItems($calendar->content['wasteKinds'] ?? []) as $kind) {
            $name = self::string($kind['name'] ?? null);

            if ($name !== '' && !in_array($name, $names, true)) {
                $names[] = $name;
            }
        }

        if ($names === []) {
            $names = ['Komunální odpad', 'Plast', 'Papír'];
        }

        $this->header($sheet, ['Datum', 'Druh odpadu', 'Místo svozu']);
        $examples = [[1, 7, $names[0], ''], [1, 21, $names[0], ''], [2, 3, $names[1] ?? $names[0], 'u obecního úřadu']];

        foreach ($examples as $i => [$month, $day, $name, $place]) {
            $this->date($sheet, 'A' . ($i + 2), $calendar->year, $month, $day);
            $sheet->setCellValue('B' . ($i + 2), $name);
            $sheet->setCellValue('C' . ($i + 2), $place);
        }

        $this->list($sheet, $lists, $names, 'B', 'Druh odpadu');
        $sheet->getColumnDimension('A')->setWidth(14);
        $sheet->getColumnDimension('B')->setWidth(28);
        $sheet->getColumnDimension('C')->setWidth(30);
    }

    private function events(Calendar $calendar, Worksheet $sheet, Worksheet $lists): void
    {
        $sheet->setTitle('Akce');
        $codes = [];
        $clubs = [];

        foreach (self::sortedItems($calendar->content['clubs'] ?? []) as $club) {
            $code = self::string($club['code'] ?? null);

            if ($code !== '' && !in_array($code, $codes, true)) {
                $codes[] = $code;
                $clubs[] = [$code, self::string($club['name'] ?? null)];
            }
        }

        $this->header($sheet, ['Datum', 'Název akce', 'Zkratka spolku', 'Název spolku']);
        $first = $clubs[0] ?? ['SDH', 'Sbor dobrovolných hasičů'];
        $examples = [[2, 14, 'Hasičský ples', $first[0], $first[1]], [6, 1, 'Dětský den', '', '']];

        foreach ($examples as $i => [$month, $day, $name, $code, $club]) {
            $this->date($sheet, 'A' . ($i + 2), $calendar->year, $month, $day);
            $sheet->setCellValue('B' . ($i + 2), $name);
            $sheet->setCellValue('C' . ($i + 2), $code);
            $sheet->setCellValue('D' . ($i + 2), $club);
        }

        if ($codes !== []) {
            $this->list($sheet, $lists, $codes, 'C', 'Zkratka spolku');
        }

        $sheet->getColumnDimension('A')->setWidth(14);
        $sheet->getColumnDimension('B')->setWidth(40);
        $sheet->getColumnDimension('C')->setWidth(16);
        $sheet->getColumnDimension('D')->setWidth(34);
    }

    /**
     * One row per line of a group (Skupina · Popisek · Hodnota · Zvýraznit), the
     * calendar's own groups of „Důležité kontakty“ — so download, edit and load
     * with „Nahradit kontakty“ round-trips — else examples. Every cell is TEXT,
     * written as a string: a phone number keeps its spaces and leading zeros.
     */
    private function contacts(Calendar $calendar, Worksheet $sheet, Worksheet $lists): void
    {
        $sheet->setTitle('Kontakty');
        $groups = [];

        foreach (self::sortedItems($calendar->content['pageGroups'] ?? []) as $group) {
            if (($group['page'] ?? null) !== 'sp:contacts') {
                continue;
            }

            $lines = [];

            foreach (is_array($group['lines'] ?? null) ? $group['lines'] : [] as $line) {
                if (is_array($line)) {
                    $lines[] = [self::string($line['label'] ?? null), self::string($line['value'] ?? null)];
                }
            }

            $groups[] = [self::string($group['heading'] ?? null), ($group['highlight'] ?? false) === true, $lines];
        }

        if ($groups === []) {
            $groups = self::CONTACT_EXAMPLES;
        }

        $this->header($sheet, ['Skupina', 'Popisek', 'Hodnota', 'Zvýraznit'], false);
        $sheet->getStyle('A2:D500')->getNumberFormat()->setFormatCode(NumberFormat::FORMAT_TEXT);
        $row = 2;

        foreach ($groups as [$heading, $highlight, $lines]) {
            foreach ($lines === [] ? [['', '']] : $lines as [$label, $value]) {
                foreach ([$heading, $label, $value, $highlight ? 'ano' : ''] as $c => $text) {
                    if ($text !== '') {
                        $sheet->setCellValueExplicit([$c + 1, $row], $text, DataType::TYPE_STRING);
                    }
                }

                ++$row;
            }
        }

        $this->list($sheet, $lists, ['ano', 'ne'], 'D', 'Zvýraznit');
        $sheet->getColumnDimension('A')->setWidth(28);
        $sheet->getColumnDimension('B')->setWidth(22);
        $sheet->getColumnDimension('C')->setWidth(40);
        $sheet->getColumnDimension('D')->setWidth(11);
    }

    /** @param list<string> $titles */
    private function header(Worksheet $sheet, array $titles, bool $dates = true): void
    {
        foreach ($titles as $i => $title) {
            $sheet->setCellValue([$i + 1, 1], $title);
        }

        $sheet->getStyle([1, 1, count($titles), 1])->getFont()->setBold(true);
        $sheet->freezePane('A2');

        if ($dates) {
            // the date column keeps the date format for the rows the user adds
            $sheet->getStyle('A2:A500')->getNumberFormat()->setFormatCode('d. m. yyyy');
        }
    }

    private function date(Worksheet $sheet, string $cell, int $year, int $month, int $day): void
    {
        $sheet->setCellValue($cell, Date::formattedPHPToExcel($year, $month, $day));
        $sheet->getStyle($cell)->getNumberFormat()->setFormatCode('d. m. yyyy');
    }

    /** @param list<string> $values a drop-down list from the hidden sheet „Seznamy“ that still allows other text */
    private function list(Worksheet $sheet, Worksheet $lists, array $values, string $column, string $title): void
    {
        $listColumn = 'A';

        foreach ($values as $i => $value) {
            $lists->setCellValue($listColumn . ($i + 1), $value);
        }

        $validation = new DataValidation();
        $validation->setType(DataValidation::TYPE_LIST)
            ->setErrorStyle(DataValidation::STYLE_INFORMATION)
            ->setAllowBlank(true)
            ->setShowDropDown(true)
            ->setShowErrorMessage(false)
            ->setPromptTitle($title)
            ->setFormula1(sprintf("'Seznamy'!\$%s\$1:\$%s\$%d", $listColumn, $listColumn, count($values)));
        $sheet->setDataValidation($column . '2:' . $column . '500', $validation);
        $sheet->getStyle($column . '2:' . $column . '500')->getNumberFormat()->setFormatCode(NumberFormat::FORMAT_TEXT);
    }

    /**
     * @param mixed $items
     * @return list<array<string, mixed>>
     */
    private static function sortedItems(mixed $items): array
    {
        if (!is_array($items)) {
            return [];
        }

        $list = array_values(array_filter($items, is_array(...)));
        usort($list, static fn (array $a, array $b): int => (is_numeric($a['pos'] ?? null) ? (float) $a['pos'] : 0) <=> (is_numeric($b['pos'] ?? null) ? (float) $b['pos'] : 0));

        /** @var list<array<string, mixed>> $list */
        return $list;
    }

    private static function string(mixed $value): string
    {
        return is_string($value) ? trim($value) : '';
    }
}
