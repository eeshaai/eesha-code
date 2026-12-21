import React from "react";

import PageFooter, { type FooterSpec } from "../PageFooter";
import type { GitStep } from "../gitView";
import { useApp } from "./context";
import { REPO_URL } from "./helpers";

/*
 * The footer at the foot of the page (PageFooter.tsx), and what its
 * spec, Git and branch items do.
 */

export function PageFooterBar() {

    const {
        lineSpec, sddWorkspace, link, linkPhase, setBesideHidden, setPanelState, branchRepo, setVisited, setGitAsk, chat, settings, aliases,
        folderLabel, chatOn, chats, chatId, openChat, specsAt, lineTab, openSpecTab, setEditing, setFooterBody, logsShown, toggleLogs, panelState, toggleShell,
        hasFolder, running, recent, workspaces, hereKeys, addToast, version, install, building, setUpdateOpen, buildAndRestart, footerPop, setFooterPop, stageAt
    } = useApp();

    /** The spec this session works on, for the footer: its phase chat's, or the one it is tied to. */
    const footerSpec: FooterSpec | undefined = lineSpec && sddWorkspace
        ? { workspace: sddWorkspace, spec: lineSpec.spec, ...(lineSpec.folder ? { folder: lineSpec.folder } : {}), ...(link ? { phase: link.phase, ...(linkPhase ? { phaseLabel: linkPhase } : {}) } : {}) }
        : undefined;

    /** The Git view, shown - not hidden when it shows already, as its icon does. */
    const showGit = () => {

        setBesideHidden(false);
        setPanelState(now => ({ ...now, open: true, view: "git" }));
    };

    /** A git step from the footer's branch popup: the Git view runs it - drawn now if it never was, still hidden. */
    const footerStep = (step: GitStep): void => {

        if (!branchRepo)
            return;

        setVisited(current => current.has("git") ? current : new Set([...current, "git"]));
        setGitAsk({ id: Date.now(), root: branchRepo.root, step });
    };

    return (
        <PageFooter
            {...(chat && !settings ? { chat } : {})}
            aliases={aliases}
            folderLabel={folderLabel}
            {...(chatOn && branchRepo ? { repo: branchRepo } : {})}
            chats={chats}
            {...(chatId ? { chatId } : {})}
            onOpenChat={openChat}
            {...(footerSpec ? { spec: footerSpec } : {})}
            {...(specsAt && lineTab ? { onOpenSpec: () => openSpecTab(specsAt, lineTab, link?.phase) } : {})}
            {...(chatOn ? { onEditFolders: () => setEditing(true), chatSlot: setFooterBody, logs: { shown: logsShown, onClick: toggleLogs }, shell: { shown: panelState.drawer === "shell", onClick: toggleShell } } : stageAt ? { logs: { shown: panelState.drawer === "logs", ofSpec: true, onClick: toggleLogs } } : {})}
            {...(chatOn && hasFolder ? { onOpenGit: showGit, git: { off: running, onStep: footerStep } } : {})}
            recent={recent}
            workspaces={workspaces}
            hereKeys={hereKeys}
            onNote={addToast}
            version={version}
            install={install}
            building={building}
            onUpdate={() => setUpdateOpen(true)}
            onBuild={() => void buildAndRestart()}
            repoUrl={REPO_URL}
            {...(footerPop ? { open: footerPop } : {})}
            onOpen={setFooterPop} />
    );
}
