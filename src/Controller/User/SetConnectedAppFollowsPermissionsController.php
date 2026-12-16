<?php

declare(strict_types=1);

namespace WBoost\Web\Controller\User;

use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\CurrentUser;
use WBoost\Web\Entity\User;
use WBoost\Web\Message\OAuth2\SetOAuthClientFollowsPermissions;

/**
 * Lets an already connected application follow the account's permissions (or
 * stops it) without reconnecting it — the same consent the checkbox on the
 * consent screen gives, so POST + CSRF for the same reason. Only the CURRENT
 * user's own approval is ever touched.
 */
final class SetConnectedAppFollowsPermissionsController extends AbstractController
{
    public function __construct(
        readonly private MessageBusInterface $bus,
    ) {
    }

    #[Route(path: '/user-profile/connected-apps/follow-permissions', name: 'connected_app_follow_permissions', methods: ['POST'])]
    public function __invoke(Request $request, #[CurrentUser] User $user): Response
    {
        if (!$this->isCsrfTokenValid('connected_app_follow_permissions', $request->request->getString('_token'))) {
            throw $this->createAccessDeniedException('Invalid CSRF token.');
        }

        $clientIdentifier = $request->request->getString('clientIdentifier');

        if ($clientIdentifier === '') {
            throw $this->createNotFoundException('No client was named.');
        }

        $follows = $request->request->has('follow');

        $this->bus->dispatch(new SetOAuthClientFollowsPermissions($user->id, $clientIdentifier, $follows));

        $this->addFlash('success', $follows
            ? 'Aplikace má teď všechna oprávnění vašeho účtu. V AI aplikaci otevřete nový chat, aby je načetla.'
            : 'Nová oprávnění už aplikace automaticky nedostane.');

        return $this->redirectToRoute('connected_apps');
    }
}
