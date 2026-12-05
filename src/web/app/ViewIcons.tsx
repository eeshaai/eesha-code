import { IconBar, type IconBarItem } from "../../view/ui";
import { settingsAddress } from "../pageRoute";
import { isMac, modName } from "../shortcuts";
import { type View } from "../sideState";
import { useApp } from "./context";

/** The icon bar: it picks the one view the panel shows, and links to Connectors, Memory and Settings. */
export function ViewIcons() {

    const { repos, settings, views, chats, chatId, progress, page, listOpen, maximized, view, pickPanelView } = useApp();
    const mod = modName(isMac());

    /** How many other sessions wait for an answer - the Sessions icon's count - and whether one works - its dot. */
    const othersWaiting = chats.filter(row => row.chatId !== chatId && row.waiting !== undefined).length;
    const othersWorking = chats.some(row => row.chatId !== chatId && row.working);

    /** How many files the session's repositories have changed - the Git icon's count. */
    const changedCount = repos.reduce((count, repo) => count + repo.files.length, 0);

    /** The icon bar's views: those offered here, with what each has to say. */
    const iconItems: IconBarItem[] = settings ? [] : views.map((one): IconBarItem => {

        switch (one) {

            case "sessions":
                return {
                    key: one,
                    label: "Sessions",
                    title: `Sessions${othersWaiting ? ` - ${othersWaiting} waiting for you` : ""} (${mod}+B shows or hides the panel)`,
                    icon: "chat",
                    ...(othersWaiting ? { count: othersWaiting, countTone: "waiting" as const } : othersWorking ? { dot: "working" as const } : {})
                };

            case "specs":
                return { key: one, label: "Specs", title: "Specs of this workspace", icon: "checklist" };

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
