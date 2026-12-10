<?php

declare(strict_types=1);

namespace WBoost\Web\Controller\TemplateGroup;

use Symfony\Bridge\Doctrine\Attribute\MapEntity;
use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Messenger\Exception\HandlerFailedException;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;
use WBoost\Web\Entity\TemplateGroup;
use WBoost\Web\Entity\TemplateVariant;
use WBoost\Web\Exceptions\InvalidTemplateDocumentChange;
use WBoost\Web\Message\Template\DeleteTemplateVariant;
use WBoost\Web\Services\Security\TemplateGroupVoter;

/**
 * Removes ONE format (member variant) of a synchronized template — the
 * „Rozměry“ dialog of the group editor. The variant is deleted for good
 * (its export history cascades), exactly like the plain variant delete;
 * removing the last format is allowed and leaves the group empty (the
 * editor then shows its empty state with „Přidat rozměr“). Designers only:
 * TemplateGroupVoter::EDIT = ProjectVoter::DESIGN.
 */
final class DeleteTemplateGroupDimensionController extends AbstractController
{
    public const string CSRF_TOKEN_ID = 'delete_template_group_dimension';

    public function __construct(
        readonly private MessageBusInterface $bus,
    ) {
    }

    #[Route(path: '/template-group/{groupId}/variant/{variantId}/delete', name: 'delete_template_group_dimension', methods: ['POST'])]
    #[IsGranted(TemplateGroupVoter::EDIT, 'group')]
    public function __invoke(
        #[MapEntity(id: 'groupId')]
        TemplateGroup $group,
        #[MapEntity(id: 'variantId')]
        TemplateVariant $variant,
        Request $request,
    ): Response {
        // Only the group's OWN members — a manually added variant on the
        // grouped template is not a format of the group.
        if ($variant->group === null || !$variant->group->id->equals($group->id)) {
            throw $this->createNotFoundException();
        }

        $editorUrl = $this->generateUrl('template_group_editor', ['groupId' => $group->id]);

        if (!$this->isCsrfTokenValid(self::CSRF_TOKEN_ID, $request->request->getString('_token'))) {
            $this->addFlash('danger', 'Platnost stránky vypršela, zkuste to prosím znovu.');

            return $this->redirect($editorUrl);
        }

        $label = sprintf('%s (%d × %d px)', $variant->dimension->label(), $variant->dimension->width(), $variant->dimension->height());

        try {
            $this->bus->dispatch(new DeleteTemplateVariant($variant->id));
        } catch (HandlerFailedException $failedException) {
            $realException = $failedException->getPrevious();

            if (!$realException instanceof InvalidTemplateDocumentChange) {
                throw $failedException;
            }

            $this->addFlash('danger', $realException->getMessage());

            return $this->redirect($editorUrl);
        }

        $this->addFlash('success', sprintf('Rozměr %s odstraněn.', $label));

        return $this->redirect($editorUrl);
    }
}
