<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Controller\Template;

use Doctrine\ORM\EntityManagerInterface;
use Ramsey\Uuid\Uuid;
use Symfony\Bundle\FrameworkBundle\Test\WebTestCase;
use Symfony\Component\DomCrawler\Crawler;
use Symfony\Component\HttpFoundation\File\UploadedFile;
use Symfony\UX\LiveComponent\Test\InteractsWithLiveComponents;
use WBoost\Web\Entity\TemplateVariant;
use WBoost\Web\Repository\TemplateVariantRepository;
use WBoost\Web\Tests\DataFixtures\TestDataFixture;
use WBoost\Web\Tests\TestingLogin;

/**
 * @covers \WBoost\Web\Controller\Template\TemplateVariantEditorController
 * @covers \WBoost\Web\MessageHandler\Template\EditTemplateVariantCanvasHandler
 */
final class TemplateVariantEditorControllerTest extends WebTestCase
{
    use InteractsWithLiveComponents;

    private function editorUrl(): string
    {
        return '/template-variant/' . TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID . '/editor';
    }

    public function testEditorPageRendersSharedCanvasEditorWithPixelDimensions(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', $this->editorUrl());

        self::assertResponseIsSuccessful();
        // The shared editor wires the same Stimulus controllers as the social module.
        self::assertSelectorExists('[data-controller~="canvas-editor"]');
        self::assertSelectorExists('[data-controller~="canvas-image-properties"]');
        // The canvas is sized by the TemplateDimension in PIXELS (A4 mm at 300 DPI).
        self::assertSelectorExists('canvas#c[width="2480"][height="3508"]');
        // Gallery folder toggle in the image-properties panel.
        self::assertSelectorExists('#image-dir-' . TestDataFixture::FILE_DIRECTORY_ALLOWED_ID);
        self::assertSelectorExists('[data-canvas-editor-target="imageInputs"]');
    }

    /**
     * The image-placeholder metadata control lives in the floating image
     * popover anchored to the selected element (ported from the retired
     * social editor suite — same shared editor template).
     */
    public function testEditorPageRendersImagePlaceholderControlInFloatingPopover(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', $this->editorUrl());

        self::assertResponseIsSuccessful();
        self::assertSelectorExists('[data-canvas-floating-toolbar-target="imagePopover"] [data-canvas-image-properties-target="placeholder"]');
    }

    /**
     * The overlay switches in the editor's top bar. Their ELEMENT IDs are the
     * contract: canvas_floating_toolbar and canvas_container read their initial
     * state with `querySelector('#…')` on connect, so a renamed id silently
     * defaults the overlay to "off" with no error anywhere.
     *
     * Captions are deliberately a SEPARATE switch from the outline one — the
     * two halves of the same overlay, independently toggleable.
     */
    public function testEditorPageRendersIndependentOverlayToggles(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', $this->editorUrl());

        self::assertResponseIsSuccessful();
        self::assertSelectorExists(
            '#highlight-editable-control[checked][data-action="change->canvas-floating-toolbar#toggleHighlight"]',
        );
        self::assertSelectorExists(
            '#caption-visible-control[checked][data-action="change->canvas-floating-toolbar#toggleCaptions"]',
        );
        self::assertSelectorExists(
            '#container-zones-control[checked][data-action="change->canvas-container#toggleZones"]',
        );
    }

    /**
     * The "Vzorový text" modal hosts the fill page's rich-text-editor
     * controller for rich inputs, and that controller reads the classic-script
     * globals window.WBoostRichTextRuns / WBoostRichTextBlocks on connect.
     * Without their <script> tags on the editor page the WYSIWYG throws on
     * connect: the stored sample never shows and typed text is dropped (F16).
     */
    public function testEditorPageLoadsRichTextScriptsForSampleModal(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', $this->editorUrl());

        self::assertResponseIsSuccessful();
        self::assertSelectorExists('#sampleTextModal [data-canvas-input-properties-target="sampleHost"]');
        self::assertSelectorExists('script[src*="editor/rich_text_runs"]');
        self::assertSelectorExists('script[src*="editor/rich_text_blocks"]');
    }

    public function testGroupedVariantRedirectsToGroupEditor(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', '/template-variant/' . TestDataFixture::GROUPED_PRESET_VARIANT_ID . '/editor');

        // Group-created variants are designed only in the group editor.
        self::assertResponseRedirects('/template-group/' . TestDataFixture::TEMPLATE_GROUP_1_ID . '/editor');
    }

    public function testEditorPageForbiddenForOtherUser(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_2_EMAIL);

        $client->request('GET', $this->editorUrl());

