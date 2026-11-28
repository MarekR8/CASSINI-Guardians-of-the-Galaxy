using System.Text.Json;
using System.Text.Json.Serialization;

namespace Cassini.Routing.Destinations;

internal sealed record RecordedDestinationRoute(
    string RouteId, string Source, string Mode, DateTimeOffset ObservedAt, DateTimeOffset ValidUntil,
    string TravelMode, string[] Nodes, string[] Segments);
internal sealed record DestinationBooking(
    string ReservationId, string IncidentId, string LegId, string ShelterId, string[] CaseIds,
    string Status, long SituationRevision, int ShelterVersion, int AccessiblePlacesHeld,
    DateTimeOffset ValidFrom, DateTimeOffset ValidUntil);
/// <summary>
/// A fixture window is synthetic and has no <c>Exit</c> or <c>Source</c>. Both are left out of the JSON when null, so
/// evidence IDs of fixture windows do not change. Volatile assignment versions are left out on purpose.
/// </summary>
internal sealed record TransportWindow(
    string TransportId, string IncidentId, string Origin, string[] CaseIds, long SituationRevision, bool StepFree,
    DateTimeOffset DepartsFrom, DateTimeOffset DepartsBefore, DateTimeOffset ArrivesBefore,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Exit = null,
    [property: JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)] string? Source = null)
{
    internal const string Dispatch = "dispatch";

    /// <summary>Labels synthetic fixture evidence; a window confirmed in Dispatch is not a fixture.</summary>
    [JsonIgnore]
    internal string? FixtureMode => Source is null ? "synthetic" : null;
}

internal sealed record DestinationEvidenceFixtures(
    RecordedDestinationRoute[] Routes, DestinationBooking[] Bookings, TransportWindow[] TransportWindows)
{
    internal static DestinationEvidenceFixtures Load(string? path) => string.IsNullOrWhiteSpace(path)
        ? new([], [], [])
        : JsonSerializer.Deserialize<DestinationEvidenceFixtures>(File.ReadAllBytes(path), new JsonSerializerOptions(JsonSerializerDefaults.Web))
            ?? throw new InvalidDataException("Missing sample destination route evidence.");

    internal static bool SameCases(string[] caseIds, TravelContext travel) =>
        caseIds.Order(StringComparer.Ordinal).SequenceEqual(travel.Cases.Select(person => person.CaseId));
}
