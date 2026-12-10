<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Controller\TemplateGroup;

use Doctrine\ORM\EntityManagerInterface;
use League\Flysystem\Filesystem;
use Ramsey\Uuid\Uuid;
use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\HttpFoundation\File\UploadedFile;
use WBoost\Web\Repository\TemplateVariantRepository;
use WBoost\Web\Tests\DataFixtures\TestDataFixture;
use WBoost\Web\Tests\TestingLogin;

/**
 * @covers \WBoost\Web\Controller\TemplateGroup\TemplateGroupEditorController
 */
final class TemplateGroupEditorControllerTest extends WebTestCase
{
    private function editorUrl(): string
    {
        return '/template-group/' . TestDataFixture::TEMPLATE_GROUP_1_ID . '/editor';
    }

    public function testEditorRendersTabsForEveryMemberVariantAsAdmin(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::ADMIN_USER_EMAIL);

        $client->request('GET', $this->editorUrl());

        self::assertResponseIsSuccessful();
        self::assertSelectorExists('[data-controller~="group-editor"]');
        self::assertSelectorExists('[data-controller~="canvas-editor"]');
        // One rail card per GROUP member — the manually-added ungrouped
        // variant on the grouped template gets NO tab.
        self::assertSelectorExists('[data-group-editor-target="card"][data-variant-id="' . TestDataFixture::GROUPED_PRESET_VARIANT_ID . '"]');
        self::assertSelectorExists('[data-group-editor-target="card"][data-variant-id="' . TestDataFixture::GROUPED_FREEFORM_VARIANT_ID . '"]');
        self::assertSelectorNotExists('[data-group-editor-target="card"][data-variant-id="' . TestDataFixture::UNGROUPED_VARIANT_ON_GROUPED_TEMPLATE_ID . '"]');
    }

    /**
     * Same contract as the single-variant editor: the rich "Vzorový text"
     * WYSIWYG needs the rich-text classic scripts on the page (F16).
     */
    public function testEditorLoadsRichTextScriptsForSampleModal(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::ADMIN_USER_EMAIL);

        $client->request('GET', $this->editorUrl());

        self::assertResponseIsSuccessful();
        self::assertSelectorExists('#sampleTextModal [data-canvas-input-properties-target="sampleHost"]');
        self::assertSelectorExists('script[src*="editor/rich_text_runs"]');
        self::assertSelectorExists('script[src*="editor/rich_text_blocks"]');
    }

    public function testSavePersistsCanvasOfEveryMemberVariant(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::ADMIN_USER_EMAIL);

        $presetCanvas = '{"version":"5.2.4","objects":[],"note":"preset-updated"}';
        $freeformCanvas = '{"version":"5.2.4","objects":[],"note":"freeform-updated"}';

        $client->request('POST', $this->editorUrl(), [
            '_token' => $this->csrfToken($client),
            'variants' => [
                TestDataFixture::GROUPED_PRESET_VARIANT_ID => [
                    'canvas' => $presetCanvas,
                    'textInputs' => '[]',
                    'imageInputs' => '[]',
                    'imagePreview' => '',
                ],
                TestDataFixture::GROUPED_FREEFORM_VARIANT_ID => [
                    'canvas' => $freeformCanvas,
                    'textInputs' => '[]',
                    'imageInputs' => '[]',
                    'imagePreview' => '',
                ],
            ],
        ], [], ['HTTP_ACCEPT' => 'application/json']);

        self::assertResponseIsSuccessful();
        $payload = json_decode((string) $client->getResponse()->getContent(), true);
        self::assertIsArray($payload);
        self::assertSame('success', $payload['status']);

        self::getContainer()->get(EntityManagerInterface::class)->clear();

        $presetVariant = self::getContainer()->get(TemplateVariantRepository::class)
            ->get(Uuid::fromString(TestDataFixture::GROUPED_PRESET_VARIANT_ID));
        self::assertStringContainsString('preset-updated', $presetVariant->canvas);

        $freeformVariant = self::getContainer()->get(TemplateVariantRepository::class)
            ->get(Uuid::fromString(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID));
        self::assertStringContainsString('freeform-updated', $freeformVariant->canvas);
    }

    public function testSaveRejectsVariantNotCreatedViaGroup(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::ADMIN_USER_EMAIL);

        $client->request('POST', $this->editorUrl(), [
            '_token' => $this->csrfToken($client),
            'variants' => [
                // Belongs to the grouped TEMPLATE but was added manually —
                // carries no group FK, so it is NOT group-editable.
                TestDataFixture::UNGROUPED_VARIANT_ON_GROUPED_TEMPLATE_ID => [
                    'canvas' => '{"version":"5.2.4","objects":[],"note":"must-not-persist"}',
                    'textInputs' => '[]',
                ],
            ],
        ], [], ['HTTP_ACCEPT' => 'application/json']);

        self::assertResponseStatusCodeSame(400);

        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $variant = self::getContainer()->get(TemplateVariantRepository::class)
            ->get(Uuid::fromString(TestDataFixture::UNGROUPED_VARIANT_ON_GROUPED_TEMPLATE_ID));
        self::assertStringNotContainsString('must-not-persist', $variant->canvas);
    }

    public function testSaveRejectsForeignVariantAndPersistsNothing(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::ADMIN_USER_EMAIL);

        $client->request('POST', $this->editorUrl(), [
            '_token' => $this->csrfToken($client),
            'variants' => [
                TestDataFixture::GROUPED_PRESET_VARIANT_ID => [
                    'canvas' => '{"version":"5.2.4","objects":[],"note":"rolled-back"}',
                    'textInputs' => '[]',
                ],
                TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID => [
                    'canvas' => '{}',
                    'textInputs' => '[]',
                ],
            ],
        ], [], ['HTTP_ACCEPT' => 'application/json']);

        self::assertResponseStatusCodeSame(400);

        // Validation happens BEFORE any dispatch — the valid entry must not
        // have been persisted either.
        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $variant = self::getContainer()->get(TemplateVariantRepository::class)
            ->get(Uuid::fromString(TestDataFixture::GROUPED_PRESET_VARIANT_ID));
        self::assertStringNotContainsString('rolled-back', $variant->canvas);
    }

    public function testOwnerWithoutDesignerRoleIsForbidden(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsClient($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', $this->editorUrl());

        self::assertResponseStatusCodeSame(403);
    }

    public function testOtherUserIsForbidden(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_2_EMAIL);

        $client->request('GET', $this->editorUrl());

        self::assertResponseStatusCodeSame(403);
    }

    /**
     * The editor uploads each thumbnail as a binary PNG file
     * (`variants[<id>][imagePreviewFile]`, Sentry WEB-4X) and skips the
     * thumbnail of a variant whose design did not change — that variant
     * keeps the one it has. A file that is not a PNG is ignored the same way.
     */
    public function testSaveStoresBinaryPreviewFilesAndKeepsThumbnailsWithoutOne(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::ADMIN_USER_EMAIL);

        $repository = self::getContainer()->get(TemplateVariantRepository::class);
        $freeformBefore = $repository->get(Uuid::fromString(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID))->previewImagePath;

        $client->request('POST', $this->editorUrl(), [
            '_token' => $this->csrfToken($client),
            'variants' => [
                TestDataFixture::GROUPED_PRESET_VARIANT_ID => [
                    'canvas' => '{"version":"5.2.4","objects":[]}',
                    'textInputs' => '[]',
                    'imageInputs' => '[]',
                ],
                TestDataFixture::GROUPED_FREEFORM_VARIANT_ID => [
                    'canvas' => '{"version":"5.2.4","objects":[]}',
                    'textInputs' => '[]',
                    'imageInputs' => '[]',
                ],
            ],
        ], [
            'variants' => [
                TestDataFixture::GROUPED_PRESET_VARIANT_ID => ['imagePreviewFile' => self::upload(self::onePixelPng())],
                TestDataFixture::GROUPED_FREEFORM_VARIANT_ID => ['imagePreviewFile' => self::upload('GIF89a not a png')],
            ],
        ], ['HTTP_ACCEPT' => 'application/json']);

        self::assertResponseIsSuccessful();

        self::getContainer()->get(EntityManagerInterface::class)->clear();

        $path = 'custom-templates/preview/' . TestDataFixture::GROUPED_PRESET_VARIANT_ID . '.png';
        self::assertSame($path, $repository->get(Uuid::fromString(TestDataFixture::GROUPED_PRESET_VARIANT_ID))->previewImagePath);
        self::assertSame(self::onePixelPng(), self::getContainer()->get(Filesystem::class)->read($path));

        self::assertSame(
            $freeformBefore,
            $repository->get(Uuid::fromString(TestDataFixture::GROUPED_FREEFORM_VARIANT_ID))->previewImagePath,
            'a non-PNG upload must leave the stored thumbnail alone',
        );
    }

    /** The editor tells an expired page apart from a failed save by `code`. */
    public function testSaveWithInvalidTokenAnswersCsrfCode(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::ADMIN_USER_EMAIL);

        $client->request('POST', $this->editorUrl(), [
            '_token' => 'expired',
            'variants' => [],
        ], [], ['HTTP_ACCEPT' => 'application/json']);

        self::assertResponseStatusCodeSame(400);
        $payload = json_decode((string) $client->getResponse()->getContent(), true);
        self::assertIsArray($payload);
        self::assertSame('csrf', $payload['code']);
    }

    private static function onePixelPng(): string
    {
        $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=', true);
        self::assertIsString($png);

        return $png;
    }

    private static function upload(string $bytes): UploadedFile
    {
        $path = tempnam(sys_get_temp_dir(), 'preview');
        self::assertIsString($path);
        file_put_contents($path, $bytes);

        return new UploadedFile($path, 'preview.png', 'image/png', null, true);
    }

    private function csrfToken(KernelBrowser $client): string
    {
        $crawler = $client->request('GET', $this->editorUrl());
        self::assertResponseIsSuccessful();

        $token = $crawler->filter('[data-group-editor-csrf-value]')->attr('data-group-editor-csrf-value');
        self::assertIsString($token);

        return $token;
    }
}
