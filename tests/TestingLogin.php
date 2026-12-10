<?php

declare(strict_types=1);

namespace WBoost\Web\Tests;

use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Component\DependencyInjection\ContainerInterface;
use WBoost\Web\Repository\UserRepository;

readonly final class TestingLogin
{
    public static function logInAsUser(KernelBrowser $browser, string $email): void
    {
        $container = $browser->getContainer();

        $repository = $container->get(UserRepository::class);
        $user = $repository->get($email);

        $browser->loginUser($user);
    }

    /**
     * Logs in as a CLIENT: the account loses every role first (DAMA rolls it
     * back). A client — even the project's owner, like USER_1 of PROJECT_1 —
     * only fills and exports; designing is a designer tool.
     */
    public static function logInAsClient(KernelBrowser $browser, string $email): void
    {
        self::demoteToClient($browser->getContainer(), $email);
        self::logInAsUser($browser, $email);
    }

    /** Strips every role of the account — for token-based (API / MCP) tests. */
    public static function demoteToClient(ContainerInterface $container, string $email): void
    {
        $user = $container->get(UserRepository::class)->get($email);
        $user->changeRoles([]);
        $container->get('doctrine')->getManager()->flush();
    }
}
