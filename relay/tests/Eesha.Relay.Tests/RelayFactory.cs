using System.Net.Http.Json;
using System.Security.Cryptography;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.Mvc.Testing;
using Microsoft.AspNetCore.SignalR.Client;

namespace Eesha.Relay.Tests;

/// <summary>The relay, running in the test, with its own secret and registration key.</summary>
public class RelayFactory : WebApplicationFactory<Program>
{
    /// <summary>How many registrations a minute the relay takes. Many, so the tests never hit the limit.</summary>
    protected virtual int RegistrationsPerMinute => 1000;

    public const string RegistrationKey = "test-registration-key-123";

    public string Secret { get; } = Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));

    protected override void ConfigureWebHost(IWebHostBuilder builder)
    {
        builder.UseEnvironment("Testing");
        builder.UseSetting("Relay:Secret", Secret);
        builder.UseSetting("Relay:RegistrationKey", RegistrationKey);
        builder.UseSetting("Relay:RegistrationsPerMinute", RegistrationsPerMinute.ToString());
    }

    /// <summary>Registers a PC, as `eesha relay setup` does.</summary>
    public async Task<Registered> RegisterPc()
    {
        var client = CreateClient();
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/pcs");

        request.Headers.Add("X-Registration-Key", RegistrationKey);

        using var response = await client.SendAsync(request);

        response.EnsureSuccessStatusCode();

        return (await response.Content.ReadFromJsonAsync<Registered>())!;
    }

    /// <summary>A hub connection, with a token or none.</summary>
    public HubConnection Connect(string? token = null) =>
        new HubConnectionBuilder()
            .WithUrl(new Uri(Server.BaseAddress, "/hub"), options =>
            {
                options.HttpMessageHandlerFactory = _ => Server.CreateHandler();
                options.Transports = HttpTransportType.LongPolling;

                if (token is not null)
                    options.AccessTokenProvider = () => Task.FromResult<string?>(token);
            })
            .Build();
}

public sealed record Registered(string PcId, string PcToken);

/// <summary>The relay with its normal limit on registrations.</summary>
public sealed class LimitedRelayFactory : RelayFactory
{
    protected override int RegistrationsPerMinute => 2;
}
