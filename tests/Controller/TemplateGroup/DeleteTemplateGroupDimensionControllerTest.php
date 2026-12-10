<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Controller\TemplateGroup;

use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use WBoost\Web\Entity\TemplateVariant;
use WBoost\Web\Tests\DataFixtures\TestDataFixture;
use WBoost\Web\Tests\TestingLogin;

/**
 * @covers \WBoost\Web\Controller\TemplateGroup\DeleteTemplateGroupDimensionController
 */
final class DeleteTemplateGroupDimensionControllerTest extends WebTestCase
{
    private function editorUrl(): string
    {
        return '/template-group/' . TestDataFixture::TEMPLATE_GROUP_1_ID . '/editor';
    }

    private function deleteUrl(string $variantId): string
    {
        return '/template-group/' . TestDataFixture::TEMPLATE_GROUP_1_ID . '/variant/' . $variantId . '/delete';
    }

    public function testEditorOffersRemovalOfEveryFormatInTheDimensionsDialog(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', $this->editorUrl());

        self::assertResponseIsSuccessful();
        self::assertSelectorExists('[data-bs-target="#groupDimensionsModal"]');
        self::assertSelectorExists('#groupDimensionsModal form[action="' . $this->deleteUrl(TestDataFixture::GROUPED_PRESET_VARIANT_ID) . '"]');
        self::assertSelectorExists('#groupDimensionsModal form[action="' . $this->deleteUrl(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID) . '"]');
        // The manually added (ungrouped) variant is not a format of the group.
        self::assertSelectorNotExists('#groupDimensionsModal form[action="' . $this->deleteUrl(TestDataFixture::UNGROUPED_VARIANT_ON_GROUPED_TEMPLATE_ID) . '"]');
        self::assertSelectorExists('#groupDimensionsModal a[href="/template-group/' . TestDataFixture::TEMPLATE_GROUP_1_ID . '/add-dimension"]');
    }

    public function testDimensionsQueryOpensTheDialogOnLoad(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', $this->editorUrl());
        self::assertSelectorNotExists('#groupDimensionsModal[data-controller~="auto-open-modal"]');

        $client->request('GET', $this->editorUrl() . '?dimensions=1');
        self::assertResponseIsSuccessful();
        self::assertSelectorExists('#groupDimensionsModal[data-controller~="auto-open-modal"]');
    }

    public function testListingCardLinksToTheDimensionsDialog(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', '/project/' . TestDataFixture::PROJECT_1_ID . '/templates');

        self::assertResponseIsSuccessful();
        self::assertSelectorExists('a.dropdown-item[href="' . $this->editorUrl() . '?dimensions=1"]');
    }

    public function testDesignerOwnerDeletesOneFormatAndTheRestStays(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('POST', $this->deleteUrl(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID), [
            '_token' => $this->csrfToken($client),
        ]);

        self::assertResponseRedirects($this->editorUrl());
        self::assertNull($this->findVariant(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID));
        self::assertNotNull($this->findVariant(TestDataFixture::GROUPED_PRESET_VARIANT_ID));
        self::assertNotNull($this->findVariant(TestDataFixture::UNGROUPED_VARIANT_ON_GROUPED_TEMPLATE_ID));

        $client->followRedirect();
        self::assertResponseIsSuccessful();
        self::assertSelectorExists('.alert-success');
        self::assertSelectorNotExists('[data-group-editor-target="card"][data-variant-id="' . TestDataFixture::GROUPED_FREEFORM_VARIANT_ID . '"]');
    }

    public function testRemovingTheLastFormatLeavesAnEmptyGroup(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::ADMIN_USER_EMAIL);

        $token = $this->csrfToken($client);

        $client->request('POST', $this->deleteUrl(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID), ['_token' => $token]);
        self::assertResponseRedirects($this->editorUrl());

        $client->request('POST', $this->deleteUrl(TestDataFixture::GROUPED_PRESET_VARIANT_ID), ['_token' => $token]);
        self::assertResponseRedirects($this->editorUrl());

        self::assertNull($this->findVariant(TestDataFixture::GROUPED_PRESET_VARIANT_ID));

        $client->followRedirect();
        self::assertResponseIsSuccessful();
        self::assertSelectorTextContains('.empty h2', 'skupina nemá žádné varianty');
    }

    public function testVariantOutsideTheGroupIsNotFound(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('POST', $this->deleteUrl(TestDataFixture::UNGROUPED_VARIANT_ON_GROUPED_TEMPLATE_ID), [
            '_token' => $this->csrfToken($client),
        ]);

        self::assertResponseStatusCodeSame(404);
        self::assertNotNull($this->findVariant(TestDataFixture::UNGROUPED_VARIANT_ON_GROUPED_TEMPLATE_ID));
    }

    public function testInvalidCsrfTokenDeletesNothing(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('POST', $this->deleteUrl(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID), [
            '_token' => 'nope',
        ]);

        self::assertResponseRedirects($this->editorUrl());
        self::assertNotNull($this->findVariant(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID));
    }

    public function testGetIsNotAllowed(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', $this->deleteUrl(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID));

        self::assertResponseStatusCodeSame(405);
        self::assertNotNull($this->findVariant(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID));
    }

    public function testOwnerWithoutDesignerRoleIsForbidden(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsClient($client, TestDataFixture::USER_1_EMAIL);

        $client->request('POST', $this->deleteUrl(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID), ['_token' => 'any']);

        self::assertResponseStatusCodeSame(403);
        self::assertNotNull($this->findVariant(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID));
    }

    public function testSharedUserIsForbidden(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::SHARED_USER_EMAIL);

        $client->request('POST', $this->deleteUrl(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID), ['_token' => 'any']);

        self::assertResponseStatusCodeSame(403);
        self::assertNotNull($this->findVariant(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID));
    }

    public function testOtherUserIsForbidden(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_2_EMAIL);

        $client->request('POST', $this->deleteUrl(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID), ['_token' => 'any']);

        self::assertResponseStatusCodeSame(403);
        self::assertNotNull($this->findVariant(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID));
    }

    private function csrfToken(KernelBrowser $client): string
    {
        $crawler = $client->request('GET', $this->editorUrl());
        self::assertResponseIsSuccessful();

        $token = $crawler->filter('#groupDimensionsModal input[name="_token"]')->first()->attr('value');
        self::assertIsString($token);

        return $token;
    }

    private function findVariant(string $id): null|TemplateVariant
    {
        $entityManager = self::getContainer()->get(EntityManagerInterface::class);
        $entityManager->clear();

        return $entityManager->find(TemplateVariant::class, $id);
    }
}
