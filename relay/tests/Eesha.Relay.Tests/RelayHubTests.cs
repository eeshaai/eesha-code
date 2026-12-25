using System.Net;
using Microsoft.AspNetCore.SignalR;
using Microsoft.AspNetCore.SignalR.Client;

namespace Eesha.Relay.Tests;

public class RelayHubTests(RelayFactory relay) : IClassFixture<RelayFactory>
{
    private sealed record Request(string ConnectionId, string PhoneKey, string Proof, string Name);

    private sealed record FromPhone(string PhoneId, string Payload);

    /// <summary>A PC on the relay, with what reaches it.</summary>
    private async Task<(Registered Pc, HubConnection Hub, Inbox<Request> Requests, Inbox<FromPhone> Messages)> OnlinePc()
    {
        var pc = await relay.RegisterPc();
        var hub = relay.Connect(pc.PcToken);
        var requests = new Inbox<Request>();
        var messages = new Inbox<FromPhone>();

        hub.On<string, string, string, string>("PairingRequest", (connection, key, proof, name) => requests.Add(new Request(connection, key, proof, name)));
        hub.On<string, string>("FromPhone", (phoneId, payload) => messages.Add(new FromPhone(phoneId, payload)));

        await hub.StartAsync();

        return (pc, hub, requests, messages);
    }

    private static readonly string PhoneKey = new('A', 43);

    private static readonly string Proof = new('B', 43);

    /// <summary>A phone paired through the hub, as the phone app does it, with its token.</summary>
    private async Task<string> Pair(Registered pc, HubConnection pcHub, Inbox<Request> requests, string phoneId)
    {
        await using var anonymous = relay.Connect();
        var paired = new Inbox<(string, string)>();

        anonymous.On<string, string>("Paired", (id, token) => paired.Add((id, token)));
        await anonymous.StartAsync();

        await anonymous.InvokeAsync("RequestPairing", pc.PcId, PhoneKey, Proof, "Pixel");

        var request = requests.Next();

        Assert.Equal(PhoneKey, request.PhoneKey);
        Assert.Equal(Proof, request.Proof);
        Assert.Equal("Pixel", request.Name);

        await pcHub.InvokeAsync("ApprovePairing", request.ConnectionId, phoneId);

        var (gotId, token) = paired.Next();

        Assert.Equal(phoneId, gotId);

        return token;
    }

    [Fact]
    public async Task Registration_needs_the_key()
    {
        using var response = await relay.CreateClient().PostAsync("/api/pcs", null);

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Fact]
    public async Task Health_answers_ok_with_the_security_headers()
    {
        using var response = await relay.CreateClient().GetAsync("/healthz");

        Assert.Equal("ok", await response.Content.ReadAsStringAsync());
        Assert.Contains("frame-ancestors 'none'", response.Headers.GetValues("Content-Security-Policy").Single());
        Assert.Equal("nosniff", response.Headers.GetValues("X-Content-Type-Options").Single());
    }

    [Fact]
    public async Task A_phone_pairs_then_talks_to_its_pc_both_ways()
    {
        var (pc, pcHub, requests, messages) = await OnlinePc();
        var phoneId = RelayTokens.NewPcId();
        var token = await Pair(pc, pcHub, requests, phoneId);

        await using var phone = relay.Connect(token);
        var fromPc = new Inbox<string>();

        phone.On<string>("FromPc", fromPc.Add);
        await phone.StartAsync();

        await phone.InvokeAsync("ToPc", "sealed bytes up");

        Assert.Equal(new FromPhone(phoneId, "sealed bytes up"), messages.Next());

        await pcHub.InvokeAsync("ToPhone", phoneId, "sealed bytes down");

        Assert.Equal("sealed bytes down", fromPc.Next());

        await pcHub.DisposeAsync();
    }

