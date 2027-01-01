import * as os from "os";

import { exportPrivateKey, makeKeyPair, toBase64Url } from "../../shared/relay/crypto";
import { qrText } from "./qrText";
import { readRelayFile, relayFilePath, relayUrlOf, writeRelayFile, type RelayFile } from "./relayFile";
import type { RelayStatus } from "./relayLink";

/*
 * `eesha relay ...`: use Eesha Code from your phone, through a relay.
 *
 *   eesha relay setup <relay address> --key <registration key> [--name <PC name>]
 *   eesha relay pair         shows a QR code; scan it with the phone
 *   eesha relay status       is it connected, and which phones are paired
 *   eesha relay remove <phone name or id>
 *   eesha relay off | on
 */

export const RELAY_USAGE = `Use Eesha Code from your phone, through a relay you run.

  eesha relay setup <relay address> --key <registration key> [--name <PC name>]
                        Register this PC on the relay and turn the relay on.
                        The key is the relay's Relay:RegistrationKey. It can
                        also come from the EESHA_RELAY_KEY environment variable.
  eesha relay pair      Show a QR code. Scan it with your phone's camera to
                        pair the phone. Works once, for 10 minutes.
  eesha relay status    Say whether the relay is connected, and list the phones.
  eesha relay remove <phone>
                        Unpair a phone, by its name or id. It is cut off at once.
  eesha relay off       Stop using the relay. Phones stay paired.
  eesha relay on        Use the relay again.

A preview: it works only with "features": { "phoneRelay": true } in your
~/.eesha/settings.json. Then the relay is still off until you run setup.
Eesha Code still listens on this PC only: the phone reaches it through the
relay, end-to-end encrypted.`;

/** How the command reaches the running server: undefined when no server runs. */
export type ServerCall = (method: "GET" | "POST", route: string) => Promise<unknown> | undefined;

export async function relayCommand(args: string[], server: ServerCall): Promise<number> {

    const [action, ...rest] = args;

    switch (action) {

        case "setup":
            return setup(rest, server);

        case "pair":
            return pair(server);

        case "status":
            return status(server);

        case "remove":
            return remove(rest.join(" "), server);

        case "on":
        case "off":
            return turn(action === "on", server);

        default:
            console.log(RELAY_USAGE);

            return action === undefined || action === "help" || action === "--help" ? 0 : 2;
    }
}

function option(args: string[], name: string): string | undefined {

    const at = args.indexOf(name);

    return at >= 0 ? args[at + 1] : undefined;
}

async function setup(args: string[], server: ServerCall): Promise<number> {

    // The address is the one word that is neither an option nor an option's value.
    const address = args.filter((arg, at) => !arg.startsWith("--") && args[at - 1] !== "--key" && args[at - 1] !== "--name")[0];
    const key = option(args, "--key") ?? process.env.EESHA_RELAY_KEY;
    const name = option(args, "--name") ?? os.hostname();

    if (!address || !key) {

        console.error("Give the relay's address and its registration key: eesha relay setup https://relay.example.com --key <key>");

        return 2;
    }

    const url = relayUrlOf(address);

    if (typeof url !== "string") {

        console.error(url.problem);

        return 2;
    }

    let answer: Response;

    try {

        answer = await fetch(`${url}/api/pcs`, { method: "POST", headers: { "X-Registration-Key": key } });

    } catch (error) {

        console.error(`Could not reach the relay at ${url}: ${(error as Error).message}`);

        return 1;
    }

    if (answer.status === 401) {

        console.error("The relay refused the registration key.");

        return 1;
    }

    if (!answer.ok) {

        console.error(`The relay answered ${answer.status}. Is ${url} an Eesha Code relay?`);

        return 1;
    }

    const registered = await answer.json().catch(() => undefined) as { pcId?: unknown; pcToken?: unknown } | undefined;

    if (typeof registered?.pcId !== "string" || typeof registered.pcToken !== "string") {

        console.error(`The relay's answer was not what an Eesha Code relay says. Is ${url} one?`);

        return 1;
    }

    const old = readRelayFile();
    const keys = await makeKeyPair(true);

    const relay: RelayFile = {
        url,
        on: true,
        pcId: registered.pcId,
        pcToken: registered.pcToken,
        privateKey: await exportPrivateKey(keys.privateKey),
        publicKey: toBase64Url(keys.publicKey),
        name,

        // Phones paired with the old registration hold the old PC key: they must pair again.
        phones: []
    };

    writeRelayFile(relay);

    console.log(`This PC is registered on ${url} as "${name}". The relay is on.`);

    if (old?.phones.length)
        console.log(`The ${old.phones.length} phone(s) paired before must pair again: run eesha relay pair.`);

    console.log(`Saved in ${relayFilePath()} - it holds this PC's private key, so keep it to yourself.`);

    await reload(server);

    console.log("Next: eesha relay pair");

    return 0;
}

