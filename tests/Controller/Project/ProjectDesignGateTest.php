<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Controller\Project;

use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use WBoost\Web\Tests\DataFixtures\TestDataFixture;
use WBoost\Web\Tests\TestingLogin;

/**
 * Managing a project is a designer tool (`ProjectVoter::DESIGN`, 2026-12-10):
 * fonts, palette, manuals, calendars, AI scan, e-mail signature templates and
 * the project's own name / deletion. A client — an owner without a role —
 * exports, and keeps what serves the export: the gallery, weekly menus, social
 * accounts and the calendar's client mode. Templates: TemplateDesignerGateTest.
 */
final class ProjectDesignGateTest extends WebTestCase
{
    /**
     * @return iterable<string, array{string, string}>
     */
    public static function designerRoutes(): iterable
    {
        $project = TestDataFixture::PROJECT_1_ID;
        $font = TestDataFixture::FONT_RUBIK_ID;
        $manual = TestDataFixture::MANUAL_1_ID;
        $calendar = TestDataFixture::CALENDAR_2_ID;

        yield 'add font face' => ['GET', "/project/$project/add-font-face"];
        yield 'upload font' => ['POST', "/project/$project/fonts/upload"];
        yield 'rename font' => ['GET', "/font/$font/rename"];
        yield 'delete font' => ['POST', "/delete-font/$font"];
        yield 'add palette colour' => ['POST', "/project/$project/paleta/pridat"];
        yield 'sort palette' => ['POST', "/project/$project/paleta/poradi"];
        yield 'merge palette colours' => ['POST', "/project/$project/paleta/sloucit"];
        yield 'add manual' => ['GET', "/project/$project/add-manual"];
        yield 'manual logos' => ['GET', "/manual/$manual/logos"];
        yield 'delete manual' => ['POST', "/delete-manual/$manual"];
        yield 'create calendar' => ['POST', "/project/$project/calendars/create"];
        yield 'delete calendar' => ['POST', "/calendar/$calendar/delete"];
        yield 'calendar client link' => ['POST', "/calendar/$calendar/client-link"];
        yield 'AI scan access request' => ['POST', "/project/$project/ai-scan/access-request"];
        yield 'AI scan entry' => ['GET', "/project/$project/ai-scan/entry"];
        yield 'add e-mail signature template' => ['GET', "/project/$project/add-email-signature-template"];
        yield 'edit project' => ['GET', "/edit-project/$project"];
        yield 'delete project' => ['POST', "/delete-project/$project"];
    }

    #[DataProvider('designerRoutes')]
    public function testAClientOwningTheProjectIsRefused(string $method, string $url): void
    {
        $client = self::createClient();
        // USER_1 owns PROJECT_1; without a role it is a client.
        TestingLogin::logInAsClient($client, TestDataFixture::USER_1_EMAIL);

        $client->request($method, $url);

        self::assertResponseStatusCodeSame(403);
    }

    public function testAClientKeepsWhatServesTheExport(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsClient($client, TestDataFixture::USER_1_EMAIL);
        $project = TestDataFixture::PROJECT_1_ID;

        $client->request('GET', "/project/$project/gallery");
        self::assertResponseIsSuccessful();

        $client->request('GET', "/project/$project/add-weekly-menu");
        self::assertResponseIsSuccessful();

        $client->request('GET', "/project/$project/social");
        self::assertResponseIsSuccessful();

        // Fonts and palette stay readable, without the tools to change them.
        $client->request('GET', "/project/$project/fonts");
        self::assertResponseIsSuccessful();
        self::assertSelectorNotExists('a[href$="/add-font-face"]');

        $client->request('GET', "/project/$project/paleta");
        self::assertResponseIsSuccessful();

        // The calendar opens in the client's mode (fill + export).
        $client->request('GET', '/calendar/' . TestDataFixture::CALENDAR_2_ID);
        self::assertResponseIsSuccessful();
        self::assertSelectorExists('.cal-ws[data-calendar-workspace-mode-value="client"]');
    }

    public function testTheDashboardOffersAClientNoProjectManagement(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsClient($client, TestDataFixture::USER_1_EMAIL);

        $crawler = $client->request('GET', '/project/' . TestDataFixture::PROJECT_1_ID);

        self::assertResponseIsSuccessful();
        self::assertCount(0, $crawler->filter('a[href^="/edit-project/"]'));
        self::assertCount(0, $crawler->filter('a[aria-label="Upravit paletu barev"]'));
        // The gallery is still theirs.
        self::assertGreaterThan(0, $crawler->filter('a[href$="/gallery"]')->count());
    }

    public function testADesignerOwningTheProjectManagesIt(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);
        $project = TestDataFixture::PROJECT_1_ID;

        foreach (["/project/$project/add-font-face", "/project/$project/add-manual", "/edit-project/$project", '/manual/' . TestDataFixture::MANUAL_1_ID . '/logos'] as $url) {
            $client->request('GET', $url);
            self::assertResponseIsSuccessful($url);
        }

        $client->request('GET', '/calendar/' . TestDataFixture::CALENDAR_2_ID);
        self::assertResponseIsSuccessful();
        self::assertSelectorExists('.cal-ws[data-calendar-workspace-mode-value="designer"]');
    }
}
