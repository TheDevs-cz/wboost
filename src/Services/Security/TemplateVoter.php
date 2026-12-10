<?php

declare(strict_types=1);

namespace WBoost\Web\Services\Security;

use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\Voter\Vote;
use Symfony\Component\Security\Core\Authorization\Voter\Voter;
use WBoost\Web\Entity\Template;
use WBoost\Web\Entity\User;

/**
 * VIEW (fill, export) = admin, owner or any shared user. ADD / EDIT (create,
 * design, rename, duplicate, delete, print setup) = admin, or ROLE_DESIGNER
 * owning the project — never a client without a role.
 *
 * @extends Voter<string, Template>
 */
final class TemplateVoter extends Voter
{
    public const string ADD = 'template_add';
    public const string VIEW = 'template_view';
    public const string EDIT = 'template_edit';

    public function __construct(
        readonly private Security $security,
    ) {
    }

    protected function supports(string $attribute, mixed $subject): bool
    {
        if (!in_array($attribute, [self::ADD, self::VIEW, self::EDIT])) {
            return false;
        }

        return $subject instanceof Template;
    }

    protected function voteOnAttribute(string $attribute, mixed $subject, TokenInterface $token, ?Vote $vote = null): bool
    {
        $user = $token->getUser();

        if (!$user instanceof User) {
            return false;
        }

        if ($this->security->isGranted(User::ROLE_ADMIN)) {
            return true;
        }

        // Filling & exporting: the owner and anyone the project is shared with.
        if ($attribute === self::VIEW) {
            return $subject->project->owner === $user
                || $subject->project->getUserSharingLevel($user) !== null;
        }

        // Creating & editing the design: ROLE_DESIGNER owning the project
        // (ProjectVoter::DESIGN). A client (no role) only fills and exports.
        return $this->security->isGranted(ProjectVoter::DESIGN, $subject->project);
    }
}
