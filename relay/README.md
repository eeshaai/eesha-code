# Eesha Code relay

Use Eesha Code from your phone while Eesha Code keeps running on your PC.

## 1. How it works

```
 Phone (web app)  ──wss──►  Relay (this folder)  ◄──wss──  PC (eesha start)
```

1. Both your PC and your phone open a connection **out** to the relay. Your PC needs no open port, no port forwarding and no VPN.
2. You pair the phone once, by scanning a QR code that `eesha relay pair` shows on the PC.
3. Everything the phone and the PC say to each other is encrypted end to end. The relay only passes the bytes on and never has a key. But the relay also serves the phone app's own code. So someone who takes over the relay can send the phone changed code, and that code can read the pairing QR code and your chats. Run the relay yourself, on a machine only you control.
4. Eesha Code on the PC still listens on `127.0.0.1` only, as before. The phone never reaches it directly.
5. The relay is a preview behind a feature flag, **off** by default. It works only after you turn the flag on (part 3) and run `eesha relay setup`. Without both, nothing changes.

What the phone app can do (and nothing more itself):

- See the chat list, open a chat, read it live, send a text message, answer the agent's questions and permission requests, and press Stop.
- Start a new chat, but only in one of your workspaces.

What the phone app cannot do itself: change settings, open files, use the shell, git or connectors, or send files. The PC refuses those requests even if the phone asks.

But a phone sends prompts and answers permission cards. So it can ask the agent to read files, run commands or change code, as far as that chat's permission level lets the agent. Treat a paired phone like a second keyboard for your agents.

## 2. Run the relay on your own machine (to try it)

You need the .NET 10 SDK and Node 22.

```powershell
# 1. Build the phone app into the relay's wwwroot folder
cd relay/web
npm ci
npm run build

# 2. Start the relay (port 5232, with the development secret and key)
cd ../src/Eesha.Relay
dotnet run
```

Check it: open <http://localhost:5232/healthz>, it says `ok`. Build the phone app before you start the relay: a relay started with no `wwwroot` folder serves no pages until it is started again.

The development settings are in `src/Eesha.Relay/appsettings.Development.json`. The registration key there is `dev-registration-key`. Never use those values on a real server.

## 3. Connect Eesha Code and pair a phone

First turn on the feature flag. Add this to `~/.eesha/settings.json` (or in Eesha Code: Settings > settings.json):

```json
"features": { "phoneRelay": true }
```

Only your own `~/.eesha/settings.json` can turn it on. A workspace's `.eesha/settings.json` cannot. With the flag off, every `eesha relay` command only says how to turn it on, and the server does not connect to a relay even if `relay.json` says on. If you turn the flag off later, a running Eesha Code drops the relay at its next start, or at once when you run any `eesha relay` command.

Then, on the PC, with Eesha Code built from this branch:

```powershell
eesha relay setup http://localhost:5232 --key dev-registration-key
eesha start
eesha relay pair
```

1. `eesha relay setup` registers this PC on the relay and saves `~/.eesha/relay.json`. That file holds the PC's private key, so keep it to yourself.
2. `eesha relay pair` shows a QR code in the terminal and a link under it. It works once, for 10 minutes.
3. On the phone, scan the QR code with the camera and open the link. Tap **Pair**. The terminal says `Paired with "<phone name>"`.
4. The phone shows your chats. On the phone's browser menu, use **Add to Home screen** to get it as an app.

Trying it on the same PC: a phone cannot reach `localhost` on your PC. To try the phone screens on the PC itself, open the link `eesha relay pair` printed in a desktop browser (it works on `localhost`). For a real phone, part 4 puts the relay on https in a few minutes, with no server.

Other commands:

| Command | What it does |
|---|---|
| `eesha relay status` | Says whether the PC is connected to the relay, and lists the paired phones. |
| `eesha relay remove <phone>` | Unpairs a phone by its name or id. It is cut off at once. |
| `eesha relay off` / `on` | Stops or starts using the relay. Phones stay paired. |

## 4. Try it on a real phone today (no server)

A phone only allows the encryption on an https page, and it cannot reach `localhost`. The quickest way to both is a free Cloudflare quick tunnel: it gives the relay running on your PC a public https address, with no account and no open port. The address is new each time you start the tunnel, so this is for trying it out. For every day, use part 5.

Run each step in PowerShell on the PC.

1. Build Eesha Code from this branch and the phone app (once), and turn on the `phoneRelay` flag as in part 3:

   ```powershell
   npm ci; npm run build; npm link
   cd relay/web; npm ci; npm run build; cd ../..
   ```

2. Start the relay with your own secret and registration key. Do not use the development key here: the tunnel makes the relay reachable from the internet.

   ```powershell
   function New-Secret($size) { $bytes = New-Object byte[] $size; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes); [Convert]::ToBase64String($bytes) }
   $env:Relay__Secret = New-Secret 32
   $env:Relay__RegistrationKey = New-Secret 24
   $env:Relay__RegistrationKey   # copy it for step 4
   dotnet run --project relay/src/Eesha.Relay
   ```

3. In a second PowerShell window, install `cloudflared` once and start the tunnel:

   ```powershell
   winget install --id Cloudflare.cloudflared
   cloudflared tunnel --url http://localhost:5232
   ```

   It prints an address like `https://some-words.trycloudflare.com`. Open that address followed by `/healthz` on the phone: it says `ok`.

