import { createHash } from "crypto";

import { ConnectorCache, type CacheMode, type Tagged } from "./cache";
import type { Connector } from "./connector";
import type { TokenSource } from "./signIn";

/*
 * One web call of a connector with its sign-in's token. A call refused
 * with 401 asks for a new token once and tries again.
 *
 * A read whose last answer came with a version tag (ETag or
 * Last-Modified) sends the tag, and "not changed" (304) gives that
 * answer again - see cache.ts.
 */

/** How long one web call may take. */
const CALL_MS = 30_000;

/** A refused or failed web call: the service's own words, with the status. */
export class ApiError extends Error {

    constructor(message: string, readonly status: number) {

        super(message);
    }
}

export interface ApiCall {

    method?: "GET" | "POST" | "PATCH" | "PUT";

    body?: unknown;

    /** `application/json` when not given. */
    contentType?: string;

    /** Read the answer as text, not JSON - a build log, a raw README. */
    text?: boolean;

    accept?: string;
}

export interface Api {

    <T = unknown>(url: string, call?: ApiCall): Promise<T>;

    /** The list kept under `kind` and `key`, or `load`'s answer - see `ConnectorCache.list`. */
    kept<T>(kind: string, key: string, load: () => Promise<T>): Promise<T>;
}

export interface ApiOptions {

    /** For tests: in place of fetch. */
    fetcher?: typeof fetch;

    /** Where lists and tagged answers are kept. Nothing: a store of its own, in memory. */
    cache?: ConnectorCache;

    /** How a list kept past its time is taken - see `CacheMode`. `wait` when not given. */
    mode?: CacheMode;

    /** Hears when `kept` gave a kept list, with when it was fetched. */
    onSaved?(at: number): void;
}

/** A connector, as far as its web calls need it. */
export type WebConnector = Pick<Connector, "id" | "title" | "signIn" | "web">;

/**
 * Who a token is for, as a short hash - see `SignInWay.owner`. The token
 * is never in it.
 */
export function accountOf(connector: WebConnector, token: string): string {

    const seed = `${connector.id}:${connector.signIn?.owner?.(token) ?? token}`;

    return createHash("sha256").update(seed).digest("hex").slice(0, 16);
}

function headers(connector: WebConnector, token: string, call: ApiCall): Record<string, string> {

    const list: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        "User-Agent": "eesha",
        Accept: call.accept ?? connector.web?.accept ?? "application/json",
        ...connector.web?.headers
    };

    if (call.body !== undefined)
        list["Content-Type"] = call.contentType ?? "application/json";

    return list;
}

/** What went wrong, from the answer's body when it says. */
async function problemOf(response: Response): Promise<string> {

    const text = await response.text().catch(() => "");

    try {

        const json = JSON.parse(text) as { message?: string; errors?: { message?: string }[] };
        const extra = json.errors?.map(one => one.message).filter(Boolean).join(" ");

        if (json.message)
            return extra ? `${json.message} ${extra}` : json.message;

    } catch {

        // Not JSON - the text itself, below.
    }

    return text.trim().slice(0, 300) || response.statusText;
}

/** A caller for one connector's web API, with its tokens. */
export function apiFor(connector: WebConnector, tokens: TokenSource, options: ApiOptions = {}): Api {

    const { id, web } = connector;
    const fetcher = options.fetcher ?? fetch;
    const cache = options.cache ?? new ConnectorCache();

    const request = async <T>(url: string, call: ApiCall = {}): Promise<T> => {

        const read = (call.method ?? "GET") === "GET";

        const send = async (fresh: boolean) => {

            const token = await tokens.get(id, fresh);
            const list = headers(connector, token, call);
            const tagKey = read ? `${id}:${accountOf(connector, token)}:${list.Accept}:${url}` : undefined;
            const kept: Tagged | undefined = tagKey ? cache.taggedFor(tagKey) : undefined;

            if (kept?.etag)
                list["If-None-Match"] = kept.etag;
            else if (kept?.modified)
                list["If-Modified-Since"] = kept.modified;

            const response = await fetcher(url, {
                method: call.method ?? "GET",
                headers: list,
                ...(call.body !== undefined ? { body: JSON.stringify(call.body) } : {}),
                signal: AbortSignal.timeout(CALL_MS),
                redirect: "follow"
            });

            return { response, tagKey, kept };
        };

        let sent = await send(false);
        let response = sent.response;

        // Some services answer a token they do not take with 203 and a sign-in page, not 401.
        if (response.status === 401 || response.status === 203) {

            tokens.forget(id);
            sent = await send(true);
            response = sent.response;
        }

        if (response.status === 401 || response.status === 203)
            throw new ApiError(web?.refused ?? `${connector.title} did not take the sign-in.`, 401);

        let body: string;

        if (response.status === 304 && sent.kept)
            body = sent.kept.body;

        else {

            if (!response.ok)
                throw new ApiError(`${response.status}: ${await problemOf(response)}`, response.status);

            body = await response.text();

            const etag = response.headers.get("etag") ?? undefined;
            const modified = response.headers.get("last-modified") ?? undefined;

            if (sent.tagKey && (etag || modified))
                cache.keepTagged(sent.tagKey, { ...(etag ? { etag } : {}), ...(modified ? { modified } : {}), body });
        }

        if (web?.oldToken?.(url, body)) {

            tokens.forget(id);
            response = (await send(true)).response;
            body = response.ok ? await response.text() : body;
        }

        if (call.text)
            return body as T;

        // 202 and 204 answers - a run cancelled, a workflow started - often have no body.
        return (body.trim() ? JSON.parse(body) : undefined) as T;
    };

    const kept = async <T>(kind: string, key: string, load: () => Promise<T>): Promise<T> =>
        cache.list(id, accountOf(connector, await tokens.get(id)), kind, key, load, options.mode ?? "wait", options.onSaved);

    return Object.assign(request, { kept }) as Api;
}
