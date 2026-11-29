using Cassini.Demo.SiteCatalog;
using Cassini.Messaging;
using Cassini.Sheltering.Catalog;
using Cassini.Sheltering.Infrastructure;

namespace Cassini.Sheltering.Allocation;

internal sealed record CandidateRequest(
    string? IncidentId, string? LegId, string? CaseIds, string? Mode, DateTimeOffset? At, string? Node,
    DateTimeOffset? ClearBy, bool? StepFree, string? GroupId, int? GroupRevision, string? TransportId);

internal sealed record ShelterCandidate(
    int Rank, string ShelterId, int ShelterVersion, int SharedWithGroup, DateTimeOffset? DepartsAt,
    ArrivalWindow ArrivalWindow, AvailablePlaces Available, RouteEvidenceRef Route);

internal sealed record RejectedShelter(string ShelterId, string Reason);

internal sealed record CandidateView(
    string IncidentId, string LegId, string[] CaseIds, int AllocationRevision, PlaceNeeds Demand,
    ShelterCandidate[] Candidates, RejectedShelter[] Rejected);

internal sealed class AllocationQueries(AllocationStore store, RoutingClient routing)
{
    internal object GetAssignment(string? incidentId, string? caseId, string? legId, OperatorIdentity? caller)
    {
        OperatorDirectory.RequireCaseReader(caller, incidentId, OperatorDirectory.Coordinator,
            OperatorDirectory.ShelterOperator, OperatorDirectory.AssignmentReader);
        if (!SiteRules.IsId(incidentId) || !SiteRules.IsId(caseId) || !SiteRules.IsId(legId))
            throw new SiteCatalogError(400, "InvalidAssignmentRef", "Specify incidentId, caseId and legId.");
        var state = store.Read();
        var assignment = state.Find(new(incidentId!, caseId!, legId!))
            ?? throw new SiteCatalogError(404, "AssignmentNotFound", "No shelter assignment exists for this case and leg.");
        OperatorDirectory.RequireCase(caller, assignment.Reservation?.ShelterId);
        return new { revision = state.State.Revision, assignment };
    }

    internal object GetAssignments(string? incidentId, OperatorIdentity? caller)
    {
        OperatorDirectory.RequireCaseReader(caller, incidentId, OperatorDirectory.Coordinator,
            OperatorDirectory.ShelterOperator);
        if (!SiteRules.IsId(incidentId))
            throw new SiteCatalogError(400, "InvalidIncident", "Specify a valid incidentId.");
        var state = store.Read();
        var assignments = state.State.Assignments.Values.Where(item => item.IncidentId == incidentId &&
                OperatorDirectory.CanSeeCase(caller, item.Reservation?.ShelterId))
            .OrderBy(item => item.CaseId, StringComparer.Ordinal).ThenBy(item => item.LegId, StringComparer.Ordinal)
            .ToArray();
        return new { revision = state.State.Revision, assignments };
    }

    internal object GetEvidence(string? incidentId, string? caseId, string? legId, OperatorIdentity? caller)
    {
        OperatorDirectory.RequireCaseReader(caller, incidentId, OperatorDirectory.Coordinator);
        if (!SiteRules.IsId(incidentId) || (caseId is not null && !SiteRules.IsId(caseId)) ||
            (legId is not null && !SiteRules.IsId(legId)))
            throw new SiteCatalogError(400, "InvalidEvidenceQuery", "Specify incidentId and optional caseId and legId.");
        var state = store.Read().State;
        var evidence = (state.Evidence ?? []).Where(item => item.IncidentId == incidentId &&
            (caseId is null || item.CaseId == caseId) && (legId is null || item.LegId == legId)).ToArray();
        return new { revision = state.Revision, evidence };
    }

    internal object GetOutbox(long? after, OperatorIdentity? caller)
    {
        OperatorDirectory.RequireRole(caller, OperatorDirectory.Coordinator);
        var state = store.Read().State;
        // Availability events describe a site; assignment events name a person in one incident.
        return new
        {
            revision = state.Revision,
            entries = state.Outbox.Where(entry => entry.Sequence > (after ?? 0) && (caller is null ||
                entry.Event.Type != EventTypes.ShelterAssignmentChanged ||
                entry.Event.SubjectId.StartsWith(caller.IncidentId + "/", StringComparison.Ordinal))).ToArray(),
        };
    }

