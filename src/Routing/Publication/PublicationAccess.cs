using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;

namespace Cassini.Routing.Publication;

/// <summary>
/// Service boundary for shelter instructions and reservations. With <c>Routing:PublicationTokenSha256</c> (the hex SHA-256 of a
/// random token), only the service holding that token reads, publishes or withdraws an instruction, or uses a
/// reservation in the first leg; Sheltering checks the person's account first. Without the hash, only an explicit
/// <c>Routing:InstructionAccess=demo</c> runs unauthenticated. The hash always wins over that setting.
/// </summary>
internal sealed class PublicationAccess
{
    private readonly byte[]? expected;
    private readonly bool demo;

    internal PublicationAccess(string? tokenSha256, string? mode)
    {
        if (mode is not (null or "" or "demo"))
            throw new InvalidOperationException("Routing:InstructionAccess must be 'demo' or not set.");
        demo = mode == "demo";
        if (string.IsNullOrEmpty(tokenSha256))
            return;
        if (tokenSha256.Length != 64 || !tokenSha256.All(char.IsAsciiHexDigit))
            throw new InvalidOperationException("Routing:PublicationTokenSha256 must be a hex SHA-256 hash.");
        expected = Convert.FromHexString(tokenSha256);
    }

    /// <summary>Neither a token hash nor the demo mode is set, so every caller is refused.</summary>
    internal bool Closed => expected is null && !demo;

    /// <summary>Endpoint filter that runs before the handler, so a stored receipt needs the credential too.</summary>
    internal ValueTask<object?> CheckAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        if (Allows(context.HttpContext))
            return next(context);
        if (Closed)
            throw new RoutingException(403, "PublicationAccessNotConfigured",
                "Configure Routing:PublicationTokenSha256, or select the demo access explicitly for a local exercise.");
        context.HttpContext.Response.Headers.WWWAuthenticate = "Bearer";
        throw new RoutingException(401, "ServiceAuthenticationRequired",
            "Read, publish and withdraw shelter guidance through Sheltering.");
    }

    internal bool Allows(HttpContext context) => expected is null ? demo : IsService(context);

    /// <summary>
    /// The Grouping credential for this request: Routing's own one only for the verified service, never because of the
    /// demo access. Anyone else reads a group with the token they sent, so Grouping decides.
    /// </summary>
    internal string? GroupingCredential(HttpContext context, string? ownCredential) =>
        IsService(context) ? ownCredential : Bearer(context);

    private bool IsService(HttpContext context) => expected is not null && Bearer(context) is { } token &&
        CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(token)), expected);

    private static string? Bearer(HttpContext context) =>
        AuthenticationHeaderValue.TryParse(context.Request.Headers.Authorization.ToString(), out var header) &&
        header.Scheme.Equals("Bearer", StringComparison.OrdinalIgnoreCase) &&
        header.Parameter is { Length: > 0 } token ? token : null;
}
