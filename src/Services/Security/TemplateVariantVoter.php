<?php

declare(strict_types=1);

namespace WBoost\Web\Services\Security;

use Symfony\Bundle\SecurityBundle\Security;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\Voter\Vote;
use Symfony\Component\Security\Core\Authorization\Voter\Voter;
use WBoost\Web\Entity\TemplateVariant;
use WBoost\Web\Entity\User;

/**
 * VIEW (fill, export) = admin, owner or any shared user. ADD / EDIT (create,
 * design, rename, duplicate, delete, print setup) = admin, or ROLE_DESIGNER
 * owning the project — never a client without a role.
 *
 * @extends Voter<string, TemplateVariant>
 */
final class TemplateVariantVoter extends Voter
{
    public const string ADD = 'template_variant_add';
    public const string VIEW = 'template_variant_view';
    public const string EDIT = 'template_variant_edit';

    public function __construct(
        readonly private Security $security,
    ) {
    }

    protected function supports(string $attribute, mixed $subject): bool
    {
        if (!in_array($attribute, [self::ADD, self::VIEW, self::EDIT])) {
            return false;
        }

        return $subject instanceof TemplateVariant;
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
            return $subject->template->project->owner === $user
                || $subject->template->project->getUserSharingLevel($user) !== null;
        }

        // Creating & editing the design is a designer tool — the
        // TemplateGroupVoter / TemplateDocumentVoter rule: ROLE_DESIGNER *and*
        // owning the project. A client (no role) only fills and exports.
        if (!$this->security->isGranted(User::ROLE_DESIGNER)) {
            return false;
        }

        return $subject->template->project->owner === $user;
    }
}
