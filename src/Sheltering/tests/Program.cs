// SH-T06 replay without a broker: the SH-W5 instruction board against contracts/events/replay.
using System.Text.Json;
using Cassini.Messaging;
using Cassini.Sheltering.Infrastructure;
using Cassini.Sheltering.Publication;

var json = new JsonSerializerOptions(JsonSerializerDefaults.Web);
using var fixture = JsonDocument.Parse(File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory, "replay", "sh-w5-instructions.replay.json")));
var root = fixture.RootElement;
var owners = root.GetProperty("authority");
var authority = new FixtureAuthority(owners.GetProperty("assignment").Deserialize<AssignmentFacts>(json)!,
    owners.GetProperty("route").Deserialize<RouteInstructionView>(json)!);
var steps = root.GetProperty("steps").EnumerateArray().Select(step => (
    Note: step.GetProperty("note").GetString()!,
    Event: step.GetProperty("event").Deserialize<IntegrationEvent>(json)!,
    Expected: (step.GetProperty("expect").GetProperty("state").GetString(), Route(step.GetProperty("expect"))))).ToArray();
var failures = 0;

var board = new InstructionBoard(authority);
foreach (var step in steps)
{
    await board.HandleAsync(step.Event, CancellationToken.None);
    Check(await Snapshot(board) == step.Expected, step.Note);
}
var final = steps[^1].Expected;
Check(authority.RouteReads == 1 && authority.AssignmentReads == 1, "Only the two gaps were read from the owners.");

foreach (var step in steps)
    await board.HandleAsync(step.Event, CancellationToken.None);
Check(await Snapshot(board) == final, "Redelivering the whole stream changes nothing.");

var reordered = new InstructionBoard(authority);
foreach (var step in steps.Reverse())
    await reordered.HandleAsync(step.Event, CancellationToken.None);
Check(await Snapshot(reordered) == final, "The reversed stream ends in the same state.");

var bus = new InMemoryEventBus();
var subscribed = new InstructionBoard(authority);
await using (await bus.SubscribeAsync(subscribed.Queue, subscribed.Bindings, subscribed.HandleAsync, CancellationToken.None))
{
    foreach (var step in steps)
        await bus.PublishAsync(step.Event, CancellationToken.None);
    for (var attempt = 0; attempt < 100 && await Snapshot(subscribed) != final; attempt++)
        await Task.Delay(20);
}
Check(await Snapshot(subscribed) == final, "The board bindings receive the stream through the in-memory bus.");

// The two owners publish independently, so either one can be first on a new or restarted board.
const string Leg = "incident-42/case-31/leg-shelter";
var publishedFirst = steps.First(step => step.Event.Type == EventTypes.RoutePublished).Event;
var publishedPayload = publishedFirst.ReadPayload<RouteEventPayload>();
var reservedFacts = new AssignmentFacts(2, "Reserved", publishedPayload.Assignment!.ReservationId);
var routeFirst = new InstructionBoard(new FixtureAuthority(reservedFacts, new(0, null, null)));
await routeFirst.HandleAsync(publishedFirst, CancellationToken.None);
Check(await Snapshot(routeFirst) == ("Current", publishedPayload.RouteVersion),
    "A route event before any assignment event does not ask to withdraw a valid route.");

var invalidated = steps.Last(step => step.Event.Type == EventTypes.ShelterAssignmentChanged).Event;
var restarted = new FixtureAuthority(new(checked((int)invalidated.SubjectVersion), "AwaitingReplacement", null), CurrentRoute());
var assignmentFirst = new InstructionBoard(restarted);
await assignmentFirst.HandleAsync(invalidated, CancellationToken.None);
Check(await Snapshot(assignmentFirst, Leg) == ("WithdrawalPending", 1),
    "After a restart, an assignment event does not hide a route that Routing still holds.");
await Snapshot(assignmentFirst, Leg);
Check(restarted.RouteReads == 1, "The missing route facts are read once.");

