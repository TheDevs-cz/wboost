<?php

declare(strict_types=1);

namespace WBoost\Web\Migrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * Additive: existing connections keep the scopes their user approved.
 */
final class Version20261216163648 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'oauth_client_approval.follows_permissions: the user agreed the app follows their AI permissions';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('ALTER TABLE oauth_client_approval ADD follows_permissions BOOLEAN DEFAULT false NOT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('ALTER TABLE oauth_client_approval DROP follows_permissions');
    }
}
