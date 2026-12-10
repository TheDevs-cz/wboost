<?php

declare(strict_types=1);

namespace WBoost\Web\Controller\Project;

use Symfony\Bundle\FrameworkBundle\Controller\AbstractController;
use Symfony\Component\HttpFoundation\JsonResponse;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Messenger\MessageBusInterface;
use Symfony\Component\Routing\Attribute\Route;
use Symfony\Component\Security\Http\Attribute\IsGranted;
use WBoost\Web\Entity\Project;
use WBoost\Web\Entity\User;
use WBoost\Web\FormData\ProjectFormData;
use WBoost\Web\FormType\ProjectFormType;
use WBoost\Web\Message\Project\EditProject;
use Psr\Clock\ClockInterface;
use WBoost\Web\Repository\ProjectModuleChangeRepository;
use WBoost\Web\Services\AiScan\AiAccessRequests;
use WBoost\Web\Services\AiScan\AiScanCredits;
use WBoost\Web\Services\Security\ProjectVoter;

final class EditProjectController extends AbstractController
{
    public function __construct(
        readonly private MessageBusInterface $bus,
        readonly private ProjectModuleChangeRepository $moduleChangeRepository,
        readonly private AiScanCredits $aiScanCredits,
        readonly private AiAccessRequests $aiAccessRequests,
        readonly private ClockInterface $clock,
    ) {
    }
    
    #[Route(path: '/edit-project/{id}', name: 'edit_project')]
    #[IsGranted(ProjectVoter::DESIGN, 'project')]
    public function __invoke(Request $request, Project $project): Response
    {
        // `?modal=1`: the /projects page loads this form into its shared dialog
        // (project_form_modal_controller) — same form + handling, fragment
        // template, and a JSON redirect instead of a 302 on success: back to
        // /projects, or to the project overview when opened there (`back=dashboard`).
        $inModal = $request->query->getBoolean('modal');
        $backToDashboard = $request->query->getString('back') === 'dashboard';

        $data = new ProjectFormData();
        $data->name = $project->name;

        $form = $this->createForm(ProjectFormType::class, $data, [
            'allow_remove_icon' => $project->icon !== null,
        ]);
        $form->handleRequest($request);

        if ($form->isSubmitted() && $form->isValid()) {
            $this->bus->dispatch(
                new EditProject(
                    $project->id,
                    $data->name,
                    $data->icon,
                    $data->removeIcon,
                ),
            );

            $this->addFlash('success', 'Projekt upraven!');

            if ($inModal) {
                return new JsonResponse(['redirect' => $backToDashboard
                    ? $this->generateUrl('project_dashboard', ['id' => $project->id->toString()])
                    : $this->generateUrl('projects'),
                ]);
            }

            return $this->redirectToRoute('project_dashboard', [
                'id' => $project->id->toString(),
            ]);
        }

        if ($inModal) {
            return $this->render('_project_form_modal.html.twig', [
                'form' => $form,
                'project' => $project,
                'back_to_dashboard' => $backToDashboard,
            ]);
        }

        return $this->render('edit_project.html.twig', [
            'form' => $form,
            'project' => $project,
            // The admin-only "Moduly projektu" card's history.
            'module_changes' => $this->isGranted(User::ROLE_ADMIN)
                ? $this->moduleChangeRepository->latestForProject($project->id)
                : [],
            // The admin-only AI scan switch: scans counted this month / ever.
            'ai_scan_usage' => $this->isGranted(User::ROLE_ADMIN)
                ? [
                    'month' => $this->aiScanCredits->usedInMonth($project->id->toString(), $this->clock->now()),
                    'total' => $this->aiScanCredits->countedTotal($project->id->toString()),
                ]
                : null,
            // Open access requests of the project (ux.md §9.2) — admin only.
            'ai_scan_requests' => $this->isGranted(User::ROLE_ADMIN)
                ? $this->aiAccessRequests->open($project->id->toString())
                : [],
        ]);
    }
}
