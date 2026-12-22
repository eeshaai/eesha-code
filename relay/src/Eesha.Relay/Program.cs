using System.Security.Cryptography;
using System.Text;
using System.Threading.RateLimiting;
using Eesha.Relay;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.Extensions.Options;

/*
 * The Eesha Code relay.
 *
 * Eesha Code on a PC and the phone app both open a connection out to
 * this relay, so neither needs an open port. The relay passes their
 * messages on. The messages are encrypted end to end between the PC and
 * the phone: the relay cannot read them.
 *
 *   POST /api/pcs   a PC registers, with the registration key, and gets
 *                   its id and token
 *   /hub            the SignalR hub both sides connect to
 *   /healthz        answers "ok"
 *   /               the phone app (wwwroot)
 */

var builder = WebApplication.CreateBuilder(args);

builder.Services.AddOptions<RelayOptions>()
    .Bind(builder.Configuration.GetSection(RelayOptions.Section))
    .Validate(options => { options.Check(); return true; })
    .ValidateOnStart();

builder.Services.AddSingleton(services => new RelayTokens(services.GetRequiredService<IOptions<RelayOptions>>().Value.SecretBytes()));

builder.Services.AddAuthentication(RelayAuthentication.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, RelayAuthentication>(RelayAuthentication.SchemeName, null);

builder.Services.AddAuthorization();

builder.Services.AddSignalR(options =>
{
    options.MaximumReceiveMessageSize = builder.Configuration.GetValue<long?>($"{RelayOptions.Section}:{nameof(RelayOptions.MaxMessageBytes)}") ?? 1024 * 1024;
    options.EnableDetailedErrors = false;
});

// A few registrations a minute from one address is plenty; more is someone guessing the key.
var registrationsPerMinute = builder.Configuration.GetValue<int?>($"{RelayOptions.Section}:{nameof(RelayOptions.RegistrationsPerMinute)}") ?? 5;

builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy("register", context => RateLimitPartition.GetFixedWindowLimiter(
        context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
        _ => new FixedWindowRateLimiterOptions { PermitLimit = Math.Max(1, registrationsPerMinute), Window = TimeSpan.FromMinutes(1) }));
});

// Behind a proxy that ends TLS (Caddy, nginx), the real address and scheme come in these headers.
builder.Services.Configure<ForwardedHeadersOptions>(options =>
{
    options.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    options.KnownIPNetworks.Clear();
    options.KnownProxies.Clear();
});

var app = builder.Build();

app.UseForwardedHeaders();

app.Use(async (context, next) =>
{
    var headers = context.Response.Headers;

    headers["X-Content-Type-Options"] = "nosniff";
    headers["Referrer-Policy"] = "no-referrer";
    headers["X-Frame-Options"] = "DENY";
    headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()";
    headers["Content-Security-Policy"] =
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
        $"connect-src 'self' wss://{context.Request.Host} ws://{context.Request.Host}; " +
        "worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

    await next();
});

app.UseRateLimiter();
app.UseAuthentication();

// A token that does not check out is refused outright, not taken as "no token":
// otherwise a forged token would still connect as a caller who may only ask to pair.
app.Use(async (context, next) =>
{
    if (context.Request.Path.StartsWithSegments(RelayHub.Path))
    {
        var result = await context.AuthenticateAsync(RelayAuthentication.SchemeName);

        if (result.Failure is not null)
        {
            context.Response.StatusCode = StatusCodes.Status401Unauthorized;

            return;
        }
    }

    await next();
});

app.UseAuthorization();

app.UseDefaultFiles();
app.UseStaticFiles();

app.MapGet("/healthz", () => Results.Text("ok"));

app.MapPost("/api/pcs", (HttpRequest request, IOptions<RelayOptions> options, RelayTokens tokens) =>
{
    var given = request.Headers["X-Registration-Key"].ToString();

    if (!CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(given), Encoding.UTF8.GetBytes(options.Value.RegistrationKey)))
        return Results.Problem("The registration key is wrong.", statusCode: StatusCodes.Status401Unauthorized);

    var pcId = RelayTokens.NewPcId();

    return Results.Ok(new { pcId, pcToken = tokens.PcToken(pcId) });

}).RequireRateLimiting("register");

app.MapHub<RelayHub>(RelayHub.Path);

// The phone app's own pages: anything else that is not a file gets index.html.
app.MapFallbackToFile("index.html");

app.Run();

/// <summary>For the tests: WebApplicationFactory needs a type from this assembly.</summary>
public partial class Program;
