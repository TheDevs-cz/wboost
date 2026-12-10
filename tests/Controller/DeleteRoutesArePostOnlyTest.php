<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Controller;

use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use WBoost\Web\Tests\DataFixtures\TestDataFixture;
use WBoost\Web\Tests\TestingLogin;

/**
 * Every destructive route behind `<twig:ConfirmModal>` is POST-only: a GET
 * (a link, a top-level cross-site navigation that carries the SameSite=Lax
 * session cookie, a prefetch) never deletes. The modal submits a POST form.
 */
final class DeleteRoutesArePostOnlyTest extends WebTestCase
{
    private const string ANY_ID = '00000000-0000-0000-0000-00000000ffff';

    /**
     * @return iterable<string, array{string}>
     */
    public static function confirmModalRoutes(): iterable
    {
        $id = self::ANY_ID;

        yield 'delete_manual' => ["/delete-manual/$id"];
        yield 'delete_template_category' => ["/template-category/$id/delete"];
        yield 'delete_email_signature_variant' => ["/delete-email-signature-variant/$id"];
        yield 'delete_dish_type' => ["/dish-type/$id/delete"];
        yield 'delete_template_variant' => ["/template-variant/$id/delete"];
        yield 'delete_email_signature_template' => ["/delete-email-signature-template/$id"];
        yield 'delete_manual_mockup_page' => ["/delete-manual-mockup-page/$id"];
        yield 'delete_project' => ["/delete-project/$id"];
        yield 'delete_meal' => ["/meal/$id/delete"];
        yield 'delete_template' => ["/template/$id/delete"];
        yield 'delete_font' => ["/delete-font/$id"];
        yield 'delete_font_face' => ["/delete-font/$id/face/Bold"];
        yield 'delete_manual_font' => ["/delete-manual-font/$id"];
        yield 'delete_diet' => ["/diet/$id/delete"];
        yield 'admin_delete_user' => ["/admin/users/$id/delete"];
        yield 'admin_dismiss_registration_request' => ["/admin/registration-requests/$id/dismiss"];
    }

    #[DataProvider('confirmModalRoutes')]
    public function testGetIsNotAllowed(string $path): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::ADMIN_USER_EMAIL);

        $client->request('GET', $path);

        self::assertResponseStatusCodeSame(405);
    }

    public function testConfirmModalSubmitsAPostForm(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::ADMIN_USER_EMAIL);

        $client->request('GET', '/template/' . TestDataFixture::CUSTOM_TEMPLATE_1_ID . '/variants');

        self::assertResponseIsSuccessful();
        self::assertSelectorExists(sprintf(
            '.modal[data-id="%s"] form[method="post"][action="/template-variant/%s/delete"] button[type="submit"]',
            TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID,
            TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID,
        ));
        self::assertSelectorNotExists(sprintf('.modal a[href="/template-variant/%s/delete"]', TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID));
    }
}
