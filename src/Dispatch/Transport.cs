namespace Cassini.Dispatch;

internal sealed record ConfirmTransport(
    string? CommandId, string? AssignmentId, int? ExpectedVersion, string? IncidentId, string[]? CaseIds, int? Seats,
    bool? StepFree, DateTimeOffset? ObservedAt, DateTimeOffset? DepartsFrom, DateTimeOffset? DepartsBefore,
    DateTimeOffset? ArrivesBefore, string? EvidenceRef);

/// <summary>The confirmed window that Routing matches with a travelling party. <c>TransportId</c> is the assignment ID.</summary>
internal sealed record TransportWindowView(
    string TransportId, string IncidentId, string Origin, string Exit, string[] CaseIds, long SituationRevision,
    bool StepFree, DateTimeOffset DepartsFrom, DateTimeOffset DepartsBefore, DateTimeOffset ArrivesBefore,
    DateTimeOffset ObservedAt, string EvidenceRef);

/// <summary>
/// Tells a finished trip from a lost one. <c>Confirmed</c> and <c>Completed</c> carry the confirmed window, so a reader
/// can see whether it is still the one it relied on.
/// </summary>
internal sealed record TransportStatusView(
    string TransportId, string Status, string? Reason, string? Exit = null, string[]? CaseIds = null,
    DateTimeOffset? DepartsFrom = null, DateTimeOffset? DepartsBefore = null, DateTimeOffset? ArrivesBefore = null);

/// <summary>
/// The transport operator confirms one vehicle for a whole party. Every passenger needs an assistance request at the
/// pickup node, and confirming locks all of them, so no other unit can take a passenger (INV-08).
/// </summary>
internal sealed class TransportHandlers(DispatchStore store, ManagementClient management, SituationClient situation)
{
    /// <summary>Reads only Dispatch's own state. Routing compares the revision with the current situation.</summary>
    public IResult GetWindow(string? transportId)
    {
        var view = store.Read();
        var assignment = view.Assignments.FirstOrDefault(item => item.AssignmentId == transportId);
        if (assignment is not { State: "Acknowledged" or "AtPickup" or "PickupConfirmed", Transport: { } transport })
            return DispatchStore.Error("TransportWindowNotFound", "No active assignment has a confirmed window.", 404);

        var request = view.Requests.Single(item => item.RequestId == assignment.RequestId);
        return Results.Ok(new TransportWindowView(assignment.AssignmentId, transport.IncidentId, request.PickupNode,
            assignment.Route.Exit, transport.CaseIds, assignment.Route.Revision, transport.StepFree, transport.DepartsFrom,
            transport.DepartsBefore, transport.ArrivesBefore, transport.ObservedAt, transport.EvidenceRef));
    }

    public IResult GetStatus(string? transportId)
    {
        var assignment = store.Read().Assignments.FirstOrDefault(item => item.AssignmentId == transportId);
        if (assignment is null)
            return DispatchStore.Error("TransportNotFound", "Unknown transport.", 404);
        if (assignment.State == "Cancelled")
            return Results.Ok(new TransportStatusView(assignment.AssignmentId, "Lost", "TransportCancelled"));
        // A replan removes the window. A trip that then completes without a new confirmation stays lost.
        if (assignment.Transport is not { } transport)
            return Results.Ok(new TransportStatusView(assignment.AssignmentId, "Lost", "TransportWindowRemoved"));
        return Results.Ok(new TransportStatusView(assignment.AssignmentId,
            assignment.State == "Completed" ? "Completed" : "Confirmed", null, assignment.Route.Exit, transport.CaseIds,
            transport.DepartsFrom, transport.DepartsBefore, transport.ArrivesBefore));
    }

