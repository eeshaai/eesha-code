using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace Eesha.Relay;

/// <summary>Who a token says its holder is: a PC, or one phone of one PC.</summary>
public sealed record RelayIdentity(string Role, string PcId, string? PhoneId)
{
    public const string Pc = "pc";

    public const string Phone = "phone";
}

/// <summary>
/// The tokens the relay hands out. Each is signed with the relay's secret
/// (HMAC-SHA256), so the relay can check one without keeping any list:
///
///   pc.{pcId}.{signature}             a PC, from POST /api/pcs
///   phone.{pcId}.{phoneId}.{signature} a phone of that PC, from pairing
///
/// A token only lets its holder pass bytes to the other side. It reads
/// nothing: what passes is encrypted end to end between the PC and the
/// phone, and the PC refuses any phone it did not pair.
/// </summary>
public sealed partial class RelayTokens(byte[] secret)
{
    /// <summary>An id: 16 bytes as base64url, 22 characters.</summary>
    [GeneratedRegex("^[A-Za-z0-9_-]{22}$")]
    public static partial Regex IdPattern();

    /// <summary>A new PC id.</summary>
    public static string NewPcId() => Base64Url(RandomNumberGenerator.GetBytes(16));

    public string PcToken(string pcId)
    {
        CheckId(pcId);

        return $"{RelayIdentity.Pc}.{pcId}.{Sign($"pc|{pcId}")}";
    }

    public string PhoneToken(string pcId, string phoneId)
    {
        CheckId(pcId);
        CheckId(phoneId);

        return $"{RelayIdentity.Phone}.{pcId}.{phoneId}.{Sign($"phone|{pcId}|{phoneId}")}";
    }

    /// <summary>Who the token is for, or null when it is not one of ours.</summary>
    public RelayIdentity? Read(string? token)
    {
        if (string.IsNullOrEmpty(token) || token.Length > 200)
            return null;

        var parts = token.Split('.');

        if (parts is [RelayIdentity.Pc, var pcId, var mac] && IdPattern().IsMatch(pcId) && Same(mac, Sign($"pc|{pcId}")))
            return new RelayIdentity(RelayIdentity.Pc, pcId, null);

        if (parts is [RelayIdentity.Phone, var ofPc, var phoneId, var phoneMac]
            && IdPattern().IsMatch(ofPc) && IdPattern().IsMatch(phoneId) && Same(phoneMac, Sign($"phone|{ofPc}|{phoneId}")))
            return new RelayIdentity(RelayIdentity.Phone, ofPc, phoneId);

        return null;
    }

    private string Sign(string what) =>
        Base64Url(HMACSHA256.HashData(secret, Encoding.UTF8.GetBytes($"eesha-relay/1|{what}")));

    private static bool Same(string given, string expected) =>
        CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(given), Encoding.UTF8.GetBytes(expected));

    private static void CheckId(string id)
    {
        if (!IdPattern().IsMatch(id))
            throw new ArgumentException("Not a relay id.", nameof(id));
    }

    public static string Base64Url(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}
