<?php

declare(strict_types=1);

namespace WBoost\Web\Message\OAuth2;

use Ramsey\Uuid\UuidInterface;

/**
 * The user flipped "Přidávat nová oprávnění automaticky" for one connected
 * application — {@see \WBoost\Web\Entity\OAuthClientApproval::$followsPermissions}.
 */
readonly final class SetOAuthClientFollowsPermissions
{
    public function __construct(
        public UuidInterface $userId,
        public string $clientIdentifier,
        public bool $follows,
    ) {
    }
}