    [Fact]
    public async Task A_phone_reaches_only_its_own_pc()
    {
        var (pcA, hubA, requestsA, messagesA) = await OnlinePc();
        var (_, hubB, _, messagesB) = await OnlinePc();
        var phoneId = RelayTokens.NewPcId();
        var token = await Pair(pcA, hubA, requestsA, phoneId);

        await using var phone = relay.Connect(token);
        var fromPc = new Inbox<string>();

        phone.On<string>("FromPc", fromPc.Add);
        await phone.StartAsync();

        await phone.InvokeAsync("ToPc", "for A");

        Assert.Equal("for A", messagesA.Next().Payload);
        Assert.True(messagesB.Quiet());

        // PC B names A's phone: it only reaches phone:{B}:{id}, a group with nobody in it.
        await hubB.InvokeAsync("ToPhone", phoneId, "from B");

        Assert.True(fromPc.Quiet());

        await hubA.DisposeAsync();
        await hubB.DisposeAsync();
    }

    [Fact]
    public async Task A_caller_with_no_token_can_only_ask_to_pair()
    {
        await using var anonymous = relay.Connect();

        await anonymous.StartAsync();

        await Assert.ThrowsAsync<HubException>(() => anonymous.InvokeAsync("ToPc", "x"));
        await Assert.ThrowsAsync<HubException>(() => anonymous.InvokeAsync("ToPhone", RelayTokens.NewPcId(), "x"));
        await Assert.ThrowsAsync<HubException>(() => anonymous.InvokeAsync("ApprovePairing", "abc", RelayTokens.NewPcId()));
    }

    [Fact]
    public async Task A_phone_cannot_approve_pairings()
    {
        var (pc, pcHub, requests, _) = await OnlinePc();
        var token = await Pair(pc, pcHub, requests, RelayTokens.NewPcId());

        await using var phone = relay.Connect(token);

        await phone.StartAsync();

        await Assert.ThrowsAsync<HubException>(() => phone.InvokeAsync("ApprovePairing", "abc", RelayTokens.NewPcId()));
        await Assert.ThrowsAsync<HubException>(() => phone.InvokeAsync("ToPhone", RelayTokens.NewPcId(), "x"));

        await pcHub.DisposeAsync();
    }

    [Fact]
    public async Task A_pairing_request_that_is_not_well_formed_is_refused()
    {
        await using var anonymous = relay.Connect();

        await anonymous.StartAsync();

        await Assert.ThrowsAsync<HubException>(() => anonymous.InvokeAsync("RequestPairing", "not-an-id", PhoneKey, Proof, "x"));
        await Assert.ThrowsAsync<HubException>(() => anonymous.InvokeAsync("RequestPairing", RelayTokens.NewPcId(), "short", Proof, "x"));
    }

    [Fact]
    public async Task A_refused_pairing_reaches_the_phone()
    {
        var (pc, pcHub, requests, _) = await OnlinePc();

        await using var anonymous = relay.Connect();
        var refused = new Inbox<string>();

        anonymous.On<string>("PairingRefused", refused.Add);
        await anonymous.StartAsync();

        await anonymous.InvokeAsync("RequestPairing", pc.PcId, PhoneKey, Proof, "Pixel");
        await pcHub.InvokeAsync("RefusePairing", requests.Next().ConnectionId, "The QR code ran out.");

        Assert.Equal("The QR code ran out.", refused.Next());

        await pcHub.DisposeAsync();
    }

    [Fact]
    public async Task Phones_hear_when_their_pc_comes_and_goes()
    {
        var (pc, pcHub, requests, _) = await OnlinePc();
        var token = await Pair(pc, pcHub, requests, RelayTokens.NewPcId());

        await using var phone = relay.Connect(token);
        var news = new Inbox<string>();

        phone.On("PcOnline", () => news.Add("online"));
        phone.On("PcOffline", () => news.Add("offline"));
        await phone.StartAsync();

        await pcHub.StopAsync();
        Assert.Equal("offline", news.Next());

        await pcHub.StartAsync();
        Assert.Equal("online", news.Next());

        await pcHub.DisposeAsync();
    }

    [Fact]
    public async Task A_bad_token_cannot_connect()
    {
        await using var hub = relay.Connect("pc.aaaaaaaaaaaaaaaaaaaaaa.forged");

        await Assert.ThrowsAnyAsync<Exception>(() => hub.StartAsync());
    }
}
