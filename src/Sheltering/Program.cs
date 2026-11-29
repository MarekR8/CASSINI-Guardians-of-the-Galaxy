using Cassini.Demo.SiteCatalog;
using Cassini.Messaging;
#if MESSAGING_RABBITMQ
using Cassini.Messaging.RabbitMq;
#endif
using Cassini.Sheltering.Allocation;
using Cassini.Sheltering.Catalog;
using Cassini.Sheltering.Infrastructure;
using Cassini.Sheltering.Publication;
using Cassini.Sheltering.Reception;

var builder = WebApplication.CreateBuilder(args);
if (string.IsNullOrWhiteSpace(builder.Configuration["urls"]))
    builder.WebHost.UseUrls("http://127.0.0.1:5085");

var seedFile = builder.Configuration["Sheltering:SeedFile"] ?? Path.Combine(AppContext.BaseDirectory, "sample-sites.json");
var holdsFile = builder.Configuration["Sheltering:HoldsFile"];
var stateFile = builder.Configuration["Sheltering:StateFile"] ?? Path.Combine("artifacts", "sheltering", "catalog.json");
var authenticateCatalog = SiteCatalogAccess.Configure(builder);
var incidentId = builder.Configuration["Sheltering:IncidentId"] ?? (authenticateCatalog ? null : "incident-42");
if (!SiteRules.IsId(incidentId))
    throw new InvalidOperationException("Configure Sheltering:IncidentId for the shelter catalog.");
Shelter[] Seed() => ShelterSeed.WithHolds(ShelterSeed.Read(seedFile), holdsFile);
static string ShelterKey(Shelter shelter) => shelter.ShelterId;
static int ShelterVersion(Shelter shelter) => shelter.Version;
var connectionString = builder.Configuration.GetConnectionString("Sheltering");
var snapshotConnection = builder.Configuration.GetConnectionString("ShelterCatalog");
if (!string.IsNullOrWhiteSpace(connectionString) && !string.IsNullOrWhiteSpace(snapshotConnection))
    throw new InvalidOperationException("Select one PostgreSQL backend for the Sheltering catalog.");
if (string.IsNullOrWhiteSpace(connectionString))
    builder.Services.AddSingleton(_ => new CatalogStore<Shelter>("sheltering", stateFile, snapshotConnection,
        Seed, ShelterKey, ShelterVersion));
else
{
#if SHELTERING_POSTGRES
    builder.Services.AddSingleton(_ => new CatalogStore<Shelter>(new PostgresShelteringPersistence(connectionString,
        () => CatalogStore<Shelter>.Initial(Seed, ShelterKey)), ShelterKey, ShelterVersion, "sheltering"));
#else
    throw new InvalidOperationException("Build Sheltering with EnableShelteringPostgres=true to use a PostgreSQL connection.");
#endif
}
builder.Services.AddSingleton<CatalogEventOutbox<Shelter>>();
builder.Services.AddSingleton<AllocationStore>();
builder.Services.AddSingleton<IOutboxStore>(services => services.GetRequiredService<AllocationStore>());
builder.Services.AddScoped<InstructionWorkflow>();
// SH-T06 Stage B: with Integrations:Bus:Mode=live both outboxes go to RabbitMQ and the instruction board consumes events.
#if MESSAGING_RABBITMQ
var liveBus = builder.Services.AddLiveEventBus(builder.Configuration, uri => new RabbitMqEventBus(
    new RabbitMqOptions(uri, "sheltering") { RequireRoutingFor = new HashSet<string> { EventTypes.ShelterAssignmentChanged } }));
