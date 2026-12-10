<?php

declare(strict_types=1);

namespace WBoost\Web\Services\Security;

use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\Voter\Vote;
use Symfony\Component\Security\Core\Authorization\Voter\Voter;
use WBoost\Web\Entity\TemplateCategory;
use WBoost\Web\Entity\User;

/**
 * @extends Voter<string, TemplateCategory>
 */
final class TemplateCategoryVoter extends Voter
{
    public const string ADD = 'template_category_add';
    public const string EDIT = 'template_category_edit';

    public function __construct(
        readonly private Security $security,
    ) {
    }

    protected function supports(string $attribute, mixed $subject): bool
    {
        if (!in_array($attribute, [self::ADD, self::EDIT])) {
            return false;
        }

        return $subject instanceof TemplateCategory;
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

        // Organising templates is part of designing them (TemplateVoter::EDIT).
        if (!$this->security->isGranted(User::ROLE_DESIGNER)) {
            return false;
        }

        return $subject->project->owner === $user;
    }
}
