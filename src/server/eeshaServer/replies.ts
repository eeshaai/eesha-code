import * as http from "http";

/*
 * Sending replies to the browser and reading the JSON it sends.
 */

/** The largest request body - a message with a 10 MB upload, in base64, fits. */
export const MAX_BODY_BYTES = 32 * 1024 * 1024;

/** Sends the page on to `address`. Not kept by the browser: the address may change with a rename. */
export function sendRedirect(response: http.ServerResponse, address: string): void {

    response.writeHead(302, { Location: address, "Cache-Control": "no-store" });
    response.end();
}

export function sendText(response: http.ServerResponse, status: number, text: string): void {

    response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    response.end(text + "\n");
}

export function sendJson(response: http.ServerResponse, status: number, value: unknown): void {

    response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    response.end(JSON.stringify(value));
}

/** The request's JSON object, refused past `MAX_BODY_BYTES`. */
export function readJsonBody(request: http.IncomingMessage): Promise<Record<string, unknown>> {

    return new Promise((resolve, reject) => {

        const parts: Buffer[] = [];

        let size = 0;

        request.on("data", (part: Buffer) => {

            size += part.length;

            if (size > MAX_BODY_BYTES) {

                reject(new Error("Too large."));
                request.destroy();

                return;
            }

            parts.push(part);
        });

        request.on("end", () => {

            try {

                const value = JSON.parse(Buffer.concat(parts).toString("utf8"));

                if (!value || typeof value !== "object" || Array.isArray(value))
                    throw new Error("Send a JSON object.");

                resolve(value as Record<string, unknown>);

            } catch (error) {

                reject(new Error(error instanceof SyntaxError ? "Not JSON." : (error as Error).message));
            }
        });

        request.on("error", reject);
    });
}

/** A list of non-empty words from a request's body, or nothing when it is not one. */
export function stringList(value: unknown): string[] | undefined {

    return Array.isArray(value) && value.every(one => typeof one === "string" && one.trim() !== "")
        ? value as string[]
        : undefined;
}