#else
var liveBus = builder.Services.AddLiveEventBus(builder.Configuration, null);
#endif
if (liveBus)
{
    builder.Services.AddSingleton<IInstructionAuthority>(services => new OwnerInstructionAuthority(
        services.GetRequiredService<AllocationStore>(), services.GetRequiredService<RoutingClient>));
    builder.Services.AddSingleton<InstructionBoard>();
    builder.Services.AddSingleton<IEventConsumer>(services => services.GetRequiredService<InstructionBoard>());
    builder.Services.AddHostedService<EventSubscription>();
}
builder.Services.AddSingleton(new OperatorDirectory(builder.Configuration["Sheltering:OperatorsFile"],
    required: builder.Configuration["SiteCatalog:AccessMode"] != "demo"));
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<AllocationCommands>();
builder.Services.AddScoped<AllocationQueries>();
builder.Services.AddScoped<ShelterCommands>();
builder.Services.AddScoped<ShelterQueries>();
builder.Services.AddScoped<ReceptionCommands>();
builder.Services.AddScoped<ReceptionQueries>();
builder.Services.AddHttpClient<SituationClient>(client =>
{
    client.BaseAddress = new Uri(builder.Configuration["Situation:BaseUrl"] ?? "http://127.0.0.1:5082");
    client.Timeout = TimeSpan.FromSeconds(3);
}).ConfigurePrimaryHttpMessageHandler(LocalHandler);
builder.Services.AddHttpClient<RoutingClient>(client =>
{
    client.BaseAddress = new Uri(builder.Configuration["Routing:BaseUrl"] ?? "http://127.0.0.1:5083");
    client.Timeout = TimeSpan.FromSeconds(5);
    if (builder.Configuration["Routing:PublicationToken"] is { Length: > 0 } token)
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
}).ConfigurePrimaryHttpMessageHandler(LocalHandler);
builder.Services.AddHttpClient<GroupingClient>(client =>
{
    client.BaseAddress = new Uri(builder.Configuration["Management:BaseUrl"] ?? "http://127.0.0.1:5081");
    client.Timeout = TimeSpan.FromSeconds(3);
    if (builder.Configuration["Grouping:ReadToken"] is { Length: > 0 } token)
        client.DefaultRequestHeaders.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", token);
}).ConfigurePrimaryHttpMessageHandler(LocalHandler);

var app = builder.Build();
_ = app.Services.GetRequiredService<CatalogStore<Shelter>>();
if (app.Services.GetRequiredService<OperatorDirectory>().Closed)
    app.Logger.LogWarning("Allocation, reception and instructions are refused until Sheltering:OperatorsFile is set. " +
        "Only the explicit demo mode (SiteCatalog:AccessMode) runs without accounts.");
if (authenticateCatalog)
    app.UseAuthentication();
app.Use(async (context, next) =>
{
    try
    {
        await next(context);
    }
    catch (SiteCatalogError error)
    {
        await Results.Problem(statusCode: error.Status, title: error.Code, detail: error.Message,
            extensions: new Dictionary<string, object?> { ["code"] = error.Code }).ExecuteAsync(context);
    }
});

app.MapGet("/health/live", () => Results.Ok(new { status = "live" }));
app.MapGet("/health/ready", (CatalogStore<Shelter> catalog) =>
{
    var (revision, _) = catalog.Read();
    return Results.Ok(new { status = "ready", revision });
});
app.MapGet("/queries/shelter-availability", (DateTimeOffset? at, bool? eligibleOnly, ShelterQueries handler,
    CancellationToken cancellation) => handler.GetShelterAvailability(at, eligibleOnly ?? false, cancellation));
app.MapPost("/commands/configure-shelter", (ConfigureShelterCommand command, ShelterCommands handler,
    SiteCatalogAccess access, HttpContext context, CancellationToken cancellation) =>
    handler.ConfigureShelter(command, access.GetActor(context, incidentId, command.ShelterId),
        incidentId!, cancellation));
// SH-T05 reception. With Sheltering:OperatorsFile, callers need a bearer token and act only within their scope.
app.MapGet("/queries/shelter-reception", (string? shelterId, string? incidentId, DateTimeOffset? at,
    ReceptionQueries handler, OperatorDirectory operators, HttpContext context) =>
    handler.GetReception(shelterId, incidentId, at, operators.Authenticate(context)));
app.MapGet("/queries/shelter-reception-events", (string? shelterId, ReceptionQueries handler,
    OperatorDirectory operators, HttpContext context) => handler.GetEvents(shelterId, operators.Authenticate(context)));
app.MapPost("/commands/confirm-shelter-admission", (ConfirmShelterAdmissionCommand command, ReceptionCommands handler,
    OperatorDirectory operators, HttpContext context) => handler.ConfirmAdmission(command, operators.Authenticate(context)));
app.MapPost("/commands/confirm-shelter-departure", (ConfirmShelterDepartureCommand command, ReceptionCommands handler,
    OperatorDirectory operators, HttpContext context) => handler.ConfirmDeparture(command, operators.Authenticate(context)));