4. In a third window, connect Eesha Code to it and pair:

   ```powershell
   eesha relay setup https://some-words.trycloudflare.com --key <the key from step 2>
   eesha start
   eesha relay pair
   ```

5. Scan the QR code with the phone's camera, open the link, and tap **Pair**. The phone shows your chats.

When you stop the tunnel, the address stops working. Next time, do steps 2 to 5 again: the relay gets a new secret, the tunnel a new address, so `eesha relay setup` runs again and the phone pairs again (the phone app keeps its pairing per address).

Instead of the quick tunnel, any https front end works the same way: Tailscale Funnel gives a fixed `https://<pc>.<tailnet>.ts.net` address (the phone needs no Tailscale app), or a server as in part 5.

## 5. Run the relay on a server

Phones only allow the encryption on **https** pages. So the relay must sit behind https.

1. Make two secrets:
   - `Relay__Secret`: `openssl rand -base64 32`. The relay signs every token with it. Changing it later means every PC runs `eesha relay setup` again and every phone pairs again.
   - `Relay__RegistrationKey`: any long random text. A PC needs it to register. Without it anyone could use your relay.
2. Build and run the image, from the repository's root folder:

   ```bash
   docker build -f relay/Dockerfile -t eesha-relay .
   docker run -d --restart unless-stopped -p 127.0.0.1:8080:8080 \
     -e Relay__Secret="..." -e Relay__RegistrationKey="..." eesha-relay
   ```

   `127.0.0.1:8080` keeps the relay itself off the internet: only the https proxy on the same machine reaches it. The relay trusts the proxy's `X-Forwarded-For` header for its limit on registrations, so it must not be reachable without the proxy.

3. Put https in front of it. With [Caddy](https://caddyserver.com) the whole config is:

   ```
   relay.example.com {
       reverse_proxy localhost:8080
   }
   ```

4. On the PC: `eesha relay setup https://relay.example.com --key <registration key>`.

One small VM is enough for one person. The relay keeps nothing on disk.

## 6. Settings

| Setting | Default | What it does |
|---|---|---|
| `Relay:Secret` | none, must be set | Base64, at least 32 bytes. Signs the tokens. |
| `Relay:RegistrationKey` | none, must be set | At least 16 characters. Needed to register a PC. |
| `Relay:RegistrationsPerMinute` | 5 | Registrations one address may make in a minute. |
| `Relay:MaxMessageBytes` | 1048576 | The largest message the relay passes on. |

The relay refuses to start when the secret or the key is missing or too short. As environment variables, write `__` for `:` (`Relay__Secret`).

## 7. Security, in short

1. **Keys.** The PC has one long-lived X25519 key pair. Each phone makes its own when it pairs; its private key stays in the phone browser's storage and cannot be read out by any script.
2. **Pairing.** The QR code holds the PC's public key and a one-use secret, after `#` in the link, so the browser never sends it to the relay. The phone proves it read the secret. A relay that only passes bytes never sees the QR code, so it cannot pair a key of its own. A taken-over relay can: it serves the phone app, so it can serve code that reads the secret from the link (see point 3 of part 1). Five wrong tries end the QR code.
3. **Each connection** does a fresh key exchange (X25519), mixed with the long-lived keys, then AES-256-GCM. Only the paired phone and the PC can work out the keys. Fresh keys each time mean recorded traffic stays unreadable even if a long-lived key leaks later.
4. **Order.** Every message carries a counter. A message the relay replays, drops or reorders is refused, and the session ends.
5. **Tokens.** The relay's tokens only let a PC or a phone pass bytes. They are signed with the relay's secret, so the relay keeps no list of users. A phone token works only for its own PC.
6. **Unpairing** (`eesha relay remove`) takes effect on the PC, which holds the list of phone keys. A removed phone's relay token still passes bytes, but the PC refuses its sessions.
7. The encryption uses only the Web Crypto API, built into Node and into phone browsers (iOS 17+, Android Chrome). No crypto package is added.

## 8. Scaling later

The relay keeps no state of its own besides SignalR's groups. To run more than one node, add a Redis backplane (`AddStackExchangeRedis`) and sticky sessions are not needed (the clients use WebSockets with no negotiate step). Accounts and a list of devices in Postgres can come later if more people use one relay; today the signed tokens make them unnecessary.

## 9. Folders

| Folder | What is in it |
|---|---|
| `src/Eesha.Relay` | The relay: ASP.NET Core and SignalR. |
| `tests/Eesha.Relay.Tests` | Its tests: tokens, pairing, who can reach whom. |
| `web` | The phone app: React, Vite and TypeScript. Built into the relay's `wwwroot`. |
| `e2e` | End-to-end tests: a real relay, Eesha Code's relay code, and a phone played in Node. |
| `../src/shared/relay` | The encryption and messages, shared by Eesha Code and the phone app. |
| `../src/server/relay` | Eesha Code's side: the connection to the relay, the phone sessions, `eesha relay`. |

Run the end-to-end tests with a relay running:

```powershell
$env:RELAY_URL="http://localhost:5232"; $env:RELAY_KEY="dev-registration-key"
npx vitest run --config relay/e2e/vitest.config.ts
```
