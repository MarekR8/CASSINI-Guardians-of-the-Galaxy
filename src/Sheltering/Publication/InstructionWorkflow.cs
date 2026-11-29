using System.Text.Json.Serialization;
using Cassini.Demo.SiteCatalog;
using Cassini.Sheltering.Allocation;
using Cassini.Sheltering.Infrastructure;

namespace Cassini.Sheltering.Publication;

[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
internal sealed record ReconcileShelterInstructionCommand(
    string? CommandId, string? CorrelationId, string? IncidentId, string? CaseId, string? LegId, int? ExpectedAssignmentVersion) : ICoordinatorCommand
{
    IEnumerable<string?> ICoordinatorCommand.IncidentIds => [IncidentId];
}

/// <summary>SH-W5 instruction state: the Sheltering assignment next to the Routing instruction for the same leg.</summary>
internal sealed record ShelterInstruction(string State, string? Reason, ShelterAssignment Assignment, RouteInstructionView? Instruction);

internal sealed record InstructionAssessment(string State, string? Reason);

internal static class InstructionStates
{
    internal const string NoInstruction = "NoInstruction";
    internal const string PendingPublication = "PendingPublication";
    internal const string Current = "Current";
    // Still published for this hold, but its roads, group plan or transport no longer support it. Never shown as current.
    internal const string ReviewRequired = "ReviewRequired";
    internal const string WithdrawalPending = "WithdrawalPending";
    internal const string Withdrawn = "Withdrawn";
    internal const string PublicationUnknown = "PublicationUnknown";

    /// <summary>
    /// A capacity hold is not an issued route: a reservation is <c>Current</c> only while Routing holds a committed
    /// instruction for exactly that hold. Guidance left current for anything else must be withdrawn.
    /// </summary>
    internal static string Classify(string? status, string? reservationId, string? routedReservationId, bool withdrawn) =>
        status == AssignmentStatus.Reserved
            ? routedReservationId is not null && routedReservationId == reservationId ? Current : PendingPublication
            : routedReservationId is not null ? WithdrawalPending : withdrawn ? Withdrawn : NoInstruction;
}

/// <summary>
/// The coordinator's publication step after a committed booking (SH-T06). Each run reads both owners and then
/// publishes the current hold through Routing, withdraws guidance the assignment no longer supports, or changes
/// nothing. The command ID goes to Routing unchanged, so a retry after an unknown outcome finds Routing's receipt
/// or the instruction it already committed instead of creating a second route version.
/// </summary>
internal sealed class InstructionWorkflow(AllocationStore store, RoutingClient routing, GroupingClient grouping)
{
    internal async Task<ShelterInstruction> Get(string? incidentId, string? caseId, string? legId, OperatorIdentity? caller,
        CancellationToken cancellation)
    {
        OperatorDirectory.RequireCaseReader(caller, incidentId, OperatorDirectory.Coordinator,
            OperatorDirectory.ShelterOperator);
        var assignment = Find(Ref(incidentId, caseId, legId));
        OperatorDirectory.RequireCase(caller, assignment.Reservation?.ShelterId);
        return await Read(assignment, cancellation);
    }

    /// <summary>
    /// The same read-only evaluation for one leg of the board, whose endpoint has already checked the coordinator.
    /// </summary>
    internal async Task<InstructionAssessment> Assess(string key, CancellationToken cancellation)
    {
        if (store.Read().State.Assignments.GetValueOrDefault(key) is not { } assignment)
            return new(InstructionStates.PublicationUnknown, "AssignmentNotFound");
        var view = await Read(assignment, cancellation);
        return new(view.State, view.Reason);
    }

    private async Task<ShelterInstruction> Read(ShelterAssignment assignment, CancellationToken cancellation)
    {
        try
        {
            return await Evaluate(assignment, await routing.GetInstruction(assignment.Ref.Key, cancellation), cancellation);
        }
        catch (SiteCatalogError error) when (error.Status == 503)
        {
            // Without Routing the outcome is unknown; it is never shown as an issued route.
            return new(InstructionStates.PublicationUnknown, error.Code, assignment, null);
        }
    }

    internal async Task<ShelterInstruction> Reconcile(ReconcileShelterInstructionCommand command, CancellationToken cancellation)
    {
        if (!SiteRules.IsId(command.CommandId) || command.ExpectedAssignmentVersion is not > 0 ||
            (command.CorrelationId is not null && !SiteRules.IsId(command.CorrelationId)))
            throw new SiteCatalogError(400, "InvalidCommand", "Specify a commandId and the expected assignment version.");
        var reference = Ref(command.IncidentId, command.CaseId, command.LegId);
        var assignment = Find(reference);
        if (assignment.Version != command.ExpectedAssignmentVersion)
            throw new SiteCatalogError(409, "AssignmentVersionConflict", "Read the current assignment before deciding again.");

        var instruction = await routing.GetInstruction(reference.Key, cancellation);
        var subject = new { kind = "shelter-assignment", id = reference.Key };
        var view = await Evaluate(assignment, instruction, cancellation);
        // A withdrawal under review keeps the hold, so the leg is pending again. A retry must not publish it.
        if (instruction.Current is null && instruction.LastWithdrawal?.CommandId == command.CommandId)
            return view;
        switch (view.State)
        {
            case InstructionStates.PendingPublication:
                var hold = assignment.Reservation!;
                // The plan may have changed since the booking, and a review does not change the group revision that
                // Routing checks. Withdrawals never depend on the plan.
                if (assignment.GroupPlanRef is { } plan)
                    AllocationCommands.RequirePlan(await grouping.GetPlan(plan, cancellation), plan, [assignment.CaseId]);
                // Propose again: the hold's route may have changed since booking; only an eligible arrival is published.
                var proposal = await routing.CheckShelterRoute(reference, hold.ShelterId, hold.Route.Query!, null, cancellation);
                if (!proposal.Eligible)
                    throw new SiteCatalogError(422, "RouteIneligible",
                        $"Routing reported {proposal.Reason ?? "an ineligible route"}; the reservation stays pending publication.");
                if (proposal.ArrivalWindow!.LatestExclusive > hold.HoldsExpireAt)
                    throw new SiteCatalogError(422, "HoldExpiresBeforeArrival", "The hold ends before the expected arrival.");
                instruction = await routing.Publish(new
                {
                    commandId = command.CommandId, correlationId = command.CorrelationId, subject,
                    expectedVersion = instruction.AggregateVersion,
                    assignment = new
                    {
                        reference.IncidentId, reference.CaseId, reference.LegId, assignmentVersion = assignment.Version,
                        hold.ReservationId, hold.ShelterId,
                    },
                    route = new { proposal.Evidence!.EvidenceId, query = hold.Route.Query },
                }, cancellation);
                break;
            case InstructionStates.WithdrawalPending or InstructionStates.ReviewRequired:
                instruction = await routing.Withdraw(new
                {
                    commandId = command.CommandId, correlationId = command.CorrelationId, subject,
                    expectedVersion = instruction.AggregateVersion, routeVersion = instruction.Current!.RouteVersion,
                    reasonCode = view.State == InstructionStates.ReviewRequired ? view.Reason
                        : assignment.Status == AssignmentStatus.Admitted ? "ArrivedAtShelter"
                        : assignment.Withdrawn?.Reason ?? "AssignmentChanged",
                    evidenceRef = assignment.Withdrawn?.EvidenceRef,
                }, cancellation);
                break;
            default:
                return view;
        }

        // The assignment may have moved on while Routing committed; the caller then reconciles again.
        var latest = Find(reference);
        if (latest.Version != assignment.Version)
            throw new SiteCatalogError(409, "AssignmentChanged", "The assignment changed during publication. Reconcile again.");
        return await Evaluate(latest, instruction, cancellation);
    }

    /// <summary>
    /// Adds the current closures, group plan and transport to the owners' facts. A published route needs review when a
    /// segment was closed or changed or cannot be verified, when its plan was flagged, replaced or removed, or when its
    /// transport was lost or changed. If an owner cannot be read, the state is unknown. A known loss is reported first. This only reads. The coordinator withdraws.
    /// </summary>
    private async Task<ShelterInstruction> Evaluate(ShelterAssignment assignment, RouteInstructionView instruction,
        CancellationToken cancellation)
    {
        var view = View(assignment, instruction);
        if (view.State != InstructionStates.Current)
            return view;

        string? unknown = null;
        foreach (var check in new Func<ShelterAssignment, CancellationToken, Task<string?>>[]
            { RoadProblem, PlanProblem, TransportProblem })
        {
            try
            {
                if (await check(assignment, cancellation) is { } problem)
                    return view with { State = InstructionStates.ReviewRequired, Reason = problem };
            }
            catch (SiteCatalogError error) when (error.Status == 503)
            {
                unknown ??= error.Code;
            }
        }
        return unknown is null ? view : view with { State = InstructionStates.PublicationUnknown, Reason = unknown };
    }

    /// <summary>
    /// <c>Unverified</c> needs a review, not only an unknown state: it lasts until the coordinator withdraws the route
    /// and publishes it again, for example after an upgrade from a version that did not store segments.
    /// </summary>
    private async Task<string?> RoadProblem(ShelterAssignment assignment, CancellationToken cancellation)
    {
        var restrictions = await routing.GetRestrictions(assignment.Ref.Key, cancellation);
        return restrictions.Status switch
        {
            "Valid" => null,
            "Conflict" or "Unverified" => restrictions.Reason ?? "RouteUnverified",
            _ => throw RoutingClient.Unavailable(),
        };
    }

    private async Task<string?> PlanProblem(ShelterAssignment assignment, CancellationToken cancellation)
    {
        if (assignment.GroupPlanRef is not { } reference)
            return null;
        var plan = await grouping.GetPlan(reference, cancellation);
        try
        {
            AllocationCommands.RequirePlan(plan is { OnlyCaseProgress: true } ? plan with { Status = "Approved" } : plan,
                reference, [assignment.CaseId]);
            return null;
        }
        catch (SiteCatalogError error)
        {
            return error.Code;
        }
    }

    private async Task<string?> TransportProblem(ShelterAssignment assignment, CancellationToken cancellation)
    {
        if (assignment.Reservation?.Route.Query?.TransportId is null)
            return null;
        var transport = await routing.GetTransport(assignment.Ref.Key, cancellation);
        return transport.Status switch
        {
            "Confirmed" or "Completed" or "NotTracked" => null,
            "Lost" => transport.Reason ?? "TransportWindowRemoved",
            _ => throw RoutingClient.Unavailable(),
        };
    }

    private static ShelterInstruction View(ShelterAssignment assignment, RouteInstructionView instruction)
    {
        var state = InstructionStates.Classify(assignment.Status, assignment.Reservation?.ReservationId,
            instruction.Current?.Assignment.ReservationId, instruction.LastWithdrawal is not null);
        var reason = state switch
        {
            InstructionStates.Withdrawn => instruction.LastWithdrawal!.ReasonCode,
            InstructionStates.WithdrawalPending or InstructionStates.NoInstruction => assignment.Reason,
            _ => null,
        };
        return new(state, reason, assignment, instruction);
    }

    private ShelterAssignment Find(AssignmentRef reference) => store.Read().Find(reference)
        ?? throw new SiteCatalogError(404, "AssignmentNotFound", "No shelter assignment exists for this case and leg.");

    private static AssignmentRef Ref(string? incidentId, string? caseId, string? legId) =>
        SiteRules.IsId(incidentId) && SiteRules.IsId(caseId) && SiteRules.IsId(legId) ? new(incidentId!, caseId!, legId!)
            : throw new SiteCatalogError(400, "InvalidAssignmentRef", "Specify incidentId, caseId and legId.");
}
