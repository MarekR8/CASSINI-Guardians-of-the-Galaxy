using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;

namespace Cassini.Routing.Publication;

/// <summary>
/// Service boundary for shelter instructions and reservations. With <c>Routing:PublicationTokenSha256</c> (the hex SHA-256 of a
/// random token), only the service holding that token reads, publishes or withdraws an instruction, or uses a
/// reservation in the first leg; Sheltering checks the person's account first. Without the setting, the local exercise runs unauthenticated.
/// </summary>
internal sealed class PublicationAccess
{
    private readonly byte[]? expected;

    internal PublicationAccess(string? tokenSha256)
    {
        if (string.IsNullOrEmpty(tokenSha256))
            return;
        if (tokenSha256.Length != 64 || !tokenSha256.All(char.IsAsciiHexDigit))
            throw new InvalidOperationException("Routing:PublicationTokenSha256 must be a hex SHA-256 hash.");
        expected = Convert.FromHexString(tokenSha256);
    }

    /// <summary>Endpoint filter that runs before the handler, so a stored receipt needs the credential too.</summary>
    internal ValueTask<object?> CheckAsync(EndpointFilterInvocationContext context, EndpointFilterDelegate next)
    {
        if (Allows(context.HttpContext))
            return next(context);
        context.HttpContext.Response.Headers.WWWAuthenticate = "Bearer";
        throw new RoutingException(401, "ServiceAuthenticationRequired",
            "Read, publish and withdraw shelter guidance through Sheltering.");
    }

    internal bool Allows(HttpContext context) => expected is null ||
        (AuthenticationHeaderValue.TryParse(context.Request.Headers.Authorization.ToString(), out var header) &&
         header.Scheme.Equals("Bearer", StringComparison.OrdinalIgnoreCase) &&
         header.Parameter is { Length: > 0 } token &&
         CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(token)), expected));
}
