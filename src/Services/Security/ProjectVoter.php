<?php

declare(strict_types=1);

namespace WBoost\Web\Services\Security;

use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\AccessDecisionManagerInterface;
use Symfony\Component\Security\Core\Authorization\Voter\Vote;
use Symfony\Component\Security\Core\Authorization\Voter\Voter;
use WBoost\Web\Entity\Project;
use WBoost\Web\Entity\User;

/**
 * VIEW = admin, owner or any shared user (read, fill, export).
 * EDIT = admin or owner — what a client may change in their own project:
 * the gallery, social accounts, weekly menus, e-mail signatures of people.
 * DESIGN = admin, or ROLE_DESIGNER owning the project — managing the project:
 * templates, documents, fonts, palette, manuals, calendars, AI scan, project
 * settings. An owner without a role is a client (decided by an admin).
 *
 * @extends Voter<string, Project>
 */
final class ProjectVoter extends Voter
{
    public const string VIEW = 'project_view';
    public const string EDIT = 'project_edit';
    public const string DESIGN = 'project_design';

    public function __construct(
        readonly private AccessDecisionManagerInterface $accessDecisionManager,
    ) {
    }

    protected function supports(string $attribute, mixed $subject): bool
    {
        if (!in_array($attribute, [self::VIEW, self::EDIT, self::DESIGN])) {
            return false;
        }

        return $subject instanceof Project;
    }

    protected function voteOnAttribute(string $attribute, mixed $subject, TokenInterface $token, ?Vote $vote = null): bool
    {
        $user = $token->getUser();

        if (!$user instanceof User) {
            return false;
        }

        if ($this->accessDecisionManager->decide($token, [User::ROLE_ADMIN])) {
            return true;
        }

        if ($attribute === self::DESIGN) {
            // The token's roles, not the logged-in user's: AiScanAccess asks
            // through isGrantedForUser() for someone else.
            return $subject->owner === $user && $this->accessDecisionManager->decide($token, [User::ROLE_DESIGNER]);
        }

        if ($subject->owner === $user) {
            return true;
        }

        $sharingLevel = $subject->getUserSharingLevel($user);

        // Project not shared at all
        if ($sharingLevel === null) {
            return false;
        }

        // Project is shared, view is the least and any sharing allows viewing
        if ($attribute === self::VIEW) {
            return true;
        }

        return false;
    }
}
