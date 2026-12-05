/*
 * Helpers that more than one part of ExplorerPage.tsx uses.
 */

export const copy = (text: string) => void navigator.clipboard?.writeText(text);
