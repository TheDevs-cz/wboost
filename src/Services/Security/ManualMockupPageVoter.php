<?php

declare(strict_types=1);

namespace WBoost\Web\Services\Security;

use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\Voter\Vote;
use Symfony\Component\Security\Core\Authorization\Voter\Voter;
use WBoost\Web\Entity\ManualMockupPage;
use WBoost\Web\Entity\User;

/**
 * @extends Voter<string, ManualMockupPage>
 */
final class ManualMockupPageVoter extends Voter
{
    public const string VIEW = 'mockup_page_view';
    public const string EDIT = 'mockup_page_edit';

    public function __construct(
        readonly private Security $security,
    ) {
    }

    protected function supports(string $attribute, mixed $subject): bool
    {
        if (!in_array($attribute, [self::VIEW, self::EDIT])) {
            return false;
        }

        return $subject instanceof ManualMockupPage;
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

        // Changing it is managing the project: designers only (ProjectVoter::DESIGN).
        if ($attribute === self::EDIT) {
            return $this->security->isGranted(ProjectVoter::DESIGN, $subject->manual->project);
        }

        return $subject->manual->project->owner === $user;
    }
}
