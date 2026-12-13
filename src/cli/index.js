const fs = require('fs');
const path = require('path');
const {parseArgs} = require('util');

const {lint, createLinter} = require('../index');
const {COMMIT_TYPE, VALIDATE_STATUS} = require('../all/const/const');
const {ISSUE_CODE} = require('../all/const/issue');
const {formatResult} = require('./format');
const {init, InitError} = require('./init');
const {checkRange} = require('./range');
const {runCi, CiError} = require('./ci');
const {buildReport, writeReport, REPORT_MODE} = require('./report');
const {loadWorkflow, lintBranch, createTemplate, mergeKind, WorkflowError, QUIET_LOADER} = require('../workflow');
const {git} = require('./git');
const {version} = require('../../package.json');

const EXIT_CODE = {
  OK: 0,
  INVALID: 1,
  ERROR: 2
};

const TYPE_OPTION = {
  commit: COMMIT_TYPE.COMMIT,
  merge: COMMIT_TYPE.MERGE,
  request: COMMIT_TYPE.REQUEST
};

const HELP = `Usage:
  kysaro <file>              Check a commit message file (commit-msg hook)
  kysaro -m <message>        Check a message
  kysaro < message.txt       Check a message from stdin
  kysaro --range <a>..<b>    Check every commit of a range
  kysaro ci                  Check the pull request and pushed commits in GitHub Actions
  kysaro branch [name]       Check a named or current branch
  kysaro template <kind>     Print a checked draft: branch, commit, request, merge
  kysaro merge <file>        Check the exact proposed squash/merge message
  kysaro init                Set up the hook, settings, CI workflow and .gitignore

Options:
  -m, --message <text>       Message to check
      --type <kind>          Message kind: commit, merge, request (detected by default)
      --json                 Write one JSON object to stdout
      --method <kind>        merge: squash (commit rules) or merge
      --force                init: overwrite existing hook, settings and workflow
  -h, --help                 Show help
  -v, --version              Show version

Exit codes: 0 valid or ignored, 1 invalid, 2 usage or settings error.
`;

const OPTIONS = {
  json: {type: 'boolean'},
  method: {type: 'string'},
  message: {type: 'string', short: 'm'},
  range: {type: 'string'},
  type: {type: 'string'},
  settings: {type: 'boolean'},
  force: {type: 'boolean'},
  help: {type: 'boolean', short: 'h'},
  version: {type: 'boolean', short: 'v'}
};

class UsageError extends Error {
}

function readStdin(stdin) {
  return new Promise((resolve, reject) => {
    let data = '';

    stdin.setEncoding('utf8');
    stdin.on('data', chunk => {
      data += chunk;
    });
    stdin.on('end', () => resolve(data));
    stdin.on('error', reject);
  });
}

async function readMessage({values, positionals}, {cwd, stdin}) {
  if (values.message !== undefined) {
    return values.message;
  }

  if (positionals.length > 1) {
    throw new UsageError('Pass one message file');
  }

  if (positionals.length === 1) {
    const file = path.resolve(cwd, positionals[0]);

    if (!fs.existsSync(file)) {
      throw new UsageError(`Message file not found: ${positionals[0]}`);
    }

    return fs.readFileSync(file, 'utf8').replace(/^﻿/u, '');
  }

  if (stdin && !stdin.isTTY) {
    return readStdin(stdin);
  }

  throw new UsageError('No message. Pass a file, -m <message> or stdin');
}

function resolveType(type) {
  if (type === undefined) {
    return null;
  }

  if (!TYPE_OPTION[type]) {
    throw new UsageError(`Unknown --type "${type}". Use: ${Object.keys(TYPE_OPTION).join(', ')}`);
  }

  return TYPE_OPTION[type];
}

/**
 * Writes the Markdown report.
 *
 * @returns {string|null} Path of the report, relative to the project root.
 */
function saveReport(entries, mode, io) {
  const reportPath = writeReport(buildReport(entries, {mode, cwd: io.cwd}), {cwd: io.cwd, env: io.env});

  return reportPath && path.relative(io.cwd, reportPath);
}

