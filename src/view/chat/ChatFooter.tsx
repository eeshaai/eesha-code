import React from "react";

import type { AccountUsage, ContextUsage, ModelSpend, Spend } from "../../core/models/run";
import type { BackgroundItem, MadeFile, MadeItem, MadeKind } from "../../shared/chatMessages";
import { startAgoText } from "../start/startText";
import type { LogEntry } from "../templates/logEntry";
import { contextPanel, type ContextCompact } from "../ChatView";
import { dueText } from "./BackgroundStrip";
import { contextPercent, hasSpent, latestMcp, mcpWord, spentText, turnSpends, usageTable } from "./SessionPanel";
import { Button, FooterItem, FooterMeter, FooterSep, UiIcon, UsageRow, UsageTable } from "../ui";

/*
 * The chat's own items in the page's footer, on its right: the new
 * things this session made (files in its artifacts folder, and what its
 * connector writes made: pull requests, issues, build runs...), what this session is running in the background, how full its context is, what it
 * has used, and its MCP servers when one of them failed. The page draws
 * them into the footer (see ChatPane's `side.footer`); the rest of the
 * footer is the page's.
 *
 * An item shows only when it has something to say: no jobs, no "0 jobs";
 * all MCP servers fine, no MCP item. Each item opens a popup above it
 * with the fix inside - Compact and Handover in the context popup, Sign
 * in in the MCP popup - except the jobs and the wakeup, which open the
 * drawer's Jobs tab: a list you watch for a while needs more room than a
 * popup has. One popup is open at a time on the whole footer: the page
 * says which (`open`), and is told when that changes (`onOpen`).
 */

/** From here the context item is amber: it is getting full. */
export const CONTEXT_WARN = 70;

/** From here it is red, and the item itself offers Handover. */
export const CONTEXT_DANGER = 90;

/** How the context item looks at this share full. */
export function contextTone(percent: number): "normal" | "warning" | "danger" {

    return percent >= CONTEXT_DANGER ? "danger" : percent >= CONTEXT_WARN ? "warning" : "normal";
}

/** "14:20", "tomorrow at 09:00" - when a wakeup is due, short. */
export function wakeText(at: number, now: number): string {

    return dueText(at, now).replace(/^at /, "");
}

/** How the made list names each kind. */
export const MADE_WORD: Record<MadeKind, string> = {
    pull: "Pull request",
    issue: "Issue",
    release: "Release",
    workItem: "Work item",
    build: "Build",
    workflowRun: "Workflow run"
};

export interface ChatFooterProps {

    entries: readonly LogEntry[];

    /** What this session's connector writes made, oldest first. */
    made?: readonly MadeItem[];

    /** The files in this session's artifacts folder, in the same list. */
    files?: readonly MadeFile[];

    /** Opens one of them: a design in the Design tab, any other as a thread link opens. */
    onOpenFile?(path: string): void;

    /** This chat's wakeups waiting and jobs running. */
    background: readonly BackgroundItem[];

    context?: ContextUsage;

    /** The whole session's charge - see `usageFrom`. */
    session: readonly Spend[];
    sessionModels: readonly ModelSpend[];
    accounts: readonly AccountUsage[];

    /** The `sessionCost` flag: money shows only when it is on. */
    showCost: boolean;

    /** Compact, for a session that can. */
    compact?: ContextCompact;

    /** Opens the Handover window. Absent: no Handover button (nothing sent yet, or an evaluation's variant). */
    onHandover?(): void;

    onOpenContextFile?(path: string): void;

    onSignInMcp(server: string): void;

    /** The footer's open popup, by key. */
    open?: string;

    onOpen(key: string | undefined): void;

    /** The drawer shows the Jobs tab now. */
    jobsShown: boolean;

    /** Opens (or closes) the drawer's Jobs tab. */
    onJobs(): void;
}

