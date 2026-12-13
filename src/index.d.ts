export * from './settings/settings';

export type ValidateStatusType = 'valid' | 'invalid' | 'ignored';

export type IssueSeverityType = 'error' | 'warning';

export type IssueSourceType = 'loader' | 'pipeline' | 'validator' | 'analyzer';

export type IssueCategoryType = 'format' | 'entity' | 'length' | 'semantic' | 'structure';

export type DeterministicFixType =
    | 'trim'
    | 'remove'
    | 'insert'
    | 'lowercase'
    | 'uppercase'
    | 'sentenceCase'
    | 'slice'
    | 'replace'
    | 'wrap';

export interface IssueContract {
    code: string;
    message: string;
    severity: IssueSeverityType | null;
    source: IssueSourceType;
    category?: IssueCategoryType;
    path?: string[];
    meta?: Record<string, unknown>;
}

export interface DeterministicFixContract {
    kind: 'deterministic';
    type: DeterministicFixType;
    path: string[];
    from: string;
    to: string;
    /** Issue code that produced the fix. */
    rule: string;
}

export interface SuggestedFixContract {
    type: 'replace';
    target: 'type' | 'scope' | 'token';
    from: string;
    to: string;
    confidence: number;
}

export interface FooterTokenAst {
    key: string;
    separator: ': ' | ' #';
    value: string;
}

export interface MessageAst {
    header: {
        raw: string;
        type: string | null;
        /** `null` without parentheses, `''` for empty parentheses. */
        scope: string | null;
        breaking: boolean;
        subject: string | null;
        /** Pull request number from the ` (#123)` suffix. */
        reference: string | null;
    };
    body: {
        raw: string;
        lines: string[];
        /** Zero-based index of the first body line in the message. */
        start: number | null;
        blankLineBefore: boolean | null;
    };
    footer: {
        raw: string;
        lines: string[];
        tokens: FooterTokenAst[];
        start: number | null;
        blankLineBefore: boolean | null;
    };
}

export interface ParsedMessage {
    raw: string;
    ast: MessageAst;
}

export interface KysaroContract {
    /** Message kind the rules were chosen for. */
    kind: CommitKindType;
    /** Applied settings file: `commit`, `merge` or `request`; `null` when settings failed to load. */
    rules: 'commit' | 'merge' | 'request' | null;
    original: string;
    generated: string | null;
    status: ValidateStatusType | null;
    ignored: boolean;
    normalized: string;
    parsed: ParsedMessage | null;
    issues: IssueContract[];
    deterministicFixes: DeterministicFixContract[];
    suggestedFixes: SuggestedFixContract[];
    appliedFixes: unknown[];
    insights: unknown[];
    final: string;
}

export declare const COMMIT_TYPE: {
    readonly COMMIT: 'standard_commit';
    readonly REQUEST: 'pull_request';
    readonly MERGE: 'merge_commit';
};

export type CommitKindType = typeof COMMIT_TYPE[keyof typeof COMMIT_TYPE];

export interface LoaderConfiguration {
    settingsDir: {
        user: string | null;
        default: string;
    };
    settingsGroups: Record<string, string[]>;
    reportDir: string | null;
}

export interface LoaderOptions {
    result?: {
        report?: {enabled?: boolean; dir?: string | null};
        cli?: {enabled?: boolean; mode?: 'always' | 'never' | 'issues' | 'critical'};
    };
}

export interface LintOptions {
    /** Message kind. Detected from the environment when omitted. */
    type?: CommitKindType | null;
    /** Project root with optional `.kysaro/settings`. Defaults to `process.cwd()`. */
    cwd?: string;
    loader?: LoaderOptions;
}

/**
 * Checks a message with the settings of a project.
 */
export declare function lint(message: string, options?: LintOptions): KysaroContract;

/**
 * Loads project settings once and returns a function that checks messages.
 */
export declare function createLinter(options?: Omit<LintOptions, 'type'>): (message: string, type?: CommitKindType | null) => KysaroContract;

/**
 * Loads settings once for an explicit loader configuration.
 */
export declare function createPipeline(
    configuration?: LoaderConfiguration,
    loaderOptions?: LoaderOptions
): (raw?: string, manualCommitType?: CommitKindType | null) => KysaroContract;

/**
 * Runs the pipeline with an explicit loader configuration.
 */
export declare function pipeline(
    raw?: string,
    manualCommitType?: CommitKindType | null,
    configuration?: LoaderConfiguration,
    loaderOptions?: LoaderOptions
): KysaroContract;

/**
 * Parses a message into an AST without validation.
 */
export declare function parseMessage(rawMessage: string): ParsedMessage;

/**
 * Creates loader configuration for a project directory.
 */
export declare function createConfiguration(cwd?: string): LoaderConfiguration & {DIRECTORY: Record<string, unknown>};

/**
 * Thrown by `lint` and `pipeline` when `output.invalid` is `throw`.
 */
export declare class KysaroException extends Error {
    result: KysaroContract;
    code: string;
}

export interface BranchResult {
    kind: 'branch';
    rules: 'workflow';
    original: string;
    final: string;
    status: ValidateStatusType;
    ignored: boolean;
    issues: IssueContract[];
    deterministicFixes: DeterministicFixContract[];
    suggestedFixes: SuggestedFixContract[];
}

/** Explicit branch checks run regardless of the automatic CI enabled flag. */
export declare function lintBranch(name: string, options?: {cwd?: string}): BranchResult;

/** Editable draft, checked against the project's message rules. */
export declare function createTemplate(kind?: 'commit' | 'request' | 'merge', options?: {cwd?: string}): {
    kind: 'commit' | 'request' | 'merge';
    message: string;
    rules: Record<string, unknown>;
    sources: {types: string[] | null; scopes: string[] | null; tokens: string[] | null};
    result: KysaroContract;
};

export declare function createTemplate(kind: 'branch', options?: {cwd?: string}): {
    kind: 'branch'; message: string; rules: Record<string, unknown>;
    sources: Record<string, never>; result: BranchResult;
};