        self::assertResponseStatusCodeSame(403);
    }

    public function testSubmitPersistsCanvasAndInputs(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $crawler = $client->request('GET', $this->editorUrl());
        self::assertResponseIsSuccessful();

        // Derive the form's field prefix + CSRF token from the rendered page.
        $imageInputsName = $crawler->filter('[data-canvas-editor-target="imageInputs"]')->attr('name');
        self::assertIsString($imageInputsName);
        $prefix = substr($imageInputsName, 0, (int) strpos($imageInputsName, '['));
        $token = $crawler->filter('input[name="' . $prefix . '[_token]"]')->attr('value');
        self::assertIsString($token);

        $inputId = '00000000-0000-4000-8000-0000000000bb';
        $canvas = json_encode([
            'version' => '5.2.4',
            'objects' => [[
                'type' => 'Textbox',
                'inputId' => $inputId,
                'text' => 'Nadpis',
                'left' => 10, 'top' => 10, 'width' => 300,
            ]],
            'backgroundImage' => null,
        ], JSON_THROW_ON_ERROR);
        $textInputs = json_encode([[
            'inputId' => $inputId,
            'name' => 'Nadpis',
            'maxLength' => 40,
            'locked' => false,
            'uppercase' => false,
            'description' => null,
            'hidable' => false,
        ]], JSON_THROW_ON_ERROR);

        $client->request('POST', $this->editorUrl(), [
            $prefix => [
                'canvas' => $canvas,
                'textInputs' => $textInputs,
                'imageInputs' => '[]',
                'imagePreview' => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=',
                '_token' => $token,
            ],
        ], [], ['HTTP_ACCEPT' => 'application/json']);

        self::assertResponseIsSuccessful();

        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $variant = $this->loadVariant();

        self::assertStringContainsString('Nadpis', $variant->canvas);
        self::assertCount(1, $variant->inputs);
        self::assertSame($inputId, $variant->inputs[0]->inputId);
        self::assertSame(40, $variant->inputs[0]->maxLength);
        self::assertSame('custom-templates/preview/' . TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID . '.png', $variant->previewImagePath);
    }

    /**
     * The editor uploads the thumbnail as a binary PNG file next to the form
     * (`imagePreviewFile`, Sentry WEB-4X); the legacy base64 field is empty.
     */
    public function testSubmitStoresBinaryPreviewFile(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        [$prefix, $token] = $this->formPrefixAndToken($client);

        $png = base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=', true);
        self::assertIsString($png);
        $path = tempnam(sys_get_temp_dir(), 'preview');
        self::assertIsString($path);
        file_put_contents($path, $png);

        $client->request('POST', $this->editorUrl(), [
            $prefix => [
                'canvas' => '{"version":"5.2.4","objects":[]}',
                'textInputs' => '[]',
                'imageInputs' => '[]',
                'imagePreview' => '',
                '_token' => $token,
            ],
        ], [
            'imagePreviewFile' => new UploadedFile($path, 'preview.png', 'image/png', null, true),
        ], ['HTTP_ACCEPT' => 'application/json']);

        self::assertResponseIsSuccessful();

        self::getContainer()->get(EntityManagerInterface::class)->clear();
        self::assertSame('custom-templates/preview/' . TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID . '.png', $this->loadVariant()->previewImagePath);
    }

    /**
     * A save the form refuses (here: an expired CSRF token) is answered in
     * the save contract — not with the editor page and 200, which the editor
     * could only report as a generic failure.
     */
    public function testRefusedJsonSaveAnswersJsonError(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        [$prefix] = $this->formPrefixAndToken($client);

        $client->request('POST', $this->editorUrl(), [
            $prefix => [
                'canvas' => '{"version":"5.2.4","objects":[]}',
                'textInputs' => '[]',
                'imageInputs' => '[]',
                '_token' => 'expired',
            ],
        ], [], ['HTTP_ACCEPT' => 'application/json']);

        self::assertResponseStatusCodeSame(400);
        $payload = json_decode((string) $client->getResponse()->getContent(), true);
        self::assertIsArray($payload);
        self::assertSame('error', $payload['status']);
        self::assertSame('csrf', $payload['code']);
    }

    /**
     * @return array{string, string}
     */
    private function formPrefixAndToken(\Symfony\Bundle\FrameworkBundle\KernelBrowser $client): array
    {
        $crawler = $client->request('GET', $this->editorUrl());
        self::assertResponseIsSuccessful();

        $imageInputsName = $crawler->filter('[data-canvas-editor-target="imageInputs"]')->attr('name');
        self::assertIsString($imageInputsName);
        $prefix = substr($imageInputsName, 0, (int) strpos($imageInputsName, '['));
        $token = $crawler->filter('input[name="' . $prefix . '[_token]"]')->attr('value');
        self::assertIsString($token);

        return [$prefix, $token];
    }

    /**
     * Ported from the retired social editor suite: submitting the editor form
     * persists image-placeholder metadata (the `imageInputs` JSONB column)
     * alongside the canvas.
     */
    public function testSubmitPersistsImageInputs(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $crawler = $client->request('GET', $this->editorUrl());
        self::assertResponseIsSuccessful();

        // Derive the form's field prefix + CSRF token from the rendered page.
        $imageInputsName = $crawler->filter('[data-canvas-editor-target="imageInputs"]')->attr('name');
        self::assertIsString($imageInputsName);
        $prefix = substr($imageInputsName, 0, (int) strpos($imageInputsName, '['));
        $token = $crawler->filter('input[name="' . $prefix . '[_token]"]')->attr('value');
        self::assertIsString($token);

        $inputId = '00000000-0000-4000-8000-0000000000aa';
        $canvas = json_encode([
            'version' => '5.2.4',
            'objects' => [[
                'type' => 'Image',
                'inputId' => $inputId,
                'imagePlaceholder' => true,
                'left' => 10, 'top' => 10, 'width' => 100, 'height' => 100,
                'scaleX' => 1, 'scaleY' => 1, 'originX' => 'left', 'originY' => 'top',
            ]],
            'backgroundImage' => null,
        ], JSON_THROW_ON_ERROR);
        $imageInputs = json_encode([[
            'inputId' => $inputId,
            'name' => 'Logo',
            'description' => 'Your logo',
            'allowMove' => true,
            'allowResize' => false,
            'allowRotate' => true,
            'hidable' => true,
            'allowedDirectoryIds' => [TestDataFixture::FILE_DIRECTORY_ALLOWED_ID],
        ]], JSON_THROW_ON_ERROR);

        $client->request('POST', $this->editorUrl(), [
            $prefix => [
                'canvas' => $canvas,
                'textInputs' => '[]',
                'imageInputs' => $imageInputs,
                // The orchestrator always sends a non-empty preview data URI; an
                // empty string maps to null and trips the controller's assert.
                'imagePreview' => 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkAAIAAAoAAv/lxKUAAAAASUVORK5CYII=',
                '_token' => $token,
            ],
        ], [], ['HTTP_ACCEPT' => 'application/json']);

        self::assertResponseIsSuccessful();

        self::getContainer()->get(EntityManagerInterface::class)->clear();
        $variant = $this->loadVariant();

        self::assertCount(1, $variant->imageInputs);
        $input = $variant->imageInputs[0];
        self::assertSame($inputId, $input->inputId);
        self::assertSame('Logo', $input->name);
        self::assertSame('Your logo', $input->description);
        self::assertTrue($input->allowMove);
        self::assertFalse($input->allowResize);
        self::assertTrue($input->allowRotate);
        self::assertTrue($input->hidable);
        self::assertSame([TestDataFixture::FILE_DIRECTORY_ALLOWED_ID], $input->allowedDirectoryIds);
    }

    public function testFillPageRendersTemplateVariantFiller(): void
    {
        $client = self::createClient();
        TestingLogin::logInAsUser($client, TestDataFixture::USER_1_EMAIL);

        $client->request('GET', '/template-variant/' . TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID . '/export');

        self::assertResponseIsSuccessful();
        // The component is DEFERRED (loading="defer"): the page GET carries the
        // live stub + loading placeholder, and the content below arrives via
        // the follow-up Live request.
        self::assertSelectorExists('[data-controller~="live"]');
        self::assertSelectorTextContains('[data-controller~="live"]', 'Připravuji šablonu k vyplnění');

        $rendered = (string) $this->createLiveComponent(
            name: 'Template:VariantFiller',
            data: ['variant' => $this->loadVariant()],
            client: $client,
        )->render();
        $crawler = new Crawler($rendered);

        // The variant has image placeholders → the hybrid fill canvas is rendered
        // and the form posts to the template download route.
        self::assertCount(1, $crawler->filter('[data-controller~="variant-image-fill"]'));
        self::assertCount(1, $crawler->filter('form[action$="/template-variant/' . TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID . '/download"]'));

        // Both overlay switches start OFF (areas + name tags hidden, the
        // icons always shown) — the CSS gates on the two classes, so the
        // initial markup must NOT carry them while the switches are unchecked.
        self::assertCount(1, $crawler->filter('form.fill-form:not(.fill-highlight-on):not(.fill-captions-on)'));
        self::assertCount(1, $crawler->filter('#fill-highlight-toggle:not([checked])[data-action="change->variant-fill-overlay#toggleHighlight"]'));
        self::assertCount(1, $crawler->filter('#fill-captions-toggle:not([checked])[data-action="change->variant-fill-overlay#toggleCaptions"]'));
        // "Náhled" — clean-preview mode next to the switches (shared partial).
        self::assertCount(1, $crawler->filter('#fill-preview-toggle[aria-pressed="false"][data-action="variant-fill-overlay#togglePreview"]'));
        // Zpět / Znovu (fill_history.js) — shared partial, disabled until
        // the first edit.
        self::assertCount(1, $crawler->filter('button[disabled][data-variant-fill-overlay-target="undoButton"][data-action="variant-fill-overlay#undo"]'));
        self::assertCount(1, $crawler->filter('button[disabled][data-variant-fill-overlay-target="redoButton"][data-action="variant-fill-overlay#redo"]'));
    }

    private function loadVariant(): TemplateVariant
    {
        $repository = self::getContainer()->get(TemplateVariantRepository::class);

        return $repository->get(Uuid::fromString(TestDataFixture::CUSTOM_TEMPLATE_VARIANT_1_ID));
    }
}
