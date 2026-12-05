import { Button, type IconName, UiIcon } from "../../view/ui";

/** One small icon button of the branch popup's row of git steps. Its words are its name and its tooltip. */
export function StepButton({ icon, label, count, disabled, onClick }: { icon: IconName; label: string; count?: number; disabled?: boolean; onClick(): void }) {

    return (
        <Button type="button" size="sm" variant="secondary" fill="outline" className="eesha-foot-step" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
            <UiIcon name={icon} size="sm" />
            {count ? <span className="eesha-foot-step__count">{count}</span> : null}
        </Button>
    );
}