    /// <summary>
    /// Ranks only feasible shelters for one travelling party: shared destination with already held group members
    /// first, then the earlier eligible arrival. A shelter is never preferred over access, clearance or capacity.
    /// </summary>
    internal async Task<CandidateView> GetCandidates(CandidateRequest request, OperatorIdentity? caller,
        CancellationToken cancellation)
    {
        OperatorDirectory.RequireCaseReader(caller, request.IncidentId, OperatorDirectory.Coordinator);
        var ids = request.CaseIds?.Split(',') ?? [];
        if (!SiteRules.IsId(request.IncidentId) || !SiteRules.IsId(request.LegId) || ids.Length is 0 or > 32 ||
            !ids.All(SiteRules.IsId) || ids.Distinct(StringComparer.Ordinal).Count() != ids.Length ||
            request.Mode is not ("walking" or "driving") || request.At is null)
            throw new SiteCatalogError(400, "InvalidCandidateQuery",
                "Specify incidentId, legId, caseIds, mode and an explicit at instant.");

        var state = store.Read();
        var party = ids.Select(caseId => state.Find(new(request.IncidentId!, caseId, request.LegId!))
            ?? throw new SiteCatalogError(404, "AssignmentNotFound", $"Open a shelter assignment for {caseId} first.")).ToArray();
        if (party.Any(item => item.Status is AssignmentStatus.Admitted or AssignmentStatus.Closed))
            throw new SiteCatalogError(422, "AssignmentNotAllocatable", "Admitted or closed assignments are not reallocated.");
        var demand = party.Aggregate(PlaceNeeds.Zero, (sum, item) => sum.Add(item.Needs));
        var current = party.Select(item => item.Reservation?.ShelterId).Where(id => id is not null).ToHashSet(StringComparer.Ordinal);
        var groupId = party.Select(item => item.GroupPlanRef?.GroupId).FirstOrDefault(id => id is not null);
        var partyKeys = party.Select(item => item.Ref.Key).ToHashSet(StringComparer.Ordinal);

        var query = new RouteQuery(request.Mode, request.At, request.Node, request.Node is null ? string.Join(',', ids) : null,
            request.ClearBy, request.StepFree, request.GroupId, request.GroupRevision, request.TransportId, null);
        var feasible = new List<(ShelterCandidate Candidate, DateTimeOffset Arrival)>();
        var rejected = new List<RejectedShelter>();
        foreach (var shelter in state.Shelters.Values.OrderBy(item => item.ShelterId, StringComparer.Ordinal))
        {
            if (current.Contains(shelter.ShelterId))
            {
                rejected.Add(new(shelter.ShelterId, "CurrentShelter"));
                continue;
            }

            var check = await routing.CheckShelterRoute(party[0].Ref, shelter.ShelterId, query, null, cancellation);
            var available = shelter.CalculateAvailability();
            var reason = Infeasible(shelter, check, demand, available);
            if (reason is not null)
            {
                rejected.Add(new(shelter.ShelterId, reason));
                continue;
            }

            var shared = groupId is null ? 0 : state.State.Assignments.Values.Count(item =>
                item.GroupPlanRef?.GroupId == groupId && item.LegId == request.LegId &&
                !partyKeys.Contains(item.Ref.Key) && item.HoldsAt(shelter.ShelterId));
            feasible.Add((new ShelterCandidate(0, shelter.ShelterId, shelter.Version, shared, check.DepartsAt,
                check.ArrivalWindow!, available, new(check.Evidence!.EvidenceId, query)), check.ArrivalWindow!.Earliest));
        }

        var ranked = feasible.OrderByDescending(item => item.Candidate.SharedWithGroup).ThenBy(item => item.Arrival)
            .ThenBy(item => item.Candidate.ShelterId, StringComparer.Ordinal)
            .Select((item, index) => item.Candidate with { Rank = index + 1 }).ToArray();
        return new CandidateView(request.IncidentId!, request.LegId!, ids, state.State.Revision, demand, ranked, rejected.ToArray());
    }

    private static string? Infeasible(Shelter shelter, RouteCheck check, PlaceNeeds demand, AvailablePlaces available)
    {
        if (!check.Eligible)
            return check.Reason ?? "RouteIneligible";
        if (check.SiteVersion != shelter.Version)
            return "RouteEvidenceStale";
        var arrival = check.ArrivalWindow!;
        var reason = SiteRules.IneligibleReason(shelter.Status, shelter.OperatingWindow, shelter.Evidence, arrival.Earliest,
            checked((int)check.SituationRevision));
        if (reason is not null)
            return reason;
        if (shelter.IsOvercommitted)
            return "Overcommitted";
        if (demand.Places > available.Places)
            return "InsufficientCapacity";
        if (demand.AccessiblePlaces > available.AccessiblePlaces)
            return "InsufficientAccessiblePlaces";
        if (shelter.Resources.IntakePerHour is { } intake)
        {
            if (ShelterLedger.ArrivalsInHour(shelter, arrival.Earliest) + demand.Places > intake)
                return "IntakeLimitReached";
        }
        return null;
    }
}
