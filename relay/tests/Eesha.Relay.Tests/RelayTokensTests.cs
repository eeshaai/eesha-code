using System.Security.Cryptography;

namespace Eesha.Relay.Tests;

public class RelayTokensTests
{
    private static readonly RelayTokens Tokens = new(RandomNumberGenerator.GetBytes(32));

    [Fact]
    public void A_pc_token_reads_back_as_that_pc()
    {
        var pcId = RelayTokens.NewPcId();

        Assert.Equal(new RelayIdentity("pc", pcId, null), Tokens.Read(Tokens.PcToken(pcId)));
    }

    [Fact]
    public void A_phone_token_reads_back_as_that_phone_of_that_pc()
    {
        var pcId = RelayTokens.NewPcId();
        var phoneId = RelayTokens.NewPcId();

        Assert.Equal(new RelayIdentity("phone", pcId, phoneId), Tokens.Read(Tokens.PhoneToken(pcId, phoneId)));
    }

    [Fact]
    public void A_token_with_another_id_is_refused()
    {
        var token = Tokens.PcToken(RelayTokens.NewPcId());
        var parts = token.Split('.');

        Assert.Null(Tokens.Read($"pc.{RelayTokens.NewPcId()}.{parts[2]}"));
    }

    [Fact]
    public void A_phone_token_cannot_be_moved_to_another_pc()
    {
        var phoneId = RelayTokens.NewPcId();
        var parts = Tokens.PhoneToken(RelayTokens.NewPcId(), phoneId).Split('.');

        Assert.Null(Tokens.Read($"phone.{RelayTokens.NewPcId()}.{phoneId}.{parts[3]}"));
    }

    [Fact]
    public void A_token_signed_with_another_secret_is_refused()
    {
        var other = new RelayTokens(RandomNumberGenerator.GetBytes(32));

        Assert.Null(Tokens.Read(other.PcToken(RelayTokens.NewPcId())));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("pc")]
    [InlineData("pc.short.sig")]
    [InlineData("admin.aaaaaaaaaaaaaaaaaaaaaa.sig")]
    public void Anything_else_is_refused(string? token) => Assert.Null(Tokens.Read(token));

    [Fact]
    public void A_pc_token_is_not_a_phone_token()
    {
        var pcId = RelayTokens.NewPcId();
        var parts = Tokens.PcToken(pcId).Split('.');

        Assert.Null(Tokens.Read($"phone.{pcId}.{pcId}.{parts[2]}"));
    }
}
