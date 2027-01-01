using System.Text.RegularExpressions;
using Microsoft.AspNetCore.SignalR;

namespace Eesha.Relay;

/// <summary>What the hub calls on a PC.</summary>
public interface IPcClient
{
    /// <summary>A phone asks to pair. The PC checks the proof and answers with ApprovePairing or RefusePairing.</summary>
    Task PairingRequest(string connectionId, string phoneKey, string proof, string name);

    /// <summary>A message from one of this PC's phones. The relay cannot read it.</summary>
    Task FromPhone(string phoneId, string payload);
}

/// <summary>What the hub calls on a phone.</summary>
public interface IPhoneClient
{
    /// <summary>A message from the PC. The relay cannot read it.</summary>
    Task FromPc(string payload);

    /// <summary>The PC connected (again). The phone starts a new session with it.</summary>
    Task PcOnline();

    /// <summary>The PC's connection to the relay went.</summary>
    Task PcOffline();

    /// <summary>The PC accepted the pairing: the phone's relay token.</summary>
    Task Paired(string phoneId, string phoneToken);

    /// <summary>The PC refused the pairing, in plain words.</summary>
    Task PairingRefused(string reason);
}

/// <summary>One client type for both sides: SignalR needs one per hub.</summary>
public interface IRelayClient : IPcClient, IPhoneClient;

/// <summary>
/// The relay itself: it passes messages between one PC and its phones,
/// and nothing else. It keeps no state of its own beyond SignalR's groups,
/// so more relay nodes can share the load behind a Redis backplane
/// (AddStackExchangeRedis) with no change here.
///
/// Groups:
///   pc:{pcId}                  the PC's connection
///   phones:{pcId}              every phone connection of that PC
///   phone:{pcId}:{phoneId}     one phone's connections
///
/// A PC can only reach its own phones, and a phone only its own PC,
/// because each group name is built from the caller's own token.
/// </summary>
public sealed partial class RelayHub(RelayTokens tokens, ILogger<RelayHub> logger) : Hub<IRelayClient>
{
    public const string Path = "/hub";

    /// <summary>A SignalR connection id: letters, digits, dashes and underscores.</summary>
    [GeneratedRegex("^[A-Za-z0-9_-]{1,64}$")]
    private static partial Regex ConnectionIdPattern();

    public static string PcGroup(string pcId) => $"pc:{pcId}";

    public static string PhonesGroup(string pcId) => $"phones:{pcId}";

    public static string PhoneGroup(string pcId, string phoneId) => $"phone:{pcId}:{phoneId}";

    private RelayIdentity? Caller => RelayAuthentication.IdentityOf(Context.User);

    public override async Task OnConnectedAsync()
    {
        var caller = Caller;

        if (caller?.Role == RelayIdentity.Pc)
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, PcGroup(caller.PcId));
            await Clients.Group(PhonesGroup(caller.PcId)).PcOnline();

            logger.LogInformation("A PC connected: {PcId}.", caller.PcId);
        }
        else if (caller is { Role: RelayIdentity.Phone, PhoneId: not null })
        {
            await Groups.AddToGroupAsync(Context.ConnectionId, PhonesGroup(caller.PcId));
            await Groups.AddToGroupAsync(Context.ConnectionId, PhoneGroup(caller.PcId, caller.PhoneId));
        }

        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        var caller = Caller;

        if (caller?.Role == RelayIdentity.Pc)
        {
            await Clients.Group(PhonesGroup(caller.PcId)).PcOffline();

            logger.LogInformation("A PC went: {PcId}.", caller.PcId);
        }

        await base.OnDisconnectedAsync(exception);
    }

    // -------------------------------------------------------------
    // Pairing: a phone with no token yet
    // -------------------------------------------------------------

    /// <summary>
    /// A phone that scanned the QR code asks the PC to pair. Passed to the
    /// PC as it is: only the PC can check the proof, since only the PC and
    /// the phone saw the QR code.
    /// </summary>
    public async Task RequestPairing(string pcId, string phoneKey, string proof, string name)
    {
        if (!RelayTokens.IdPattern().IsMatch(pcId))
            throw new HubException("That is not a PC id.");

        if (phoneKey.Length is < 40 or > 60 || proof.Length is < 40 or > 60)
            throw new HubException("The pairing request is not well formed.");

        name = name.Length > 80 ? name[..80] : name;

        await Clients.Group(PcGroup(pcId)).PairingRequest(Context.ConnectionId, phoneKey, proof, name);
    }

    /// <summary>The PC accepts a phone: the relay makes the phone's token and hands it over.</summary>
    public async Task ApprovePairing(string connectionId, string phoneId)
    {
        var pc = RequireRole(RelayIdentity.Pc);

        if (!ConnectionIdPattern().IsMatch(connectionId) || !RelayTokens.IdPattern().IsMatch(phoneId))
            throw new HubException("The approval is not well formed.");

        await Clients.Client(connectionId).Paired(phoneId, tokens.PhoneToken(pc.PcId, phoneId));

        logger.LogInformation("PC {PcId} paired a phone.", pc.PcId);
    }

    /// <summary>The PC refuses a phone.</summary>
    public async Task RefusePairing(string connectionId, string reason)
    {
        RequireRole(RelayIdentity.Pc);

        if (!ConnectionIdPattern().IsMatch(connectionId))
            throw new HubException("The refusal is not well formed.");

        await Clients.Client(connectionId).PairingRefused(reason.Length > 200 ? reason[..200] : reason);
    }

    // -------------------------------------------------------------
    // Messages
    // -------------------------------------------------------------

    /// <summary>A phone sends a message to its PC.</summary>
    public async Task ToPc(string payload)
    {
        var phone = RequireRole(RelayIdentity.Phone);

        await Clients.Group(PcGroup(phone.PcId)).FromPhone(phone.PhoneId!, payload);
    }

    /// <summary>The PC sends a message to one of its phones.</summary>
    public async Task ToPhone(string phoneId, string payload)
    {
        var pc = RequireRole(RelayIdentity.Pc);

        if (!RelayTokens.IdPattern().IsMatch(phoneId))
            throw new HubException("That is not a phone id.");

        await Clients.Group(PhoneGroup(pc.PcId, phoneId)).FromPc(payload);
    }

    private RelayIdentity RequireRole(string role)
    {
        var caller = Caller;

        if (caller?.Role != role)
            throw new HubException(role == RelayIdentity.Pc ? "Only a PC may do this." : "Only a paired phone may do this.");

        return caller;
    }
}
