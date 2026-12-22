<?php

declare(strict_types=1);

namespace WBoost\Web\Api\Templates;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use Doctrine\ORM\EntityManagerInterface;
use Ramsey\Uuid\Uuid;
use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;
use Symfony\Component\Routing\Generator\UrlGeneratorInterface;
use Symfony\Component\Security\Core\Exception\AuthenticationException;
use WBoost\Web\Entity\Template;
use WBoost\Web\Entity\TemplateDocumentPage;
use WBoost\Web\Entity\TemplateVariant;
use WBoost\Web\Entity\FileDirectory;
use WBoost\Web\Entity\User;
use WBoost\Web\Exceptions\ProjectNotFound;
use WBoost\Web\Repository\ProjectRepository;
use WBoost\Web\Services\Security\ProjectVoter;
use WBoost\Web\Services\SocialNetwork\CanvasPlaceholderGeometry;
use WBoost\Web\Services\SocialNetwork\PlaceholderAllowedDirectories;
use WBoost\Web\Services\SocialNetwork\ResolveRichTextOptions;
use WBoost\Web\Services\SocialNetwork\TextInputObjectBinder;
use WBoost\Web\Services\UploaderHelper;
use WBoost\Web\Services\SocialNetwork\FillMovableElements;
use WBoost\Web\Services\SocialNetwork\FillTextPlaceholders;
use WBoost\Web\Services\Template\RepeatableRows;
use WBoost\Web\Services\Template\ApiRepeatableRows;
use WBoost\Web\Value\CanvasContainer;
use WBoost\Web\Value\EditorImageInput;
use WBoost\Web\Value\EditorTextInput;
use WBoost\Web\Value\ResolvedCanvasContainer;
use WBoost\Web\Value\ResolvedListStyle;
use WBoost\Web\Value\RichTextFontOption;
use WBoost\Web\Value\ShapeColorInput;
use WBoost\Web\Value\TextBackground;
use WBoost\Web\Value\PlaceholderFrame;

/**
 * @implements ProviderInterface<TemplateResponse>
 */