// SH-T04 allocation (SH-W4): reads never mutate state; every write commits assignments and shelter holds together.
// With Sheltering:OperatorsFile, these writes and the SH-T06 publication need a coordinator of every referenced incident.
// Reads need the account's own incident; each handler names the roles and limits shelter operators to their sites.
var coordinatorCommands = app.MapGroup("")
    .AddEndpointFilter(app.Services.GetRequiredService<OperatorDirectory>().RequireCoordinator);
app.MapGet("/queries/shelter-assignment", (string? incidentId, string? caseId, string? legId, AllocationQueries handler,
    OperatorDirectory operators, HttpContext context) =>
    handler.GetAssignment(incidentId, caseId, legId, operators.Authenticate(context)));
app.MapGet("/queries/shelter-assignments", (string? incidentId, AllocationQueries handler, OperatorDirectory operators,
    HttpContext context) => handler.GetAssignments(incidentId, operators.Authenticate(context)));
app.MapGet("/queries/shelter-candidates", ([AsParameters] CandidateRequest request, AllocationQueries handler,
    OperatorDirectory operators, HttpContext context, CancellationToken cancellation) =>
    handler.GetCandidates(request, operators.Authenticate(context), cancellation));
app.MapGet("/queries/allocation-outbox", (long? after, AllocationQueries handler, OperatorDirectory operators,
    HttpContext context) => handler.GetOutbox(after, operators.Authenticate(context)));
app.MapGet("/queries/allocation-evidence", (string? incidentId, string? caseId, string? legId, AllocationQueries handler,
    OperatorDirectory operators, HttpContext context) =>
    handler.GetEvidence(incidentId, caseId, legId, operators.Authenticate(context)));
coordinatorCommands.MapPost("/commands/open-shelter-assignment", (OpenShelterAssignmentCommand command, AllocationCommands handler,
    CancellationToken cancellation) => handler.Open(command, cancellation));
coordinatorCommands.MapPost("/commands/reserve-shelter-places", (ReserveShelterPlacesCommand command, AllocationCommands handler,
    CancellationToken cancellation) => handler.Reserve(command, cancellation));
coordinatorCommands.MapPost("/commands/reassign-shelter-places", (ReassignShelterPlacesCommand command, AllocationCommands handler,
    CancellationToken cancellation) => handler.Reassign(command, cancellation));
coordinatorCommands.MapPost("/commands/invalidate-shelter-assignment", (InvalidateShelterAssignmentCommand command,
    AllocationCommands handler, CancellationToken cancellation) => handler.Invalidate(command, cancellation));
coordinatorCommands.MapPost("/commands/release-shelter-reservation", (ReleaseShelterReservationCommand command,
    AllocationCommands handler, CancellationToken cancellation) => handler.Release(command, cancellation));
// SH-T06 publication: a committed booking is published through Routing as a separate, retryable step.
app.MapGet("/queries/shelter-instruction", (string? incidentId, string? caseId, string? legId, InstructionWorkflow handler,
    OperatorDirectory operators, HttpContext context, CancellationToken cancellation) =>
    handler.Get(incidentId, caseId, legId, operators.Authenticate(context), cancellation));
coordinatorCommands.MapPost("/commands/reconcile-shelter-instruction", (ReconcileShelterInstructionCommand command,
    InstructionWorkflow handler, CancellationToken cancellation) => handler.Reconcile(command, cancellation));
if (liveBus)
    app.MapGet("/queries/shelter-instruction-board", (string? incidentId, InstructionBoard board, AllocationStore store,
        InstructionWorkflow workflow, OperatorDirectory operators, HttpContext context, CancellationToken cancellation) =>
    {
        OperatorDirectory.RequireCaseReader(operators.Authenticate(context), incidentId, OperatorDirectory.Coordinator);
        return board.Read(incidentId, store.Read().State.Assignments.Values
            .Where(item => item.IncidentId == incidentId).Select(item => item.Ref.Key), workflow.Assess, cancellation);
    });

app.Run();

static SocketsHttpHandler LocalHandler() => new()
{
    AllowAutoRedirect = false,
    UseProxy = false,
    UseCookies = false,
};
