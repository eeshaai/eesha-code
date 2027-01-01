namespace Eesha.Relay.Tests;

public class RelayOptionsTests
{
    [Theory]
    [InlineData("", "a-long-enough-registration-key")]
    [InlineData("c2hvcnQ=", "a-long-enough-registration-key")]
    [InlineData("not base64 !!", "a-long-enough-registration-key")]
    [InlineData("MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE=", "short")]
    public void Settings_that_cannot_work_are_refused(string secret, string key) =>
        Assert.Throws<InvalidOperationException>(() => new RelayOptions { Secret = secret, RegistrationKey = key }.Check());

    [Fact]
    public void Good_settings_pass() =>
        new RelayOptions { Secret = "MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE=", RegistrationKey = "a-long-enough-registration-key" }.Check();
}
