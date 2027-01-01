using System.Net;

namespace Eesha.Relay.Tests;

public class RegistrationLimitTests(LimitedRelayFactory relay) : IClassFixture<LimitedRelayFactory>
{
    [Fact]
    public async Task Too_many_registrations_from_one_address_are_refused()
    {
        await relay.RegisterPc();
        await relay.RegisterPc();

        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/pcs");

        request.Headers.Add("X-Registration-Key", RelayFactory.RegistrationKey);

        using var response = await relay.CreateClient().SendAsync(request);

        Assert.Equal(HttpStatusCode.TooManyRequests, response.StatusCode);
    }
}
