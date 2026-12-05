import { AccountUsage, ModelSpend, Spend } from "../../../core/models/run";
import { type UsageLine } from "../../usageTable";
import { Modal } from "../../ui";
import { SessionUsage } from "./SessionUsage";

/**
 * What the Usage button opens - see {@link SessionUsage}. The context
 * window is not here - it has its own meter button, so each figure has
 * one place.
 */
export function UsageDialog({ show, onHide, ...card }: {
    show: boolean;
    onHide(): void;
    session: readonly Spend[];
    last?: readonly Spend[];
    sessionModels: readonly ModelSpend[];
    lastModels?: readonly ModelSpend[];
    phases?: readonly UsageLine[];
    accounts: readonly AccountUsage[];
    showCost: boolean;
}) {

    // The UI library's Modal: the backdrop, the close button or Escape
    // closes it.
    return (
        <Modal
            show={show}
            centered
            ariaLabel="What this session has used"
            onHide={onHide}>

            <Modal.Header closeButton onClose={onHide}>
                <Modal.Title>Usage</Modal.Title>
            </Modal.Header>

            <Modal.Body>
                <SessionUsage {...card} />
            </Modal.Body>
        </Modal>
    );
}
