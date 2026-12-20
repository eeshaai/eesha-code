import type {
    CreateSessionOptions, SessionEventOptions, SessionFilesystemOptions, SessionGitOptions, SessionHooks,
    SessionInferenceOptions, SessionInteractionOptions, SessionMcpOptions, SessionPermissionOptions, SessionPolicyOptions,
    SessionStateOptions, SessionToolOptions
} from "@microsoft/copilot-sdk";

/*
 * The session options in the shape the SDK takes.
 *
 * SDK 2 put the options in groups: `reasoningEffort` is now
 * `inference.reasoningEffort`. Settings files and SDD styles name them
 * the old way, with no groups, and that must keep working. So this build
 * keeps its own options without groups, and they are put in groups here,
 * just before they are sent.
 */

/** The options this build reads or sets itself. A settings file can add any other name in {@link GROUPED}. */
export interface FlatSessionOptions extends Pick<CreateSessionOptions, "clientName" | "model" | "enableConfigDiscovery" | "systemMessage"> {

    contextTier?: SessionInferenceOptions["contextTier"];

    tools?: SessionToolOptions["definitions"];
    excludedTools?: SessionToolOptions["excludedTools"];
    toolSearch?: SessionToolOptions["search"];

    onPermissionRequest?: SessionPermissionOptions["onRequest"];
    onElicitationRequest?: SessionInteractionOptions["onElicitationRequest"];
    onExitPlanModeRequest?: SessionInteractionOptions["onExitPlanModeRequest"];
    onAutoModeSwitchRequest?: SessionInteractionOptions["onAutoModeSwitchRequest"];

    streaming?: SessionEventOptions["streaming"];
    includeSubAgentStreamingEvents?: SessionEventOptions["includeSubAgentStreamingEvents"];
    onEvent?: SessionEventOptions["onEvent"];

    additionalDirectories?: SessionFilesystemOptions["additionalDirectories"];
    enableHostGitOperations?: SessionGitOptions["enableHostGitOperations"];
    memory?: SessionStateOptions["memory"];
    enableSessionStore?: SessionStateOptions["enableCrossSessionStore"];
    managedSettings?: SessionPolicyOptions["managedSettings"];
    mcpServers?: SessionMcpOptions["servers"];
    hooks?: SessionHooks;
}

/**
 * Each old name, and the group and name SDK 2 has for it. From the SDK's
 * own guide: https://github.com/microsoft/copilot-sdk/blob/main/docs/v2-breaking-changes.md
 * A name that is not here did not move and is sent as it is.
 */
