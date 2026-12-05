import { useEffect, useState } from "react";
import { ClickAwayListener, UiIcon, usePromptInputContext } from "../../ui";

/**
 * The starting-sentence menu. Each one just fills the box: nothing is sent
 * until Send itself is pressed, so picking one still leaves it to be read
 * and edited. Closed by a click outside it (the UI library's
 * ClickAwayListener) or Escape, the usual way a menu that floats over the
 * rest of the box behaves.
 */
export function PresetMenu({ presets }: { presets: readonly { id: string; label: string; text: string }[] }) {

    const { actions } = usePromptInputContext();

    const [open, setOpen] = useState(false);

    useEffect(() => {

        if (!open)
            return;

        const onEscape = (event: KeyboardEvent) => {

            if (event.key === "Escape")
                setOpen(false);
        };

        document.addEventListener("keydown", onEscape);

        return () => document.removeEventListener("keydown", onEscape);

    }, [open]);

    return (
        <ClickAwayListener onClickAway={() => setOpen(false)}>
            <div className="chat-compose__presets">

                {/* The library's own toolbar button, so it is outlined and
                sized like the attach button beside it. */}
                <button
                    type="button"
                    className="ee-prompt-input__toolbar-btn chat-compose__caret"
                    aria-label="Starting sentences for this message"
                    title="Starting sentences"
                    aria-haspopup="menu"
                    aria-expanded={open}
                    onClick={() => setOpen(current => !current)}>
                    <UiIcon name="expand" size="sm" />
                </button>

                {open && (
                    <div className="chat-compose__menu" role="menu">
                        {presets.map(preset => (
                            <button
                                key={preset.id}
                                type="button"
                                role="menuitem"
                                className="chat-compose__menu-item"
                                onClick={() => {

                                    actions.setText(preset.text);
                                    setOpen(false);
                                }}>
                                {preset.label}
                            </button>
                        ))}
                    </div>
                )}
            </div>
        </ClickAwayListener>
    );
}
