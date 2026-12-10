<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Controller\Template;

use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use Ramsey\Uuid\Uuid;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use WBoost\Web\Entity\Template;
use WBoost\Web\Entity\TemplateVariant;
use WBoost\Web\Entity\User;
use WBoost\Web\Tests\DataFixtures\TestDataFixture;
use WBoost\Web\Tests\TestingLogin;

/**
 * Templates are designed by designers only (2026-12-10). A client — an
 * account without a role, even when it is the project's OWNER — fills and
 * exports, nothing more. The rule lives in the template voters (+ an explicit
 * ROLE_DESIGNER on the project-level routes); this pins every door a client
 * reached before, and that a designer owning the project still gets through.
 */
final class TemplateDesignerGateTest extends WebTestCase
{
    /**
     * @return iterable<string, array{string, string}>
     */
    public static function designerRoutes(): iterable
    {
        $project = TestDataFixture::PROJECT_1_ID;
        $template = TestDataFixture::CUSTOM_TEMPLATE_1_ID;
        $variant = TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID;
        $category = TestDataFixture::TEMPLATE_CATEGORY_1_ID;

        yield 'add template (form)' => ['GET', "/project/$project/add-template"];
        yield 'add template (submit)' => ['POST', "/project/$project/add-template"];
        yield 'add variant' => ['GET', "/template/$template/add-variant"];
        yield 'duplicate template' => ['GET', "/template/$template/copy"];
        yield 'duplicate variant' => ['GET', "/template-variant/$variant/copy"];
        yield 'design editor' => ['GET', "/template-variant/$variant/editor"];
        yield 'rename template' => ['GET', "/template/$template/edit"];
        yield 'edit variant' => ['GET', "/template-variant/$variant/edit"];
        yield 'delete template' => ['POST', "/template/$template/delete"];
        yield 'delete variant' => ['POST', "/template-variant/$variant/delete"];
        yield 'print settings' => ['GET', "/template-variant/$variant/print-settings"];
        yield 'categories page' => ['GET', "/project/$project/template-categories"];
        yield 'add category' => ['GET', "/project/$project/add-template-category"];
        yield 'rename category' => ['GET', "/template-category/$category/edit"];
        yield 'delete category' => ['POST', "/template-category/$category/delete"];
        yield 'sort templates' => ['POST', "/sort-templates/$project"];
        yield 'sort categories' => ['POST', "/sort-template-categories/$project"];
    }

    #[DataProvider('designerRoutes')]
    public function testAClientOwningTheProjectIsRefused(string $method, string $url): void
    {
        $client = self::createClient();
        // USER_1 owns PROJECT_1 and has no role: a client.
        TestingLogin::logInAsClient($client, TestDataFixture::USER_1_EMAIL);

        $templates = $this->rows(Template::class);
        $variants = $this->rows(TemplateVariant::class);

        $client->request($method, $url);

        self::assertResponseStatusCodeSame(403);
        self::assertSame($templates, $this->rows(Template::class));
        self::assertSame($variants, $this->rows(TemplateVariant::class));
    }

    public function testAClientStillFillsAndExports(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsClient($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', '/template-variant/' . TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID . '/export');
        self::assertResponseIsSuccessful();
        self::assertSelectorNotExists('a[href="/template-variant/' . TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID . '/editor"]');

        $client->request('GET', '/template/' . TestDataFixture::CUSTOM_TEMPLATE_1_ID . '/variants');
        self::assertResponseIsSuccessful();
        self::assertSelectorNotExists('a[href$="/add-variant"]');
        self::assertSelectorNotExists('a[href$="/copy"]');
        self::assertSelectorNotExists('a[href$="/editor"]');
    }

    public function testTheListingOffersAClientNoWayToCreateOrOrganise(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsClient($client, TestDataFixture::USER_1_EMAIL);

        $crawler = $client->request('GET', '/project/' . TestDataFixture::PROJECT_1_ID . '/templates');

        self::assertResponseIsSuccessful();
        self::assertCount(0, $crawler->filter('a[href$="/add-template"]'));
        self::assertCount(0, $crawler->filter('a[href$="/template-categories"]'));
        self::assertCount(0, $crawler->filter('a[href$="/editor"]'));
        self::assertCount(0, $crawler->filter('a[href$="/copy"]'));
        self::assertCount(0, $crawler->filter('.dragula-handle'));
        self::assertStringNotContainsString('Prázdná šablona', (string) $client->getResponse()->getContent());
    }

    public function testADesignerOwningTheProjectDesigns(): void
    {
        $client = self::createClient();
        // USER_1 (fixture) is a designer owning the project.
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $crawler = $client->request('GET', '/project/' . TestDataFixture::PROJECT_1_ID . '/templates');
        self::assertResponseIsSuccessful();
        self::assertGreaterThan(0, $crawler->filter('#templateNewModal a[href$="/add-template"]')->count());

        $client->request('GET', '/project/' . TestDataFixture::PROJECT_1_ID . '/add-template');
        self::assertResponseIsSuccessful();

        $client->request('GET', '/template-variant/' . TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID . '/editor');
        self::assertResponseIsSuccessful();

        $client->request('GET', '/template/' . TestDataFixture::CUSTOM_TEMPLATE_1_ID . '/add-variant');
        self::assertResponseIsSuccessful();
    }

    public function testADesignerCannotDesignInAProjectTheyDoNotOwn(): void
    {
        $client = self::createClient();
        $this->makeDesigner($client, TestDataFixture::USER_2_ID);
        TestingLogin::logInAsUser($client, TestDataFixture::USER_2_EMAIL);

        $client->request('GET', '/template-variant/' . TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID . '/editor');
        self::assertResponseStatusCodeSame(403);
    }

    private function makeDesigner(KernelBrowser $client, string $userId = TestDataFixture::USER_1_ID): void
    {
        $em = $client->getContainer()->get(EntityManagerInterface::class);
        $user = $em->find(User::class, Uuid::fromString($userId));
        self::assertInstanceOf(User::class, $user);
        $user->changeRoles([User::ROLE_DESIGNER]);
        $em->flush();
    }

    /**
     * @param class-string $class
     */
    private function rows(string $class): int
    {
        return self::getContainer()->get(EntityManagerInterface::class)->getRepository($class)->count([]);
    }
}
