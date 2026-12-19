/*
 * What tools use to read their input and to write their answer.
 */

/** A tool call that cannot run as asked: said back to the AI as it is. */
export class ToolError extends Error { }

/** An input schema with these properties, `required` ones named. */
export function schema(properties: Record<string, Record<string, unknown>>, required: string[] = []): Record<string, unknown> {

    return { type: "object", properties, ...(required.length ? { required } : {}), additionalProperties: false };
}

export function text(args: Record<string, unknown>, key: string): string | undefined;
export function text(args: Record<string, unknown>, key: string, required: true): string;
export function text(args: Record<string, unknown>, key: string, required = false): string | undefined {

    const value = args[key];

    if (value === undefined || value === null || value === "") {

        if (required)
            throw new ToolError(`Give ${key}.`);

        return undefined;
    }

    if (typeof value !== "string")
        throw new ToolError(`${key} must be text.`);

    return value;
}

export function whole(args: Record<string, unknown>, key: string): number | undefined;
export function whole(args: Record<string, unknown>, key: string, required: true): number;
export function whole(args: Record<string, unknown>, key: string, required = false): number | undefined {

    const value = typeof args[key] === "string" && /^\d+$/.test(args[key] as string) ? Number(args[key]) : args[key];

    if (value === undefined || value === null) {

        if (required)
            throw new ToolError(`Give ${key}.`);

        return undefined;
    }

    if (typeof value !== "number" || !Number.isInteger(value) || value < 0)
        throw new ToolError(`${key} must be a whole number.`);

    return value;
}

/** A part of a tool's input or answer as a title shows it: text with something in it, or a number. */
export function said(value: unknown): string | undefined {

    return typeof value === "number" ? String(value) : typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** A count asked for, kept between 1 and `most`. */
export function count(args: Record<string, unknown>, key: string, fallback: number, most: number): number {

    return Math.min(Math.max(whole(args, key) ?? fallback, 1), most);
}

/** HTML from ADO (descriptions, comments) as plain lines. */
export function plainText(html: string | undefined): string | undefined {

    if (!html)
        return undefined;

    const text = html
        .replace(/<\s*br\s*\/?>/gi, "\n")
        .replace(/<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
        .replace(/<li[^>]*>/gi, "- ")
        .replace(/<[^>]+>/g, "")
        .replace(/&nbsp;/g, " ")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, "\"")
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, "&")
        .replace(/\n{3,}/g, "\n\n")
        .trim();

    return text || undefined;
}

/** Plain text as HTML for ADO: escaped, line breaks kept. */
export function htmlOf(text: string): string {

    return text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/\r?\n/g, "<br>");
}

/** Long text cut to `most` characters, saying so. */
export function capped(text: string, most: number): string {

    return text.length > most ? `${text.slice(0, most)}\n... (cut at ${most} characters)` : text;
}