async function check(args, io) {
  const message = await readMessage(args, io);
  const result = safeCheck(() => lint(message, {type: resolveType(args.values.type), cwd: io.cwd, loader: io.json ? QUIET_LOADER : {}}));
  if (io.json) return writeJson([{label: 'Commit message', result}], io);
  const mode = args.values.message === undefined && args.positionals.length === 1
    ? REPORT_MODE.HOOK
    : REPORT_MODE.MESSAGE;
  const reportPath = saveReport([{label: 'Commit message', result}], mode, io);
  const isInvalid = result.status === VALIDATE_STATUS.INVALID;
  // The hook runs on every commit: one line in the terminal, the rest in the report.
  const text = formatResult(result, {brief: Boolean(reportPath) && mode === REPORT_MODE.HOOK});

  if (text) {
    io.stderr.write(text);
  }

  if (reportPath && isInvalid) {
    io.stderr.write(`[kysaro] How to fix: ${reportPath}\n`);
  }

  if (!isInvalid) {
    return EXIT_CODE.OK;
  }

  return result.issues.some(issue => issue.code === ISSUE_CODE.CONFIGURATION_ERROR)
    ? EXIT_CODE.ERROR
    : EXIT_CODE.INVALID;
}

const commitLabel = sha => `Commit ${sha.slice(0, 7)}`;

const hasConfigurationError = result =>
  result.issues.some(issue => issue.code === ISSUE_CODE.CONFIGURATION_ERROR);

/**
 * Prints results of range checks and returns the exit code.
 *
 * @param {{sha:string, result:Object}[]} checked
 * @param {Object} io
 * @param {{label:string, result:Object}[]} [extra=[]] Other checked messages, e.g. a pull request.
 */
function reportRange(checked, io, extra = []) {
  const entries = [
    ...extra,
    ...checked.map(({sha, result}) => ({label: commitLabel(sha), sha, result, mode: REPORT_MODE.RANGE}))
  ];

  if (io.json) return writeJson(entries, io);

  entries.forEach(({label, result}) => {
    const text = formatResult(result, {label});

    if (text) {
      io.stderr.write(text + '\n');
    }
  });

  if (entries.some(({result}) => hasConfigurationError(result))) {
    return EXIT_CODE.ERROR;
  }

  const invalidCommits = checked.filter(({result}) => result.status === VALIDATE_STATUS.INVALID);
  const invalid = entries.filter(({result}) => result.status === VALIDATE_STATUS.INVALID);

  if (invalidCommits.length) {
    io.stderr.write(`[kysaro] ${invalidCommits.length} of ${checked.length} commit(s) are invalid\n`);
  }

  const reportPath = saveReport(entries, REPORT_MODE.RANGE, io);

  if (reportPath && invalid.length) {
    io.stderr.write(`[kysaro] How to fix: ${reportPath}\n`);
  }

  return invalid.length ? EXIT_CODE.INVALID : EXIT_CODE.OK;
}

function runCiCommand(io) {
  const linter = createLinter({cwd: io.cwd, loader: io.json ? QUIET_LOADER : {}});
  const {pullRequest, commits, branch, merge} = runCi({
    cwd: io.cwd,
    env: io.env,
    check: (message, kind) => safeCheck(() => linter(message, kind))
  });

  const extra = pullRequest
    ? [{label: `Pull request #${pullRequest.number}`, result: pullRequest.result, mode: REPORT_MODE.PULL_REQUEST}]
    : [];

  if (branch) extra.push({label: 'Branch', result: branch});
  if (merge) extra.push({label: 'Proposed merge message', result: merge});
  return reportRange(commits, io, extra);
}

function runRange(args, io) {
  const linter = createLinter({cwd: io.cwd, loader: io.json ? QUIET_LOADER : {}});
  const checked = checkRange({
    revisions: [args.values.range],
    cwd: io.cwd,
    check: (message, kind) => safeCheck(() => linter(message, kind))
  });

  if (checked === null) {
    throw new UsageError(`Invalid revision range: ${args.values.range}`);
  }

  return reportRange(checked, io);
}

function runInit(args, io) {
  init({cwd: io.cwd, force: Boolean(args.values.force)})
    .forEach(line => io.stdout.write(`[kysaro] ${line}\n`));

  return EXIT_CODE.OK;
}

function safeCheck(check) {
  try { return check(); } catch (error) {
    if (error.result) return error.result;
    throw error;
  }
}

