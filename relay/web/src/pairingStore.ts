/*
 * What this phone keeps about its paired PC, in the browser's IndexedDB.
 *
 * The phone's private key is kept as a CryptoKey object made with
 * extractable = false: the browser keeps it and uses it, but no script
 * (this app's included) can read its bytes out. Clearing the site's data
 * in the browser removes it; the phone must then pair again.
 */

export interface Pairing {

    pcId: string;

    /** The PC's long-lived public key, base64url. */
    pcKey: string;

    pcName: string;

    phoneId: string;

    /** The relay token for this phone. */
    phoneToken: string;

    phoneName: string;

    privateKey: CryptoKey;

    publicKey: string;

    pairedAt: number;
}

const DATABASE = "eesha-relay";
const STORE = "pairing";
const KEY = "current";

function open(): Promise<IDBDatabase> {

    return new Promise((resolve, reject) => {

        const request = indexedDB.open(DATABASE, 1);

        request.onupgradeneeded = () => request.result.createObjectStore(STORE);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error ?? new Error("The browser's storage did not open."));
    });
}

async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {

    const database = await open();

    try {

        return await new Promise<T>((resolve, reject) => {

            const request = work(database.transaction(STORE, mode).objectStore(STORE));

            request.onsuccess = () => resolve(request.result);
            request.onerror = () => reject(request.error ?? new Error("The browser's storage failed."));
        });

    } finally {

        database.close();
    }
}

export async function loadPairing(): Promise<Pairing | undefined> {

    return await run("readonly", store => store.get(KEY)) as Pairing | undefined;
}

export async function savePairing(pairing: Pairing): Promise<void> {

    await run("readwrite", store => store.put(pairing, KEY));
}

export async function forgetPairing(): Promise<void> {

    await run("readwrite", store => store.delete(KEY));
}