var unavailable = new FixtureAuthority(restarted.Assignment(Leg)!, null);
var unverified = new InstructionBoard(unavailable);
await unverified.HandleAsync(invalidated, CancellationToken.None);
var unverifiedView = JsonSerializer.SerializeToElement(await unverified.Read("incident-42", [Leg], Supported, CancellationToken.None), json);
Check(unverifiedView.GetProperty("unverified").GetInt32() == 1 && unverifiedView.GetProperty("entries").GetArrayLength() == 0,
    "Without Routing the leg is unverified, not reported as having no instruction.");

// A current row takes its state from the instruction rules, outside the lock and without changing the stored facts.
var assessing = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
var assessed = 0;
var slowRead = routeFirst.Read("incident-42", [], async (key, _) =>
{
    assessed++;
    Check(key == Leg, "The leg of the current row is assessed.");
    assessing.SetResult();
    await release.Task;
    return new("ReviewRequired", "RouteSegmentClosed");
}, CancellationToken.None);
await assessing.Task.WaitAsync(TimeSpan.FromSeconds(5));
try
{
    await routeFirst.HandleAsync(publishedFirst with { EventId = "event-during-assessment" }, CancellationToken.None)
        .WaitAsync(TimeSpan.FromSeconds(5));
}
catch (TimeoutException)
{
    Check(false, "A slow assessment does not block events.");
}
release.SetResult();
var reviewed = JsonSerializer.SerializeToElement(await slowRead, json);
var reviewedRow = reviewed.GetProperty("entries")[0];
Check(reviewedRow.GetProperty("state").GetString() == "ReviewRequired" &&
    reviewedRow.GetProperty("reason").GetString() == "RouteSegmentClosed" &&
    reviewed.GetProperty("counts").GetProperty("ReviewRequired").GetInt32() == 1 &&
    !reviewed.GetProperty("counts").TryGetProperty("Current", out _), "The row and the counts use the assessed state.");
Check(await Snapshot(routeFirst) == ("Current", publishedPayload.RouteVersion), "Assessing a row keeps its stored facts.");
await assignmentFirst.Read("incident-42", [Leg], (_, _) =>
{
    assessed++;
    return Task.FromResult(new InstructionAssessment("Current", null));
}, CancellationToken.None);
Check(assessed == 1, "Only a current row is assessed.");

Console.WriteLine(failures == 0 ? $"Sheltering SH-W5 replay passed: {steps.Length} events." : $"{failures} check(s) failed.");
return failures == 0 ? 0 : 1;

static RouteInstructionView CurrentRoute() => new(1, new InstructionRoute(1, new string('a', 64),
    new InstructionAssignment(2, "held", "shelter-a"), 0, new(default, default), default), null);

// The replay checks the event facts, so every published route counts as supported here.
static Task<InstructionAssessment> Supported(string key, CancellationToken cancellation) =>
    Task.FromResult(new InstructionAssessment("Current", null));

async Task<(string?, int?)> Snapshot(InstructionBoard target, params string[] keys)
{
    var view = JsonSerializer.SerializeToElement(await target.Read("incident-42", keys, Supported, CancellationToken.None), json);
    if (view.GetProperty("entries").EnumerateArray().SingleOrDefault() is not { ValueKind: JsonValueKind.Object } entry)
        return (null, null);
    Check(view.GetProperty("counts").GetProperty(entry.GetProperty("state").GetString()!).GetInt32() == 1, "Counted once.");
    return (entry.GetProperty("state").GetString(), Route(entry));
}

static int? Route(JsonElement element) =>
    element.GetProperty("routeVersion") is { ValueKind: JsonValueKind.Number } version ? version.GetInt32() : null;

void Check(bool condition, string message)
{
    if (condition)
        return;
    failures++;
    Console.Error.WriteLine("FAIL: " + message);
}

internal sealed class FixtureAuthority(AssignmentFacts assignment, RouteInstructionView? route) : IInstructionAuthority
{
    internal int AssignmentReads { get; private set; }
    internal int RouteReads { get; private set; }

    public AssignmentFacts? Assignment(string key)
    {
        AssignmentReads++;
        return assignment;
    }

    public Task<RouteInstructionView> Route(string key, CancellationToken cancellation)
    {
        RouteReads++;
        return route is null ? throw RoutingClient.Unavailable() : Task.FromResult(route);
    }
}