const GROUPED: Readonly<Record<string, readonly [group: string, name: string]>> = {

    reasoningEffort: ["inference", "reasoningEffort"],
    reasoningSummary: ["inference", "reasoningSummary"],
    contextTier: ["inference", "contextTier"],
    allowMultipleToolCalls: ["inference", "allowMultipleToolCalls"],
    modelCapabilities: ["inference", "capabilities"],
    enableCitations: ["inference", "enableCitations"],
    providers: ["inference", "providers"],
    models: ["inference", "models"],

    tools: ["tools", "definitions"],
    availableTools: ["tools", "availableTools"],
    excludedTools: ["tools", "excludedTools"],
    toolSearch: ["tools", "search"],
    largeOutput: ["tools", "largeOutput"],
    imageGeneration: ["tools", "imageGeneration"],
    manageScheduleEnabled: ["tools", "manageScheduleEnabled"],

    onPermissionRequest: ["permissions", "onRequest"],
    sandboxConfig: ["permissions", "sandbox"],
    permissionMode: ["permissions", "mode"],

    commands: ["interaction", "commands"],
    askUserVariant: ["interaction", "askUserVariant"],
    autoModeRecovery: ["interaction", "autoModeRecovery"],
    onUserInputRequest: ["interaction", "onUserInputRequest"],
    onElicitationRequest: ["interaction", "onElicitationRequest"],
    onShellAuthenticationRequest: ["interaction", "onShellAuthenticationRequest"],
    onExitPlanModeRequest: ["interaction", "onExitPlanModeRequest"],
    onAutoModeSwitchRequest: ["interaction", "onAutoModeSwitchRequest"],

    streaming: ["events", "streaming"],
    includeSubAgentStreamingEvents: ["events", "includeSubAgentStreamingEvents"],
    onEvent: ["events", "onEvent"],

    customAgents: ["agents", "definitions"],
    defaultAgent: ["agents", "default"],
    agent: ["agents", "selected"],
    includedBuiltinAgents: ["agents", "includedBuiltinAgents"],
    excludedBuiltinAgents: ["agents", "excludedBuiltinAgents"],
    customAgentsLocalOnly: ["agents", "localDiscoveryOnly"],
    agentDirectories: ["agents", "directories"],

    skillDirectories: ["skills", "directories"],
    skillProvider: ["skills", "provider"],
    enableSkills: ["skills", "enabled"],
    includedBuiltinSkills: ["skills", "includedBuiltinSkills"],
    disabledSkills: ["skills", "disabledSkills"],

    mcpServers: ["mcp", "servers"],
    disabledMcpServers: ["mcp", "disabledServers"],
    onMcpAuthRequest: ["mcp", "onAuthRequest"],
    enableMcpApps: ["mcp", "enableApps"],
    mcpOAuthTokenStorage: ["mcp", "oauthTokenStorage"],
    authClientIdMetadataUrl: ["mcp", "authClientIdMetadataUrl"],

    gitHubToken: ["github", "token"],
    gitHubTokenProvider: ["github", "tokenProvider"],
    capi: ["github", "capi"],
    githubMcpToolConfig: ["github", "mcp"],
    enableSessionTelemetry: ["github", "telemetryEnabled"],
    enableManagedSettings: ["github", "fetchManagedSettings"],
    interactiveUser: ["github", "interactiveUser"],

    additionalDirectories: ["filesystem", "additionalDirectories"],
    enableFileChangeTracking: ["filesystem", "trackFileChanges"],
    trustWorkingDirectory: ["filesystem", "trustWorkingDirectory"],

    sessionLimits: ["execution", "limits"],
    autopilot: ["execution", "autopilot"],

    instructionDirectories: ["instructions", "directories"],
    organizationCustomInstructions: ["instructions", "organizationText"],
    enableOnDemandInstructionDiscovery: ["instructions", "onDemandDiscovery"],
    skipCustomInstructions: ["instructions", "skipCustomInstructions"],
    refreshCustomInstructions: ["instructions", "refreshCustomInstructions"],

    hooks: ["hooks", "handlers"],
    hookDirectories: ["hooks", "directories"],
    enableFileHooks: ["hooks", "enableRepositoryHooks"],

    coauthorEnabled: ["git", "coauthorEnabled"],
    enableHostGitOperations: ["git", "enableHostGitOperations"],

    infiniteSessions: ["state", "infiniteSessions"],
    memory: ["state", "memory"],
    enableSessionStore: ["state", "enableCrossSessionStore"],
    skipEmbeddingRetrieval: ["state", "skipEmbeddingRetrieval"],
    embeddingCacheStorage: ["state", "embeddingCacheStorage"],
    createSessionFsProvider: ["state", "createSessionFsProvider"],

    pluginDirectories: ["plugins", "directories"],

    canvases: ["canvases", "definitions"],
    canvasProvider: ["canvases", "provider"],
    requestCanvasRenderer: ["canvases", "requestRenderer"],

    requestExtensions: ["extensions", "enabled"],
    extensionSdkPath: ["extensions", "sdkPath"],
    extensionInfo: ["extensions", "identity"],

    enableExperimentalMode: ["experiments", "enableExperimentalMode"],
    featureFlags: ["experiments", "flags"],

    allowedModels: ["policy", "allowedModels"],
    managedSettings: ["policy", "managedSettings"],
    excludedManagedSettings: ["policy", "excludedManagedSettings"],
    enforceManagedModelDefaults: ["policy", "enforceManagedModelDefaults"]
};

/**
 * SDK 2's group names that are not also an old option name. A task may
 * not send a whole group: `filesystem: { additionalDirectories }` would
 * get past the checks `sessionConfig` makes on the old names.
 */
export const GROUP_NAMES: readonly string[] =
    [...new Set(Object.values(GROUPED).map(([group]) => group))].filter(group => !(group in GROUPED));

/** The options in SDK 2's groups - what `createSession` and `resumeSession` are given. */
export function sdkOptions(flat: FlatSessionOptions): CreateSessionOptions {

    const options: Record<string, unknown> = {};
    const groups: Record<string, Record<string, unknown>> = {};

    for (const [key, value] of Object.entries(flat)) {

        const place = Object.hasOwn(GROUPED, key) ? GROUPED[key] : undefined;

        if (place)
            (groups[place[0]] ??= {})[place[1]] = value;
        else
            options[key] = value;
    }

    return { ...options, ...groups } as CreateSessionOptions;
}
