using System.Net.Http.Headers;
using System.Security.Cryptography;
using System.Text;

namespace Cassini.Routing.Publication;

/// <summary>
/// Service boundary for the instruction commands. With <c>Routing:PublicationTokenSha256</c> (the hex SHA-256 of a
/// random token), only the service holding that token publishes or withdraws; Sheltering's workflow checks the
/// coordinator first. Without the setting, the local exercise runs unauthenticated.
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
        if (expected is null)
            return next(context);
        if (!AuthenticationHeaderValue.TryParse(context.HttpContext.Request.Headers.Authorization.ToString(), out var header) ||
            !header.Scheme.Equals("Bearer", StringComparison.OrdinalIgnoreCase) ||
            header.Parameter is not { Length: > 0 } token ||
            !CryptographicOperations.FixedTimeEquals(SHA256.HashData(Encoding.UTF8.GetBytes(token)), expected))
        {
            context.HttpContext.Response.Headers.WWWAuthenticate = "Bearer";
            throw new RoutingException(401, "ServiceAuthenticationRequired",
                "Publish and withdraw shelter guidance through Sheltering's workflow.");
        }
        return next(context);
    }
}
