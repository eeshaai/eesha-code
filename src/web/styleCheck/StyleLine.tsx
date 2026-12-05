import { Button, UiIcon } from "../../view/ui";
import { type StyleChat } from "../../server/protocol";
import { styleFolderLabel } from "../widgets/styleChat";

/** The line over the chat: which style it writes, with Open style.yml and Check now. */
export function StyleLine({ style, checking, onOpen, onCheck }: {
    style: StyleChat;
    checking: boolean;
    onOpen(): void;
    onCheck(): void;
}) {

    return (
        <div className="eesha-phase-line">
            <UiIcon name="edit" size="sm" />
            <span className="eesha-phase-line__text" title={style.folder}>
                Writing style <strong>{style.id}</strong> in {styleFolderLabel(style.folder)}
            </span>
            <Button type="button" size="sm" variant="secondary" fill="outline" onClick={onOpen}>Open style.yml</Button>
            <Button type="button" size="sm" variant="secondary" fill="outline" disabled={checking} onClick={onCheck}>Check now</Button>
        </div>
    );
}
