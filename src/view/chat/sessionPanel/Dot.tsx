/** A coloured dot with a word for it - not colour alone. */
export function Dot({ tone, label }: { tone: "good" | "bad" | "off"; label: string }) {

    return <span className={`session-panel__dot session-panel__dot--${tone}`} role="img" aria-label={label} title={label} />;
}