function writeJson(entries, io, extra = {}) {
  const exitCode = entries.some(({result}) => hasConfigurationError(result)) ? EXIT_CODE.ERROR
    : entries.some(({result}) => result.status === VALIDATE_STATUS.INVALID) ? EXIT_CODE.INVALID : EXIT_CODE.OK;
  io.stdout.write(JSON.stringify({schemaVersion: 1, exitCode, results: entries, ...extra}) + '\n');
  return exitCode;
}

async function runWorkflow(args, io) {
  const [command, ...positionals] = args.positionals;
  if (command === 'branch') {
    if (positionals.length > 1) throw new UsageError('Pass at most one branch name');
    const name = positionals[0] ?? git(['symbolic-ref', '--quiet', '--short', 'HEAD'], io.cwd);
    if (!name) throw new UsageError('No current branch (detached HEAD or not a repository); pass a branch name');
    return reportRange([], io, [{label: 'Branch', result: lintBranch(name, {cwd: io.cwd})}]);
  }
  if (command === 'template') {
    if (positionals.length !== 1) throw new UsageError('Pass one template kind: branch, commit, request, merge');
    const draft = createTemplate(positionals[0], {cwd: io.cwd});
    const entries = [{label: 'Template', result: draft.result}];
    if (io.json) return writeJson(entries, io, {template: draft.message, rules: draft.rules, sources: draft.sources});
    io.stdout.write(draft.message + '\n');
    return reportRange([], io, entries);
  }
  const method = args.values.method || loadWorkflow(io.cwd).merge.method;
  const kind = mergeKind(method) === COMMIT_TYPE.COMMIT ? 'commit' : 'merge';
  return check({...args, positionals, values: {...args.values, type: kind}}, io);
}

/**
 * Runs the CLI.
 *
 * @param {string[]} argv Arguments without `node` and script path.
 * @param {Object} [io] Streams and working directory, replaced in tests.
 * @returns {Promise<number>} Exit code.
 */
async function run(argv, io = {}) {
  const streams = {
    cwd: process.cwd(),
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    env: process.env,
    ...io,
    json: argv.includes('--json')
  };

  try {
    const args = parseArgs({args: argv, options: OPTIONS, allowPositionals: true});

    streams.json = Boolean(args.values.json);
    if (streams.json && (args.values.help || args.values.version || args.positionals[0] === 'init')) {
      throw new UsageError('--json is supported for checks and templates only');
    }

    if (args.values.help) {
      streams.stdout.write(HELP);
      return EXIT_CODE.OK;
    }

    if (args.values.version) {
      streams.stdout.write(`${version}\n`);
      return EXIT_CODE.OK;
    }

    const command = args.positionals[0];
    if (args.values.method && command !== 'merge') throw new UsageError('--method is only supported by merge');
    if (['branch', 'template', 'ci', 'init'].includes(command) &&
      (args.values.message !== undefined || args.values.range !== undefined || args.values.type !== undefined)) {
      throw new UsageError('Message, range and type options cannot be combined with this command');
    }
    if (command === 'merge' && (args.values.range !== undefined || args.values.type !== undefined)) {
      throw new UsageError('Use --method with merge, without --range or --type');
    }
    if (['ci', 'init'].includes(command) && args.positionals.length !== 1) throw new UsageError('Unexpected command arguments');

    if (['branch', 'template', 'merge'].includes(args.positionals[0])) {
      return await runWorkflow(args, streams);
    }

    if (args.positionals[0] === 'init') {
      return runInit({...args, positionals: args.positionals.slice(1)}, streams);
    }

    if (args.positionals[0] === 'ci') {
      return runCiCommand(streams);
    }

    if (args.values.range !== undefined) {
      return runRange(args, streams);
    }

    return await check(args, streams);
  } catch (error) {
    if (error instanceof UsageError || error instanceof InitError || error instanceof CiError || error instanceof WorkflowError || error.code === 'ENOENT' || error.code === 'EACCES' || error.code?.startsWith?.('ERR_PARSE_ARGS')) {
      if (streams.json) streams.stdout.write(JSON.stringify({schemaVersion: 1, exitCode: EXIT_CODE.ERROR, results: [], error: {code: 'USAGE_OR_SETTINGS_ERROR', message: error.message}}) + '\n');
      else streams.stderr.write(`[kysaro] ${error.message}\n`);
      return EXIT_CODE.ERROR;
    }

    throw error;
  }
}

module.exports = {
  run,
  reportRange,
  UsageError,
  EXIT_CODE
};