async function pair(server: ServerCall): Promise<number> {

    if (!readRelayFile()?.on) {

        console.error("The relay is not set up, or it is off. Run eesha relay setup first, or eesha relay on.");

        return 1;
    }

    const asked = server("POST", "/control/relay/pair");

    if (!asked) {

        console.error("Eesha Code is not running. Run eesha start, then eesha relay pair.");

        return 1;
    }

    let offer: { link?: string; until?: number; off?: true };

    try {

        offer = await asked as typeof offer;

    } catch (error) {

        console.error(`Eesha Code did not answer: ${(error as Error).message} Run eesha status.`);

        return 1;
    }

    if (!offer.link || !offer.until) {

        console.error("The running server has the relay off. Run eesha relay on, then try again.");

        return 1;
    }

    const started = Date.now();

    console.log("");
    console.log(qrText(offer.link));
    console.log("");
    console.log("Scan this with your phone's camera and open the link. It works once, for 10 minutes.");
    console.log("No camera? Send yourself this link and open it on the phone:");
    console.log(`  ${offer.link}`);
    console.log("");
    console.log("Waiting for the phone... (Ctrl+C to stop)");

    const cancel = () => {

        void Promise.resolve(server("POST", "/control/relay/cancel")).finally(() => process.exit(130));
    };

    process.once("SIGINT", cancel);

    try {

        while (Date.now() < offer.until) {

            await new Promise(resolve => setTimeout(resolve, 2000));

            const now = await Promise.resolve(server("GET", "/control/relay")).catch(() => undefined) as RelayStatus | undefined;

            if (now?.lastPaired && now.lastPaired.at >= started) {

                console.log(`Paired with "${now.lastPaired.name}". You can use Eesha Code from that phone now.`);

                return 0;
            }

            if (now && !now.pairingUntil) {

                console.error("The QR code was used up or ended without a phone pairing. Run eesha relay pair again.");

                return 1;
            }
        }

        console.error("The QR code ran out. Run eesha relay pair again.");

        return 1;

    } finally {

        process.off("SIGINT", cancel);
    }
}

async function status(server: ServerCall): Promise<number> {

    const relay = readRelayFile();

    if (!relay) {

        console.log("The relay is not set up. Run eesha relay setup to use Eesha Code from your phone.");

        return 0;
    }

    const live = await Promise.resolve(server("GET", "/control/relay")).catch(() => undefined) as (RelayStatus & { off?: true }) | undefined;

    console.log(`Relay: ${relay.url} (${relay.on ? "on" : "off"})`);
    console.log(`This PC: "${relay.name}"`);

    if (!live)
        console.log("Connection: Eesha Code is not running.");
    else if (live.off)
        console.log("Connection: none - the running server has the relay off.");
    else
        console.log(`Connection: ${live.state}${live.problem ? ` - ${live.problem}` : ""}. Phone sessions open: ${live.sessions}.`);

    if (!relay.phones.length)
        console.log("Paired phones: none. Run eesha relay pair.");
    else {

        console.log("Paired phones:");

        for (const phone of relay.phones)
            console.log(`  ${phone.name}  (id ${phone.id}, paired ${new Date(phone.pairedAt).toLocaleString()})`);
    }

    return 0;
}

async function remove(which: string, server: ServerCall): Promise<number> {

    const relay = readRelayFile();
    const wanted = which.trim().toLowerCase();
    const matches = relay?.phones.filter(phone => phone.id.toLowerCase() === wanted || phone.name.toLowerCase() === wanted) ?? [];

    if (!wanted || !matches.length) {

        console.error("No paired phone has that name or id. See them with eesha relay status.");

        return 1;
    }

    if (matches.length > 1) {

        console.error("More than one phone has that name. Remove it by its id - see eesha relay status.");

        return 1;
    }

    const phone = matches[0];
    const live = await Promise.resolve(server("POST", `/control/relay/remove?id=${encodeURIComponent(phone.id)}`)).catch(() => undefined) as { removed?: boolean } | undefined;

    // No running server with the relay on: the file is changed here.
    if (!live?.removed) {

        const fresh = readRelayFile()!;

        writeRelayFile({ ...fresh, phones: fresh.phones.filter(one => one.id !== phone.id) });
    }

    console.log(`Removed "${phone.name}". It cannot reach this PC any more; to use it again, pair it again.`);

    return 0;
}

async function turn(on: boolean, server: ServerCall): Promise<number> {

    const relay = readRelayFile();

    if (!relay) {

        console.error("The relay is not set up. Run eesha relay setup first.");

        return 1;
    }

    writeRelayFile({ ...relay, on });

    await reload(server);

    console.log(on ? "The relay is on." : "The relay is off. Phones stay paired; eesha relay on uses it again.");

    return 0;
}

/** Tells a running server to read relay.json again. */
async function reload(server: ServerCall): Promise<void> {

    const done = server("POST", "/control/relay/reload");

    if (!done)
        return;

    try {

        await done;

    } catch (error) {

        console.error(`The running server did not take the change: ${(error as Error).message} Run eesha restart.`);
    }
}
