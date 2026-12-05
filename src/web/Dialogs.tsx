/*
 * What a browser page has to draw for the chat itself:
 * the question pop-up, every changed file at once (Review all), the
 * keyboard shortcut list and short notices. The UI library draws them;
 * this file turns the server's words into what the library takes. A
 * single diff or file opens as a tab instead (EditorArea.tsx).
 */

export { PromptDialog } from "./dialogs/PromptDialog";
export { ReviewDialog } from "./dialogs/ReviewDialog";
export { ShortcutsDialog } from "./dialogs/ShortcutsDialog";
export { type Toast, Toasts } from "./dialogs/Toasts";
