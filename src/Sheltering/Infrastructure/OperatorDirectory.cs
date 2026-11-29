using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Cassini.Demo.SiteCatalog;

namespace Cassini.Sheltering.Infrastructure;

/// <summary>An authenticated caller and the incident and sites it may act on.</summary>
internal sealed record OperatorIdentity(string OperatorId, string Role, string IncidentId, string[] ShelterIds);

/// <summary>
/// A command only a coordinator may send, with every incident it refers to. Implement the member explicitly, so it
/// stays out of the serialized command that receipts are compared with.
/// </summary>
internal interface ICoordinatorCommand
{
    IEnumerable<string?> IncidentIds { get; }
}

/// <summary>
/// Stage B role boundary for reception, allocation and publication. Accounts come from <c>Sheltering:OperatorsFile</c>, which holds only SHA-256
/// hashes of bearer tokens and is generated outside Git for each exercise. Authority comes from the token, never from
/// the request body. Without the file, only the explicit <c>demo</c> mode runs unauthenticated with synthetic roles.
/// In every other mode accounts are required, and each operation that needs one is refused.
/// </summary>
internal sealed class OperatorDirectory
{
    internal const string ShelterOperator = "shelter-operator";
    internal const string Coordinator = "coordinator";
    // Service account for Routing: reads one named assignment to verify a hold, and nothing else.
    internal const string AssignmentReader = "assignment-reader";

    private sealed record Account(string? OperatorId, string? Role, string? IncidentId, string[]? ShelterIds,
        string? TokenSha256);

    private readonly Dictionary<string, OperatorIdentity>? byHash;
    private readonly bool required;

    internal OperatorDirectory(string? path, bool required)
    {
        this.required = required;
        if (string.IsNullOrWhiteSpace(path))
            return;
        using var document = JsonDocument.Parse(File.ReadAllBytes(path));
        var accounts = document.RootElement.GetProperty("operators")
            .Deserialize<Account[]>(new JsonSerializerOptions(JsonSerializerDefaults.Web)) ?? [];
        byHash = new(StringComparer.Ordinal);
        foreach (var account in accounts)
        {
            if (!SiteRules.IsId(account.OperatorId) || account.Role is not (ShelterOperator or Coordinator or AssignmentReader) ||
                !SiteRules.IsId(account.IncidentId) || account.TokenSha256 is not { Length: 64 } hash ||
                (account.ShelterIds ?? []).Any(id => !SiteRules.IsId(id)) ||
                (account.Role == ShelterOperator && account.ShelterIds is not { Length: > 0 }))
                throw new InvalidDataException($"Invalid operator account in '{path}'.");
            byHash[hash.ToLowerInvariant()] = new(account.OperatorId!, account.Role!, account.IncidentId!,
                account.ShelterIds ?? []);
        }
    }

    /// <summary>Accounts are required but not configured, so the operations that need them are refused.</summary>
    internal bool Closed => required && byHash is null;

    /// <summary>The caller, or null when the open exercise runs without accounts.</summary>
    internal OperatorIdentity? Authenticate(HttpContext context)
    {
        if (Closed)
            throw new SiteCatalogError(403, "OperatorAccountsNotConfigured",
                "Configure Sheltering:OperatorsFile, or select the demo mode explicitly for a local exercise.");
        if (byHash is null)
            return null;
        var header = context.Request.Headers.Authorization.ToString();
        if (!header.StartsWith("Bearer ", StringComparison.Ordinal) || header.Length <= 7)
            throw Unauthenticated();
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(header[7..].Trim()))).ToLowerInvariant();
        return byHash.TryGetValue(hash, out var identity) ? identity : throw Unauthenticated();
    }

    /// <summary>Only a shelter operator assigned to the site and incident reports admissions and departures.</summary>
    internal static void RequireReporter(OperatorIdentity? caller, string? incidentId, string? shelterId)
    {
        if (caller is null)
            return;
        if (caller.Role != ShelterOperator)
            throw new SiteCatalogError(403, "RoleNotPermitted", "Only a shelter operator reports admissions and departures.");
        RequireScope(caller, incidentId, shelterId);
    }

    /// <summary>
    /// Endpoint filter for allocation and publication commands. It runs before the handler, so a refused caller
    /// cannot read a stored receipt either.
    /// </summary>
    internal ValueTask<object?> RequireCoordinator(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        if (Authenticate(context.HttpContext) is { } caller)
        {
            if (caller.Role != Coordinator)
                throw new SiteCatalogError(403, "RoleNotPermitted", "Only a coordinator changes assignments and instructions.");
            foreach (var incidentId in context.Arguments.OfType<ICoordinatorCommand>().Single().IncidentIds)
            {
                if (incidentId != caller.IncidentId)
                    throw new SiteCatalogError(403, "IncidentNotAssigned", "The account is not assigned to this incident.");
            }
        }
        return next(context);
    }

    /// <summary>Readers see their incident; shelter operators only their assigned sites.</summary>
    internal static void RequireScope(OperatorIdentity? caller, string? incidentId, string? shelterId)
    {
        if (caller is null)
            return;
        if (incidentId is not null && incidentId != caller.IncidentId)
            throw new SiteCatalogError(403, "IncidentNotAssigned", "The account is not assigned to this incident.");
        if (shelterId is not null && !CanSee(caller, shelterId))
            throw new SiteCatalogError(403, "ShelterNotAssigned", "The account is not assigned to this shelter.");
    }

    internal static bool CanSee(OperatorIdentity? caller, string shelterId) =>
        caller is null || caller.Role == Coordinator ||
        (caller.Role == ShelterOperator && caller.ShelterIds.Contains(shelterId));

    /// <summary>Assignments and instructions name people, so the incident must be given and be the account's own.</summary>
    internal static void RequireCaseReader(OperatorIdentity? caller, string? incidentId, params string[] roles)
    {
        RequireRole(caller, roles);
        if (caller is not null && incidentId != caller.IncidentId)
            throw new SiteCatalogError(403, "IncidentNotAssigned", "The account is not assigned to this incident.");
    }

    internal static void RequireRole(OperatorIdentity? caller, params string[] roles)
    {
        if (caller is not null && !roles.Contains(caller.Role))
            throw new SiteCatalogError(403, "RoleNotPermitted", "This account role cannot read this data.");
    }

    /// <summary>A shelter operator sees a person only through a reservation at an assigned shelter.</summary>
    internal static bool CanSeeCase(OperatorIdentity? caller, string? reservedShelterId) =>
        caller is null || caller.Role != ShelterOperator ||
        (reservedShelterId is not null && CanSee(caller, reservedShelterId));

    internal static void RequireCase(OperatorIdentity? caller, string? reservedShelterId)
    {
        if (!CanSeeCase(caller, reservedShelterId))
            throw new SiteCatalogError(403, "ShelterNotAssigned", "The account is not assigned to this person's shelter.");
    }

    private static SiteCatalogError Unauthenticated() =>
        new(401, "AuthenticationRequired", "Sign in with an exercise operator token.");
}