export default function ChatFooter(props: ChatFooterProps) {

    const { entries, made = [], files = [], onOpenFile, background, context, session, sessionModels, accounts, showCost, compact, onHandover, onOpenContextFile, onSignInMcp, open, onOpen, jobsShown, onJobs } = props;

    const now = Date.now();
    const jobs = background.filter(item => item.kind === "job");
    const wakeups = background.filter(item => item.kind === "wakeup").sort((a, b) => a.at - b.at);

    const percent = context ? contextPercent(context) : undefined;
    const tone = percent === undefined ? "normal" : contextTone(percent);

    const turns = turnSpends(entries);

    // Nothing reported yet (a runtime that sends no usage): no usage item, rather than a "—".
    const spent = hasSpent(session, sessionModels, showCost);
    const usage = usageTable(turns, session, sessionModels, showCost);
    const shownAccounts = accounts.filter(account => account.rows.some(row => showCost || !row.money));

    const servers = latestMcp(entries) ?? [];
    const connected = servers.filter(server => server.status === "connected").length;
    const failed = servers.some(server => server.status === "failed");

    /** The popup props of the item with this key: open when the page says so. */
    const popupOf = (key: string) => ({ open: open === key, onOpenChange: (on: boolean) => onOpen(on ? key : undefined) });

    const hasBackground = jobs.length > 0 || wakeups.length > 0;
    const health = percent !== undefined || (turns.length > 0 && spent) || failed;

    // Newest first: the one just made is the one looked for.
    const madeShown = [...made, ...files].sort((a, b) => b.at - a.at);

    return (
        <>
            {madeShown.length
                ? (
                    <FooterItem
                        label={`${madeShown.length} ${madeShown.length === 1 ? "thing" : "things"} this session made`}
                        title="Files, pull requests, issues, builds and more that this session made"
                        {...popupOf("made")}
                        popup={{
                            title: "Made in this session",
                            fact: String(madeShown.length),
                            body: (
                                <ul className="eesha-foot-list">
                                    {madeShown.map(item => "path" in item ? (
                                        <li key={item.path}>
                                            <span className="eesha-foot-list__note">File</span>
                                            <button
                                                type="button"
                                                className="eesha-foot-list__name eesha-foot-list__open"
                                                title={item.path}
                                                onClick={() => { onOpen(undefined); onOpenFile?.(item.path); }}>
                                                {item.name}
                                            </button>
                                            <span className="eesha-foot-list__note">{startAgoText(item.at, now)}</span>
                                        </li>
                                    ) : (
                                        <li key={item.link}>
                                            <span className="eesha-foot-list__note">{MADE_WORD[item.kind]}</span>
                                            <a className="eesha-foot-list__name" href={item.link} target="_blank" rel="noreferrer" title={item.link}>{item.title}</a>
                                            <span className="eesha-foot-list__note">
                                                {startAgoText(item.at, now)}{item.changed ? `, changed ${startAgoText(item.changed, now)}` : ""}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )
                        }}>
                        <UiIcon name="link" size="sm" />
                    </FooterItem>
                )
                : null}

            {madeShown.length && (jobs.length || wakeups.length || health) ? <FooterSep /> : null}

            {jobs.length
                ? (
                    <FooterItem
                        label={`${jobs.length} background ${jobs.length === 1 ? "job" : "jobs"} running`}
                        title="Background jobs of this session (Ctrl+J)"
                        pressed={jobsShown}
                        onClick={onJobs}>
                        <UiIcon name="terminal" size="sm" />
                        <span>{jobs.length} {jobs.length === 1 ? "job" : "jobs"}</span>
                    </FooterItem>
                )
                : null}

            {wakeups.length
                ? (
                    <FooterItem
                        label={`Wakes ${dueText(wakeups[0].at, now)}`}
                        title={`${wakeups[0].text} - wakes ${dueText(wakeups[0].at, now)}${wakeups.length > 1 ? `, and ${wakeups.length - 1} more` : ""}`}
                        pressed={jobsShown}
                        onClick={onJobs}>
                        <UiIcon name="hourglass" size="sm" />
                        <span>{wakeText(wakeups[0].at, now)}</span>
                    </FooterItem>
                )
                : null}

            {hasBackground && health ? <FooterSep /> : null}

            {context && percent !== undefined
                ? (
                    <FooterItem
                        label="Context window"
                        title={compact?.compacting
                            ? "Compacting the conversation"
                            : compact?.stale
                                ? `The context window was ${percent}% full before the compact - a new reading comes with your next message`
                                : `The context window is ${percent}% full`}
                        tone={tone}
                        {...popupOf("context")}
                        popup={{
                            title: "Context window",
                            fact: `${percent}%`,
                            body: (
                                <>
                                    {contextPanel(context, compact, onOpenContextFile && (path => { onOpen(undefined); onOpenContextFile(path); }))}
                                    {tone !== "normal" && onHandover
                                        ? <p className="eesha-foot-note">Handover starts a new session with a short summary of this one, so the work goes on with room to spare.</p>
                                        : null}
                                </>
                            ),
                            ...(onHandover
                                ? {
                                    actions: (
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant={tone === "danger" ? "primary" : "secondary"}
                                            {...(tone === "danger" ? {} : { fill: "outline" as const })}
                                            onClick={() => { onOpen(undefined); onHandover(); }}>
                                            Handover
                                        </Button>
                                    )
                                }
                                : {})
                        }}>
                        <span>Context</span>
                        {compact?.compacting
                            ? <span>Compacting...</span>
                            : (
                                <>
                                    <FooterMeter value={percent} tone={tone} />
                                    <span>{percent}%{compact?.stale ? " (before compact)" : ""}</span>
                                </>
                            )}
                        {tone === "danger" && onHandover ? <span className="eesha-foot-chip">Hand over</span> : null}
                    </FooterItem>
                )
                : null}

            {turns.length && spent
                ? (
                    <FooterItem
                        label="What this session used"
                        title="What this session used, turn by turn"
                        {...popupOf("usage")}
                        popup={{
                            title: "Usage",
                            fact: "this session",
                            body: (
                                <div className="eesha-foot-usage">
                                    <UsageTable head={[usage.head]} rows={usage.rows} />
                                    {shownAccounts.map(account => (
                                        <div key={account.runtime ?? ""} className="eesha-foot-usage__account">
                                            {account.rows
                                                .filter(row => showCost || !row.money)
                                                .map(row => <UsageRow key={row.key} label={row.key} value={row.value} />)}
                                        </div>
                                    ))}
                                </div>
                            )
                        }}>
                        {spentText(session, sessionModels, showCost)}
                    </FooterItem>
                )
                : null}

            {failed
                ? (
                    <FooterItem
                        label="MCP servers: one or more failed"
                        title={`${connected} of ${servers.length} MCP servers connected`}
                        tone="waiting"
                        {...popupOf("mcp")}
                        popup={{
                            title: "MCP servers",
                            fact: `${connected} of ${servers.length} connected`,
                            body: (
                                <ul className="eesha-foot-list">
                                    {servers.map(server => (
                                        <li key={server.name} title={server.reason}>
                                            <span className={`eesha-foot-list__dot eesha-foot-list__dot--${server.status === "connected" ? "good" : server.status === "failed" ? "bad" : "off"}`} aria-hidden="true" />
                                            <span className="eesha-foot-list__name">{server.name}</span>
                                            <span className={`eesha-foot-list__note${server.status === "failed" ? " is-bad" : ""}`}>{mcpWord(server)}</span>
                                            {server.status === "failed" && server.needsSignIn
                                                ? <Button type="button" size="sm" variant="secondary" fill="outline" onClick={() => onSignInMcp(server.name)}>Sign in</Button>
                                                : null}
                                        </li>
                                    ))}
                                </ul>
                            )
                        }}>
                        <span>MCP {connected}/{servers.length}</span>
                        <span className="eesha-foot-dot eesha-foot-dot--bad" aria-hidden="true" />
                    </FooterItem>
                )
                : null}
        </>
    );
}
