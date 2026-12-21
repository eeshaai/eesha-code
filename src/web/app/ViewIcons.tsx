import type { ChatRow } from "../../server/protocol";
import { IconBar, type IconBarItem } from "../../view/ui";
import { inSpecExplorer } from "../chatGroups";
import { settingsAddress } from "../pageRoute";
import { isMac, modName } from "../shortcuts";
import { type View } from "../sideState";
import { useApp } from "./context";

/** The icon bar: it picks the one view the panel shows, and links to Connectors, Memory and Settings. */
export function ViewIcons() {

    const { repos, settings, views, chats, chatId, workspaces, progress, page, listOpen, maximized, view, pickPanelView } = useApp();
    const mod = modName(isMac());

    // The other sessions, each on the icon of the view that lists it. No Specs icon on this page: all on the Sessions one.
    const others = chats.filter(row => row.chatId !== chatId);
    const ofSpecs = views.includes("specs") ? others.filter(row => inSpecExplorer(row, workspaces)) : [];
    const plain = others.filter(row => !ofSpecs.includes(row));

    /** What an icon says of its sessions: how many wait for an answer, else a dot while one works. */
    const live = (rows: readonly ChatRow[]): Pick<IconBarItem, "count" | "countTone" | "dot"> => {

        const waiting = waits(rows);

        return waiting ? { count: waiting, countTone: "waiting" } : rows.some(row => row.working) ? { dot: "working" } : {};
    };

    const waits = (rows: readonly ChatRow[]): number => rows.filter(row => row.waiting !== undefined).length;
    const waitText = (rows: readonly ChatRow[]): string => waits(rows) ? ` - ${waits(rows)} waiting for you` : "";

    /** How many files the session's repositories have changed - the Git icon's count. */
    const changedCount = repos.reduce((count, repo) => count + repo.files.length, 0);

    /** The icon bar's views: those offered here, with what each has to say. */
    const iconItems: IconBarItem[] = settings ? [] : views.map((one): IconBarItem => {

        switch (one) {

            case "sessions":
                return {
                    key: one,
                    label: "Session explorer",
                    title: `Session explorer${waitText(plain)} (${mod}+B shows or hides the panel)`,
                    icon: "chat",
                    ...live(plain)
                };

            case "specs":
                return { key: one, label: "Spec explorer", title: `Spec explorer${waitText(ofSpecs)}`, icon: "checklist", ...live(ofSpecs) };

            case "files":
                return { key: one, label: "Files", title: `Files (${mod}+Shift+E)`, icon: "files" };

            case "git":
                return { key: one, label: "Git", title: `Git (${mod}+Shift+G)`, icon: "git", ...(changedCount ? { count: changedCount, countTone: "git" as const } : {}) };

            case "changes":
                return {
                    key: one,
                    label: "AI changes",
                    title: `AI changes: every file the agent changed in this session, turn by turn${progress.changed ? ` - ${progress.changed} file${progress.changed === 1 ? "" : "s"}` : ""}`,
                    icon: "ai-changes",
                    ...(progress.changed ? { count: progress.changed, countTone: "ai" as const } : {})
                };
        }
    });

    /** The pages at the foot of the icon bar. */
    const iconPages: IconBarItem[] = [
        { key: "connectors", label: "Connectors", icon: "link", href: settingsAddress("connectors"), current: page === "connectors" },
        { key: "memory", label: "Memory", icon: "brain", href: settingsAddress("memory"), current: page === "memory" },
        { key: "settings", label: "Settings", icon: "settings", href: settingsAddress(), current: settings && page !== "connectors" && page !== "memory" }
    ];

    return (
        <IconBar
            label="Views"
            items={iconItems}
            bottom={iconPages}
            {...(listOpen && !maximized && !settings ? { active: view } : {})}
            onPick={key => pickPanelView(key as View)} />
    );
}
