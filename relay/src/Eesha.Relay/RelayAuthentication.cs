using System.Security.Claims;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.Extensions.Options;

namespace Eesha.Relay;

/// <summary>
/// Reads a relay token from the request: the Authorization header
/// ("Bearer ..."), or the access_token query value, which is how a
/// browser's WebSocket to the hub carries it. No token is fine here: the
/// hub lets a caller with no token ask to pair, and nothing else.
/// </summary>
public sealed class RelayAuthentication(
    IOptionsMonitor<AuthenticationSchemeOptions> options,
    ILoggerFactory logger,
    UrlEncoder encoder,
    RelayTokens tokens) : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    public const string SchemeName = "RelayToken";

    public const string RoleClaim = "relay:role";

    public const string PcClaim = "relay:pc";

    public const string PhoneClaim = "relay:phone";

    protected override Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        var token = TokenOf(Request);

        if (token is null)
            return Task.FromResult(AuthenticateResult.NoResult());

        var identity = tokens.Read(token);

        if (identity is null)
            return Task.FromResult(AuthenticateResult.Fail("The relay token is not valid."));

        var claims = new List<Claim>
        {
            new(RoleClaim, identity.Role),
            new(PcClaim, identity.PcId)
        };

        if (identity.PhoneId is not null)
            claims.Add(new Claim(PhoneClaim, identity.PhoneId));

        var principal = new ClaimsPrincipal(new ClaimsIdentity(claims, SchemeName, ClaimTypes.Name, RoleClaim));

        return Task.FromResult(AuthenticateResult.Success(new AuthenticationTicket(principal, SchemeName)));
    }

    private static string? TokenOf(HttpRequest request)
    {
        var header = request.Headers.Authorization.ToString();

        if (header.StartsWith("Bearer ", StringComparison.Ordinal))
            return header["Bearer ".Length..].Trim();

        var query = request.Query["access_token"].ToString();

        return string.IsNullOrEmpty(query) ? null : query;
    }

    /// <summary>Who the caller is, from the claims, or null when the caller has no token.</summary>
    public static RelayIdentity? IdentityOf(ClaimsPrincipal? user)
    {
        var role = user?.FindFirst(RoleClaim)?.Value;
        var pc = user?.FindFirst(PcClaim)?.Value;

        if (role is null || pc is null)
            return null;

        return new RelayIdentity(role, pc, user!.FindFirst(PhoneClaim)?.Value);
    }
}
