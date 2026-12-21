<?php

declare(strict_types=1);

namespace WBoost\Web\Services\FacebookPage;

use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use WBoost\Web\Entity\User;

/**
 * Whether the project Facebook Page connect + publish flow is on: for every
 * signed-in user since Meta approved the app (App Review, 2026-12-21).
 *
 * - Off without `INSTAGRAM_META_APP_ID` / `INSTAGRAM_META_APP_SECRET` (the one
 *   Meta app) or `FACEBOOK_PAGES_LOGIN_CONFIG_ID`; in prod also off while
 *   `SOCIAL_TOKEN_ENCRYPTION_KEY` is empty or the committed dev key.
 *
 * Where it is off the fill page keeps the older personal Facebook link
 * (user profile → own Pages) where that is connected.
 */
readonly final class FacebookPagePublishing
{
    /** The development key committed in `.env` — public, so never good enough in prod. */
    private const string DEV_ENCRYPTION_KEY = 'Oe9omNp9iaQgTR3NVOzC+CfqmgVnIgEUrd75mEIXOoA=';

    public function __construct(
        private Security $security,
        #[Autowire('%env(INSTAGRAM_META_APP_ID)%')]
        private string $appId,
        #[Autowire('%env(INSTAGRAM_META_APP_SECRET)%')]
        #[\SensitiveParameter]
        private string $appSecret,
        #[Autowire('%env(FACEBOOK_PAGES_LOGIN_CONFIG_ID)%')]
        private string $configId,
        #[Autowire('%env(SOCIAL_TOKEN_ENCRYPTION_KEY)%')]
        #[\SensitiveParameter]
        private string $encryptionKey = '',
        #[Autowire('%kernel.environment%')]
        private string $environment = 'prod',
    ) {
    }

    public function isConfigured(): bool
    {
        if ($this->appId === '' || $this->appSecret === '' || $this->configId === '') {
            return false;
        }

        if ($this->environment === 'prod') {
            return $this->encryptionKey !== '' && $this->encryptionKey !== self::DEV_ENCRYPTION_KEY;
        }

        return true;
    }

    public function isAvailable(): bool
    {
        return $this->isConfigured() && $this->security->getUser() instanceof User;
    }
}