    public async Task<IResult> Confirm(ConfirmTransport command, CancellationToken cancellation)
    {
        if (store.CheckReceipt(command.CommandId, command) is { } prior)
            return prior;
        if (string.IsNullOrWhiteSpace(command.AssignmentId) || command.ExpectedVersion is null ||
            string.IsNullOrWhiteSpace(command.IncidentId) || command.CaseIds is not { Length: > 0 and <= 32 } cases ||
            cases.Any(string.IsNullOrWhiteSpace) || cases.Distinct(StringComparer.Ordinal).Count() != cases.Length ||
            command.Seats is not > 0 || command.StepFree is null || command.ObservedAt is not { } observedAt ||
            command.DepartsFrom is not { } departsFrom || command.DepartsBefore is not { } departsBefore ||
            command.ArrivesBefore is not { } arrivesBefore || string.IsNullOrWhiteSpace(command.EvidenceRef) ||
            command.EvidenceRef.Length > 128)
            return DispatchStore.Error("InvalidTransport",
                "Provide the assignment, version, incident, distinct cases, seats, access, times and evidence.", 400);

        var view = store.Read();
        var assignment = view.Assignments.FirstOrDefault(item => item.AssignmentId == command.AssignmentId);
        if (Check(assignment, command) is { } invalid)
            return DispatchStore.Error(invalid.Code, invalid.Detail, invalid.Status);
        if (command.Seats < cases.Length)
            return DispatchStore.Error("TransportCapacityExceeded", "Every passenger needs a confirmed seat.", 422);

        var route = assignment!.Route;
        var approach = assignment.State == "Acknowledged" ? route.ApproachSeconds : 0;
        if (observedAt.AddSeconds(approach) > departsFrom || departsFrom >= departsBefore ||
            departsFrom.AddSeconds(route.OutboundSeconds) > arrivesBefore)
            return DispatchStore.Error("TransportWindowInfeasible",
                "The unit cannot reach the pickup and the exit within this window.", 422);

        var pickup = view.Requests.Single(item => item.RequestId == assignment.RequestId).PickupNode;
        if (await management.GetIncident(cancellation) is not { } incident)
            return DispatchStore.Error("ManagementUnavailable", "The passengers could not be verified.", 503);
        if (incident.IncidentId != command.IncidentId || !cases.All(id => incident.Cases.Any(person =>
                person.CaseId == id && person.Node == pickup && person.Progress != "ExitConfirmed")))
            return DispatchStore.Error("PassengersUnverified",
                "Every passenger must be in this incident, at the pickup node and not yet evacuated.", 422);
        if (await situation.GetRevision(cancellation) is not { } revision)
            return DispatchStore.Error("SituationUnavailable", "Current restrictions are unavailable.", 503);
        if (revision != route.Revision)
            return DispatchStore.Error("RouteRequiresReview", "Replan the assignment for the current situation first.", 409);

        return store.Execute<ConfirmTransport>(command.CommandId, command, latest =>
        {
            var current = latest.Assignments.FirstOrDefault(item => item.AssignmentId == command.AssignmentId);
            if (Check(current, command) is { } conflict)
                return (null, new { code = conflict.Code, detail = conflict.Detail }, conflict.Status);

            var held = current!.PassengerRequestIds ?? [];
            var passengers = new List<string>();
            foreach (var caseId in cases.Where(id => id != current.CaseId))
            {
                var request = latest.Requests.FirstOrDefault(item => item.CaseId == caseId && item.PickupNode == pickup &&
                    (item.State == "Open" || held.Contains(item.RequestId)));
                if (request is null)
                    return (null, new { code = "PassengerRequestUnavailable",
                        detail = $"{caseId} has no available assistance request at this pickup node." }, 409);
                passengers.Add(request.RequestId);
            }

            var requests = SetState(latest.Requests, held.Except(passengers), "Open");
            requests = SetState(requests, passengers.Except(held), "Assigned");
            var updated = current with
            {
                Version = current.Version + 1,
                PassengerRequestIds = passengers.Count == 0 ? null : passengers.ToArray(),
                Transport = new(command.IncidentId!, cases.Order(StringComparer.Ordinal).ToArray(), command.Seats!.Value,
                    command.StepFree!.Value, observedAt, departsFrom, departsBefore, arrivesBefore, command.EvidenceRef!),
                History = [.. current.History ?? [], new("TransportConfirmed", DateTimeOffset.UtcNow, command.CommandId!,
                    current.Route.Revision, pickup)],
            };
            return (latest with
            {
                Requests = requests,
                Assignments = latest.Assignments.Select(item =>
                    item.AssignmentId == updated.AssignmentId ? updated : item).ToArray(),
            }, updated, 200);
        });
    }

    internal static AssistanceRequest[] SetState(AssistanceRequest[] requests, IEnumerable<string> ids, string state)
    {
        var changed = ids.ToHashSet(StringComparer.Ordinal);
        return changed.Count == 0 ? requests : requests.Select(item => changed.Contains(item.RequestId)
            ? item with { State = state, Version = item.Version + 1 } : item).ToArray();
    }

    private static (string Code, string Detail, int Status)? Check(Assignment? assignment, ConfirmTransport command)
    {
        if (assignment is null)
            return ("AssignmentNotFound", "Unknown assignment.", 404);
        if (assignment.Version != command.ExpectedVersion)
            return ("VersionConflict", "Read the current assignment and its version.", 409);
        if (assignment.State is not ("Acknowledged" or "AtPickup"))
            return ("TransportNotAcknowledged", "Confirm transport after the unit accepts the task and before pickup.", 409);
        return command.CaseIds!.Contains(assignment.CaseId) ? null
            : ("PassengersUnverified", "The assignment's own case must be among the passengers.", 422);
    }
}