final readonly class TemplatesProvider implements ProviderInterface
{
    public function __construct(
        private Security $security,
        private EntityManagerInterface $entityManager,
        private UrlGeneratorInterface $urlGenerator,
        private UploaderHelper $uploaderHelper,
        private ProjectRepository $projectRepository,
        private CanvasPlaceholderGeometry $placeholderGeometry,
        private TextInputObjectBinder $textInputObjectBinder,
        private PlaceholderAllowedDirectories $allowedDirectories,
        private ResolveRichTextOptions $resolveRichTextOptions,
        private FillMovableElements $movableElements,
    ) {
    }

    /**
     * @param array<string, mixed> $uriVariables
     * @param array<string, mixed> $context
     * @return list<TemplateResponse>
     */
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): array
    {
        $user = $this->security->getUser();

        if (!$user instanceof User) {
            throw new AuthenticationException();
        }

        $projectId = $uriVariables['projectId'] ?? null;

        if (!is_string($projectId) || !Uuid::isValid($projectId)) {
            throw new BadRequestHttpException('Invalid project id.');
        }

        try {
            $project = $this->projectRepository->get(Uuid::fromString($projectId));
        } catch (ProjectNotFound) {
            throw new NotFoundHttpException();
        }

        // Same visibility rule as the web UI (ProjectVoter): owner, admin, or
        // a user the project is shared with. 404 (not 403) so foreign
        // projects' existence isn't leaked.
        if (!$this->security->isGranted(ProjectVoter::VIEW, $project)) {
            throw new NotFoundHttpException();
        }

        /** @var list<Template> $templates */
        $templates = $this->entityManager->createQueryBuilder()
            ->select('t')
            ->from(Template::class, 't')
            ->where('t.project = :project')
            ->setParameter('project', $project->id->toString())
            ->orderBy('t.position', 'ASC')
            ->addOrderBy('t.createdAt', 'ASC')
            ->getQuery()
            ->getResult();

        /** @var list<TemplateDocumentPage> $pages */
        $pages = $this->entityManager->createQueryBuilder()
            ->select('page', 'document')
            ->from(TemplateDocumentPage::class, 'page')
            ->join('page.document', 'document')
            ->where('document.project = :project')
            ->setParameter('project', $project->id->toString())
            ->getQuery()
            ->getResult();

        $pageByTemplate = [];
        foreach ($pages as $page) {
            $pageByTemplate[$page->template->id->toString()] = $page;
        }

        return array_map(
            fn (Template $template): TemplateResponse => $this->buildTemplate($template, $pageByTemplate[$template->id->toString()] ?? null),
            $templates,
        );
    }

    private function buildTemplate(Template $template, null|TemplateDocumentPage $page = null): TemplateResponse
    {
        $variants = array_values(array_map(
            fn (TemplateVariant $variant): TemplateVariantResponse => $this->buildVariant($variant),
            $template->variants(),
        ));

        return new TemplateResponse(
            id: $template->id->toString(),
            name: $template->name,
            position: $template->position,
            categoryId: $template->category?->id->toString(),
            categoryName: $template->category?->name,
            createdAt: $template->createdAt,
            variants: $variants,
            group: $template->group !== null
                ? new TemplateGroupRefResponse($template->group->id->toString(), $template->group->name, self::groupRepeatableRows($variants))
                : null,
            document: $page !== null
                ? new TemplateDocumentRefResponse($page->document->id->toString(), $page->document->name, $page->position, $page->id->toString())
                : null,
        );
    }

    /**
     * Public: the multi-page documents API presents each page's variant in
     * exactly this shape.
     */
    public function buildVariant(TemplateVariant $variant): TemplateVariantResponse
    {
        $decoded = json_decode($variant->canvas, true);
        /** @var array<string, mixed> $canvas */
        $canvas = is_array($decoded) ? $decoded : [];
        $frames = $this->textInputObjectBinder->framesByInputId($canvas, $variant->inputs);
        $containers = CanvasContainer::collectionFromCanvas($canvas);

        // Repeatable rows of the AUTHORED design: how many fit by designed
        // geometry — computed once, shown on the container and the row.
        $fitsRows = [];
        foreach ($containers as $container) {
            if ($container->repeat !== null) {
                $fitsRows[$container->id] = RepeatableRows::designedCapacity($variant, $container->id);
            }
        }

        return new TemplateVariantResponse(
            id: $variant->id->toString(),
            dimension: $variant->dimension->label(),
            preset: $variant->dimension->preset?->value,
            unit: $variant->dimension->unit->value,
            unitWidth: $variant->dimension->unitWidth,
            unitHeight: $variant->dimension->unitHeight,
            width: $variant->dimension->width(),
            height: $variant->dimension->height(),
            previewImageUrl: $variant->previewImagePath !== null
                ? $this->uploaderHelper->getPublicPath($variant->previewImagePath)
                : null,
            backgroundImageUrl: $variant->backgroundImage !== null
                ? $this->uploaderHelper->getPublicPath($variant->backgroundImage)
                : null,
            thumbnailUrl: $this->urlGenerator->generate(
                'api_template_variant_thumbnail',
                ['variantId' => $variant->id->toString()],
                UrlGeneratorInterface::ABSOLUTE_URL,
            ),
            exportUrl: $this->urlGenerator->generate(
                'api_template_variant_export',
                ['id' => $variant->id->toString()],
                UrlGeneratorInterface::ABSOLUTE_URL,
            ),
            inputs: $this->buildTextInputs($variant, $canvas, $containers),
            imageInputs: $this->buildImageInputs($variant, $containers),
            containers: $this->buildContainers($containers, $frames, $variant->inputs, FillTextPlaceholders::decorativeMemberTops($canvas, $containers), $this->placeholderGeometry->slotFramesByInputId($canvas), $fitsRows),
            richTextOptions: $this->buildRichTextOptions($variant),
            groupMember: $variant->group !== null,
            shapeInputs: $this->buildShapeInputs($canvas),
            printFormat: $variant->dimension->isPrintFormat(),
            bleedMm: $variant->dimension->bleedMm,
            cropMarks: $variant->dimension->cropMarks,
            movableElements: $this->buildMovableElements($variant),
            repeatableRows: self::buildRepeatableRows($variant, $fitsRows),
        );
    }

    /**
     * The repeatable rows of the variant ({@see ApiRepeatableRows::describe()}
     * — fillable members + every row's ids, read off the EXPANDED design,
     * exactly what the `rows` bodies are applied against).
     *
     * @param array<string, null|int> $fitsRows row id → designed capacity
     * @return list<TemplateVariantRepeatableRowResponse>
     */
    private static function buildRepeatableRows(TemplateVariant $variant, array $fitsRows): array
    {
        $result = [];

        foreach (ApiRepeatableRows::describe($variant) as $row) {
            $repeat = $row['row']->repeat;
            \assert($repeat !== null);

            $result[] = new TemplateVariantRepeatableRowResponse(
                containerId: $row['row']->id,
                parentContainerId: $row['parentId'],
                name: $row['row']->name,
                repeat: $repeat->toArray(),
                fitsRows: $fitsRows[$row['row']->id] ?? null,
                members: array_map(
                    static fn (array $member): TemplateVariantRepeatableRowMemberResponse => new TemplateVariantRepeatableRowMemberResponse($member['id'], $member['kind'], $member['name']),
                    $row['members'],
                ),
                slots: array_map(
                    static fn (array $slot): TemplateVariantRepeatableRowSlotResponse => new TemplateVariantRepeatableRowSlotResponse($slot['index'], $slot['containerId'], $slot['ids']),
                    $row['slots'],
                ),
            );
        }

        return $result;
    }

    /**
     * The group fill's rows: ONE shared count per row across the member
     * dimensions — `fitsRows` is the SMALLEST member's estimate (Jan,
     * 2026-11-09: the smallest size decides).
     *
     * @param list<TemplateVariantResponse> $variants
     * @return list<TemplateGroupRepeatableRowResponse>
     */
    private static function groupRepeatableRows(array $variants): array
    {
        /** @var array<string, array{repeat: array{max: int, min: int, default: int}, fitsRows: null|int}> $rows */
        $rows = [];

        foreach ($variants as $variant) {
            if (!$variant->groupMember) {
                continue;
            }

            foreach ($variant->repeatableRows as $row) {
                $known = $rows[$row->containerId] ?? null;
                $fits = $known === null
                    ? $row->fitsRows
                    : ($known['fitsRows'] === null ? $row->fitsRows : ($row->fitsRows === null ? $known['fitsRows'] : min($known['fitsRows'], $row->fitsRows)));
                $rows[$row->containerId] = ['repeat' => $known['repeat'] ?? $row->repeat, 'fitsRows' => $fits];
            }
        }

        $result = [];
        foreach ($rows as $containerId => $row) {
            $result[] = new TemplateGroupRepeatableRowResponse((string) $containerId, $row['repeat'], $row['fitsRows']);
        }

        return $result;
    }

    /**
     * The user-movable elements — the fill page's rows
     * ({@see FillMovableElements}, the single eligibility source) measured on
     * the EXPANDED variant, exactly what the strict `offsets` validation of
     * preview / export measures against.
     *
     * @return list<TemplateVariantMovableElementResponse>
     */
    private function buildMovableElements(TemplateVariant $variant): array
    {
        return self::movableElementResponses($this->movableElements->forVariant(RepeatableRows::expand($variant), []));
    }

    /**
     * @param array<string, array{id: string, kind: string, designerName: null|string, frame: array{x: float, y: float, width: float, height: float}, allowance: array{vertical: bool, horizontal: bool, maxUp: null|float, maxDown: null|float, maxLeft: null|float, maxRight: null|float, offCanvas?: false}, bounds: array{minX: float, maxX: float, minY: float, maxY: float}, members: list<string>, name: string, echo: bool, hints: array{vertical: null|string, horizontal: null|string}}> $rows
     *
     * @return list<TemplateVariantMovableElementResponse>
     */
    public static function movableElementResponses(array $rows): array
    {
        $result = [];

        foreach ($rows as $row) {
            $allowance = $row['allowance'];
            $result[] = new TemplateVariantMovableElementResponse(
                id: $row['id'],
                kind: $row['kind'],
                name: $row['designerName'],
                frame: new TemplateVariantInputFrameResponse($row['frame']['x'], $row['frame']['y'], $row['frame']['width'], $row['frame']['height']),
                vertical: $allowance['vertical'],
                horizontal: $allowance['horizontal'],
                limits: ['up' => $allowance['maxUp'], 'down' => $allowance['maxDown'], 'left' => $allowance['maxLeft'], 'right' => $allowance['maxRight']],
                range: $row['bounds'],
                memberIds: $row['members'],
                offCanvas: ($allowance['offCanvas'] ?? true) !== false,
            );
        }

        return $result;
    }

    /**
     * The measuring part of a text's „Pozadí textu“ (see
     * {@see TemplateVariantInputTextStyleResponse::$background}).
     *
     * @param null|array<string, mixed> $textBackground
     * @return null|array{padding: array{top: float, right: float, bottom: float, left: float}, gap: float, fixedHeight: null|float}
     */
    private static function backgroundGeometry(null|array $textBackground): null|array
    {
        $background = $textBackground !== null ? TextBackground::fromRaw($textBackground) : null;
        if ($background === null) {
            return null;
        }

        return [
            'padding' => [
                'top' => $background->paddingTop,
                'right' => $background->paddingRight,
                'bottom' => $background->paddingBottom,
                'left' => $background->paddingLeft,
            ],
            'gap' => $background->gap,
            'fixedHeight' => $background->fixedHeight,
        ];
    }

    /**
     * @param array<string, mixed> $canvas
     * @return list<TemplateVariantShapeInputResponse>
     */
    private function buildShapeInputs(array $canvas): array
    {
        $objects = is_array($canvas['objects'] ?? null) ? $canvas['objects'] : [];
        $result = [];

        foreach ($objects as $index => $object) {
            if (!is_array($object)) {
                continue;
            }

            $input = ShapeColorInput::fromObject($object);
            if ($input === null || isset($result[$input->inputId])) {
                continue;
            }

            $frame = $this->placeholderGeometry->frameFromObject($object);

            $result[$input->inputId] = new TemplateVariantShapeInputResponse(
                id: $input->inputId,
                name: $input->name,
                target: $input->target->value,
                defaultColor: $input->defaultColor,
                colorOptions: $input->colorOptions(),
                freeColor: $input->freeColor,
                frame: $frame !== null
                    ? new TemplateVariantImageInputFrameResponse($frame->x, $frame->y, $frame->width, $frame->height)
                    : null,
                layerIndex: (int) $index,
            );
        }

        return array_values($result);
    }

    /**
     * Fonts + swatches for the variant's WYSIWYG inputs. Computed (fonts +
     * manuals queries) only when the variant actually has a rich input.
     */
    private function buildRichTextOptions(TemplateVariant $variant): null|RichTextOptionsResponse
    {
        $hasRichInput = false;
        foreach ($variant->inputs as $input) {
            if ($input->richText && !$input->locked) {
                $hasRichInput = true;
                break;
            }
        }

        if (!$hasRichInput) {
            return null;
        }

        $options = $this->resolveRichTextOptions->forVariant($variant);

        return new RichTextOptionsResponse(
            fonts: array_map(
                static fn (RichTextFontOption $font): RichTextFontOptionResponse => new RichTextFontOptionResponse(
                    family: $font->family,
                    fontName: $font->fontName,
                    faceName: $font->faceName,
                    weight: $font->weight,
                    style: $font->style,
                    url: $font->url,
                ),
                $options->fonts,
            ),
            colors: $options->colors,
        );
    }

    /**
     * @param array<string, mixed> $canvas
     * @param list<CanvasContainer> $containers
     * @return list<TemplateVariantInputResponse>
     */
    private function buildTextInputs(TemplateVariant $variant, array $canvas, array $containers): array
    {
        $frames = $this->textInputObjectBinder->framesByInputId($canvas, $variant->inputs);
        $textStyles = $this->textInputObjectBinder->textStylesByInputId($canvas, $variant->inputs);
        $layerIndexes = $this->textInputObjectBinder->layerIndexesByInputId($canvas, $variant->inputs);

        $containerIdByInputId = [];
        foreach ($containers as $container) {
            foreach ($container->memberInputIds as $memberInputId) {
                $containerIdByInputId[$memberInputId] ??= $container->id;
            }
        }

        // Per-input font options — computed (fonts + manuals queries) only
        // when some input can actually switch fonts.
        $fontOptions = null;
        foreach ($variant->inputs as $input) {
            if (!$input->locked && ($input->richText || $input->offersFontChoice())) {
                $fontOptions = $this->resolveRichTextOptions->forVariant($variant);
                break;
            }
        }

        return array_values(array_map(
            function (EditorTextInput $input) use ($frames, $textStyles, $containerIdByInputId, $layerIndexes, $fontOptions): TemplateVariantInputResponse {
                $frame = $frames[$input->inputId] ?? null;
                $textStyle = $textStyles[$input->inputId] ?? null;

                // Rich inputs always list their whitelist; a plain input only
                // when the designer opened it up AND an extra face resolved —
                // null, not a one-entry list, when there is nothing to switch to.
                $inputFontOptions = null;
                if ($fontOptions !== null && !$input->locked && ($input->richText || $fontOptions->offersFontSwitch($input))) {
                    $inputFontOptions = array_map(
                        static fn (RichTextFontOption $font): RichTextFontOptionResponse => new RichTextFontOptionResponse(
                            family: $font->family,
                            fontName: $font->fontName,
                            faceName: $font->faceName,
                            weight: $font->weight,
                            style: $font->style,
                            url: $font->url,
                        ),
                        $fontOptions->fontOptionsFor($input->inputId),
                    );
                }

                $listStyle = null;
                if ($input->richText && $input->lists) {
                    $resolved = ResolvedListStyle::resolve(
                        $input,
                        fontSize: (float) ($textStyle['fontSize'] ?? 40),
                        lineHeight: (float) ($textStyle['lineHeight'] ?? 1.16),
                    );
                    $listStyle = new TemplateVariantListStyleResponse(
                        bullet: $resolved->bullet,
                        bulletImageUrl: $resolved->bulletImage !== null
                            ? $this->uploaderHelper->getPublicPath($resolved->bulletImage)
                            : null,
                        indent: $resolved->indent,
                        itemSpacing: $resolved->itemSpacing,
                        blockSpacing: $resolved->blockSpacing,
                        checkboxImageUrl: $resolved->checkboxImage !== null
                            ? $this->uploaderHelper->getPublicPath($resolved->checkboxImage)
                            : null,
                        checkboxCheckedImageUrl: $resolved->checkboxCheckedImage !== null
                            ? $this->uploaderHelper->getPublicPath($resolved->checkboxCheckedImage)
                            : null,
                    );
                }

                return new TemplateVariantInputResponse(
                    id: $input->inputId,
                    name: $input->name,
                    maxLength: $input->maxLength,
                    locked: $input->locked,
                    uppercase: $input->uppercase,
                    description: $input->description,
                    hidable: $input->hidable,
                    richText: $input->richText,
                    lists: $input->richText && $input->lists,
                    listStyle: $listStyle,
                    listCheckboxes: $input->richText && $input->lists && $input->listCheckboxes,
                    checklist: $input->checklist
                        ? new TemplateVariantChecklistResponse(
                            toggle: $input->checklistToggle,
                            editText: $input->checklistEditText,
                            addItems: $input->checklistAdd,
                            removeItems: $input->checklistRemove,
                        )
                        : null,
                    sampleValue: $input->sampleValue,
                    frame: $frame !== null
                        ? new TemplateVariantInputFrameResponse(
                            $frame->x,
                            $frame->y,
                            $frame->width,
                            $frame->height,
                        )
                        : null,
                    containerId: $containerIdByInputId[$input->inputId] ?? null,
                    fontOptions: $inputFontOptions,
                    colorOptions: $input->richText && !$input->locked ? $input->allowedColors : null,
                    textStyle: $textStyle !== null
                        ? new TemplateVariantInputTextStyleResponse(
                            fontFamily: $textStyle['fontFamily'],
                            fontSize: $textStyle['fontSize'],
                            lineHeight: $textStyle['lineHeight'],
                            charSpacing: $textStyle['charSpacing'],
                            textAlign: $textStyle['textAlign'],
                            background: self::backgroundGeometry($textStyle['textBackground']),
                        )
                        : null,
                    layerIndex: $layerIndexes[$input->inputId] ?? null,
                );
            },
            $variant->inputs,
        ));
    }

    /**
     * Container definitions with the zone anchor resolved — see
     * {@see ResolvedCanvasContainer::collection()}, the single implementation
     * this listing shares with the MCP `describe_variant` tool. Only the
     * mapping into the transport DTO lives here: the two surfaces describe the
     * same design, so they must not be able to disagree about where a
     * container sits or which members it publishes.
     *
     * @param list<CanvasContainer> $containers
     * @param array<string, \WBoost\Web\Value\PlaceholderFrame> $frames
     * @param array<EditorTextInput> $inputs
     * @param array<string, float> $decorationTops decorative member tops (hidable decoration-only containers)
     * @param array<string, PlaceholderFrame> $imageFrames fillable image-slot frames (plan P2a)
     * @param array<string, null|int> $fitsRows repeatable row id → designed capacity
     * @return list<TemplateVariantContainerResponse>
     */
    private function buildContainers(array $containers, array $frames, array $inputs, array $decorationTops = [], array $imageFrames = [], array $fitsRows = []): array
    {
        $repeats = [];
        foreach ($containers as $container) {
            if ($container->repeat !== null) {
                $repeats[$container->id] = $container->repeat->toArray();
            }
        }

        return array_map(
            static fn (ResolvedCanvasContainer $container): TemplateVariantContainerResponse => new TemplateVariantContainerResponse(
                id: $container->id,
                maxHeight: $container->maxHeight,
                y: $container->y,
                memberInputIds: $container->memberInputIds,
                memberContainerIds: $container->memberContainerIds,
                gap: $container->gap,
                spaceAfter: $container->spaceAfter,
                nested: $container->nested,
                hidable: $container->hidable,
                name: $container->name,
                memberImageInputIds: $container->memberImageInputIds,
                repeat: $repeats[$container->id] ?? null,
                fitsRows: isset($repeats[$container->id]) ? ($fitsRows[$container->id] ?? null) : null,
                follows: $container->follows,
                minHeight: $container->minHeight,
            ),
            ResolvedCanvasContainer::collection($containers, $frames, $inputs, $decorationTops, $imageFrames),
        );
    }

    /**
     * @param list<CanvasContainer> $containers
     * @return list<TemplateVariantImageInputResponse>
     */
    private function buildImageInputs(TemplateVariant $variant, array $containers = []): array
    {
        $decoded = json_decode($variant->canvas, true);
        $canvas = is_array($decoded) ? $decoded : [];
        $objects = $this->placeholderGeometry->placeholderObjectsByInputId($canvas);
        $layerIndexes = $this->placeholderGeometry->placeholderObjectIndexesByInputId($canvas);
        $projectId = $variant->template->project->id;

        // The container a slot flows in (plan P2a), like inputs[].containerId.
        $containerIdByInputId = [];
        foreach ($containers as $container) {
            foreach ($container->memberInputIds as $memberInputId) {
                $containerIdByInputId[$memberInputId] ??= $container->id;
            }
        }

        return array_values(array_map(
            function (EditorImageInput $input) use ($objects, $layerIndexes, $projectId, $variant, $containerIdByInputId): TemplateVariantImageInputResponse {
                $object = $objects[$input->inputId] ?? null;

                $frame = null;
                $defaultImageUrl = null;

                if ($object !== null) {
                    if ($input->isBackground) {
                        // Background slot: the frame IS the canvas (+ its print
                        // bleed, negative origin) — the designed object's
                        // cover-fit bbox overflows it, and a fill re-covers
                        // that whole box anyway.
                        $cover = PlaceholderFrame::backgroundCover($variant->dimension);
                        $frame = new TemplateVariantImageInputFrameResponse(
                            $cover->x,
                            $cover->y,
                            $cover->width,
                            $cover->height,
                        );
                    } else {
                        $placeholderFrame = $this->placeholderGeometry->frameFromObject($object);
                        if ($placeholderFrame !== null) {
                            $frame = new TemplateVariantImageInputFrameResponse(
                                $placeholderFrame->x,
                                $placeholderFrame->y,
                                $placeholderFrame->width,
                                $placeholderFrame->height,
                            );
                        }
                    }

                    $defaultImageUrl = $this->defaultImageUrl($object);
                }

                return new TemplateVariantImageInputResponse(
                    id: $input->inputId,
                    name: $input->name,
                    description: $input->description,
                    allowMove: $input->allowMove,
                    allowResize: $input->allowResize,
                    allowRotate: $input->allowRotate,
                    hidable: $input->hidable,
                    allowedDirectoryIds: $input->allowedDirectoryIds,
                    directories: array_map(
                        static fn (FileDirectory $directory): PlaceholderDirectoryResponse => new PlaceholderDirectoryResponse(
                            id: $directory->id->toString(),
                            name: $directory->name,
                        ),
                        $this->allowedDirectories->resolve($input, $projectId),
                    ),
                    includesRoot: $this->allowedDirectories->includesRoot($input),
                    frame: $frame,
                    defaultImageUrl: $defaultImageUrl,
                    layerIndex: $layerIndexes[$input->inputId] ?? null,
                    isBackground: $input->isBackground,
                    containerId: $input->isBackground ? null : ($containerIdByInputId[$input->inputId] ?? null),
                );
            },
            $variant->imageInputs,
        ));
    }

    /**
     * @param array<array-key, mixed> $object
     */
    private function defaultImageUrl(array $object): null|string
    {
        $assetPath = $object['assetPath'] ?? null;
        if (is_string($assetPath) && $assetPath !== '') {
            return $this->uploaderHelper->getPublicPath($assetPath);
        }

        $src = $object['src'] ?? null;
        if (is_string($src) && $src !== '' && !str_starts_with($src, 'data:')) {
            return $src;
        }

        return null;
    }
}
