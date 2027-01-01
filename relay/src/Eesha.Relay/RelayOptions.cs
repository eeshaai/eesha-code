namespace Eesha.Relay;

/// <summary>
/// The relay's settings, from the "Relay" section of appsettings.json or
/// from environment variables (Relay__Secret, Relay__RegistrationKey).
/// </summary>
public sealed class RelayOptions
{
    public const string Section = "Relay";

    /// <summary>
    /// The relay's own secret, base64, at least 32 bytes. Every token the
    /// relay hands out is signed with it, so the relay keeps no list of
    /// PCs or phones. A new secret makes every token stop working: each PC
    /// must run `eesha relay setup` again and each phone must pair again.
    /// </summary>
    public string Secret { get; set; } = "";

    /// <summary>
    /// What a PC must send to register on this relay. Without it anyone
    /// could use the relay to pass their own traffic. Keep it private.
    /// </summary>
    public string RegistrationKey { get; set; } = "";

    /// <summary>How many times one address may register a PC in a minute. More is someone guessing the key.</summary>
    public int RegistrationsPerMinute { get; set; } = 5;

    /// <summary>The largest message the relay passes on, in bytes.</summary>
    public long MaxMessageBytes { get; set; } = 1024 * 1024;

    /// <summary>The secret as bytes. Throws when it is missing or too short, so a bad setup fails at start.</summary>
    public byte[] SecretBytes()
    {
        byte[] bytes;

        try
        {
            bytes = Convert.FromBase64String(Secret);
        }
        catch (FormatException)
        {
            throw new InvalidOperationException("Relay:Secret must be base64. Make one with: openssl rand -base64 32");
        }

        if (bytes.Length < 32)
            throw new InvalidOperationException("Relay:Secret must be at least 32 bytes. Make one with: openssl rand -base64 32");

        return bytes;
    }

    /// <summary>Throws when the settings cannot work.</summary>
    public void Check()
    {
        SecretBytes();

        if (RegistrationKey.Length < 16)
            throw new InvalidOperationException("Relay:RegistrationKey must be at least 16 characters.");

        if (RegistrationsPerMinute < 1)
            throw new InvalidOperationException("Relay:RegistrationsPerMinute must be at least 1.");

        if (MaxMessageBytes < 64 * 1024)
            throw new InvalidOperationException("Relay:MaxMessageBytes must be at least 65536.");
    }
}
