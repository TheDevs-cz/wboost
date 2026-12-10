<?php

declare(strict_types=1);

namespace WBoost\Web\Tests;

use Symfony\Bundle\FrameworkBundle\KernelBrowser;
use Symfony\Component\DependencyInjection\ContainerInterface;
use WBoost\Web\Entity\User;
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

    /**
     * Logs in as a DESIGNER: managing a project needs ROLE_DESIGNER on top of
     * owning it (ProjectVoter::DESIGN). For USER_2 (owner of PROJECT_2, no
     * role in the fixtures); DAMA rolls the role back.
     */
    public static function logInAsDesigner(KernelBrowser $browser, string $email): void
    {
        self::promoteToDesigner($browser->getContainer(), $email);
        self::logInAsUser($browser, $email);
    }

    public static function promoteToDesigner(ContainerInterface $container, string $email): void
    {
        $user = $container->get(UserRepository::class)->get($email);
        $user->changeRoles([User::ROLE_DESIGNER]);
        $container->get('doctrine')->getManager()->flush();
    }
}
