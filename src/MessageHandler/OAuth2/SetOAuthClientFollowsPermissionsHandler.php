<?php

declare(strict_types=1);

namespace WBoost\Web\MessageHandler\OAuth2;

use Symfony\Component\Messenger\Attribute\AsMessageHandler;
use WBoost\Web\Exceptions\UserNotFound;
use WBoost\Web\Message\OAuth2\SetOAuthClientFollowsPermissions;
use WBoost\Web\Repository\OAuthClientApprovalRepository;
use WBoost\Web\Repository\UserRepository;

#[AsMessageHandler]
readonly final class SetOAuthClientFollowsPermissionsHandler
{
    public function __construct(
        private OAuthClientApprovalRepository $approvals,
        private UserRepository $userRepository,
    ) {
    }

    /**
     * An application with no approval (disconnected in another tab) is left
     * alone: this changes a connection, it never creates one.
     *
     * @throws UserNotFound
     */
    public function __invoke(SetOAuthClientFollowsPermissions $message): void
    {
        $user = $this->userRepository->getById($message->userId);

        $this->approvals->findFor($user, $message->clientIdentifier)?->followPermissions($message->follows);
    }
}
