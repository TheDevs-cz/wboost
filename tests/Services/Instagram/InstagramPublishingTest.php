<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\Services\Instagram;

use PHPUnit\Framework\TestCase;
use Symfony\Bundle\SecurityBundle\Security;
use WBoost\Web\Entity\User;
use WBoost\Web\Services\Instagram\InstagramPublishing;

final class InstagramPublishingTest extends TestCase
{
    private function publishing(string $appId = 'id', bool $loggedIn = true, string $key = 'cHJvZC1rZXk=', string $env = 'prod', string $configId = 'cfg'): InstagramPublishing
    {
        $security = $this->createStub(Security::class);
        $security->method('getUser')->willReturn($loggedIn ? (new \ReflectionClass(User::class))->newInstanceWithoutConstructor() : null);

        return new InstagramPublishing($security, $appId, 'secret', $configId, $key, $env);
    }

    public function testOnForEverySignedInUser(): void
    {
        self::assertTrue($this->publishing()->isAvailable());
        self::assertFalse($this->publishing(loggedIn: false)->isAvailable());
    }

    public function testNoCredentialsMeansOff(): void
    {
        self::assertFalse($this->publishing(appId: '')->isAvailable());
        self::assertFalse($this->publishing(appId: '')->isConfigured());
        self::assertFalse($this->publishing(configId: '')->isConfigured());
    }

    public function testProdRefusesMissingOrCommittedDevEncryptionKey(): void
    {
        self::assertFalse($this->publishing(key: '')->isConfigured());
        self::assertFalse($this->publishing(key: 'Oe9omNp9iaQgTR3NVOzC+CfqmgVnIgEUrd75mEIXOoA=')->isConfigured());
        // Dev / test may use the committed key.
        self::assertTrue($this->publishing(key: 'Oe9omNp9iaQgTR3NVOzC+CfqmgVnIgEUrd75mEIXOoA=', env: 'dev')->isConfigured());
    }
}
