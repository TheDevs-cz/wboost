<?php

declare(strict_types=1);

namespace WBoost\Web\Tests\MessageHandler\Manual;

use Doctrine\ORM\EntityManagerInterface;
use Ramsey\Uuid\Uuid;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Messenger\MessageBusInterface;
use WBoost\Web\Entity\Manual;
use WBoost\Web\FormData\ManualImagesFormData;
use WBoost\Web\Message\Manual\UpdateManualImages;
use WBoost\Web\Tests\DataFixtures\TestDataFixture;
use WBoost\Web\Value\Logo;
use WBoost\Web\Value\SvgImage;

/**
 * Settings of an EXISTING logo image, without a new upload, reach the database.
 * ORM 3.8 skips the UPDATE when the original value object changed along with
 * the new one (see {@see Logo::__clone()}).
 */
final class UpdateManualImagesHandlerTest extends KernelTestCase
{
    public function testSettingsOfAnExistingImageAreStored(): void
    {
        $this->manual()->editLogo(new Logo(
            horizontal: new SvgImage('manuals/test/logo-horizontal.svg', ['#ABC123']),
            vertical: null,
            horizontalWithClaim: null,
            verticalWithClaim: null,
            symbol: null,
        ));
        self::getContainer()->get(EntityManagerInterface::class)->flush();

        $data = new ManualImagesFormData();
        $data->logoHorizontalWidthInfo = '30 mm';
        $data->logoHorizontalHeightInfo = '12 mm';
        $data->logoHorizontalDisplayWidth = 150;
        $data->logoHorizontalOwnPage = true;

        self::getContainer()->get(MessageBusInterface::class)->dispatch(
            UpdateManualImages::fromFormData(Uuid::fromString(TestDataFixture::MANUAL_1_ID), $data),
        );

        $image = $this->manual()->logo->horizontal;
        self::assertNotNull($image);
        self::assertSame('manuals/test/logo-horizontal.svg', $image->filePath);
        self::assertSame(['30 mm', '12 mm', 150, true], [$image->widthInfo, $image->heightInfo, $image->displayWidth, $image->ownPage]);
    }

    private function manual(): Manual
    {
        $entityManager = self::getContainer()->get(EntityManagerInterface::class);
        $entityManager->clear();
        $manual = $entityManager->find(Manual::class, Uuid::fromString(TestDataFixture::MANUAL_1_ID));
        self::assertInstanceOf(Manual::class, $manual);

        return $manual;
    }
}
