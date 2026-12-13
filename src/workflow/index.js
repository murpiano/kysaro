const fs = require('fs');
const path = require('path');
const Ajv2020 = require('ajv/dist/2020');
const {git} = require('../cli/git');
const {COMMIT_TYPE} = require('../all/const/const');
const {createConfiguration} = require('../config');
const {getSettings} = require('../lib/pipeline/settings');
const {createCommitContext} = require('../all/commit-context/commit-context');
const {buildHeader} = require('../lib/builder');
const defaults = require('../settings/workflow/workflow.json');
const validate = new Ajv2020({allErrors: true}).compile(require('../settings/schemas/workflow.schema.json'));
const QUIET_LOADER = {result: {cli: {enabled: false}, report: {enabled: false}}};

class WorkflowError extends Error {}

function loadWorkflow(cwd = process.cwd()) {
  const file = path.join(cwd, '.kysaro/settings/workflow/workflow.json');
  let input = {};
  try {
    if (fs.existsSync(file)) input = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new WorkflowError(`Cannot read workflow settings: ${error.message}`);
  }
  if (!validate(input)) {
    throw new WorkflowError(`Invalid workflow settings: ${JSON.stringify(validate.errors)}`);
  }
  const settings = Object.fromEntries(['branch', 'merge', 'templates'].map(key => [key, {...defaults[key], ...input[key]}]));
  try {
    new RegExp(`^(?:${settings.branch.pattern})$`, 'u');
  } catch {
    throw new WorkflowError('Invalid branch.pattern: expected a JavaScript regular expression without delimiters');
  }
  return settings;
}

function issue(code, message, field, meta = {}) {
  return {code, message, severity: 'error', source: 'validator', category: 'format', path: [field], meta};
}

function matchesGlob(name, pattern) {
  const escaped = pattern.split('*').map(part => part.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')).join('.*');
  return new RegExp(`^${escaped}$`, 'u').test(name);
}

/** Explicit branch checks always run; enabled controls automatic CI checks only. */
function lintBranch(name, {cwd = process.cwd()} = {}) {
  const {branch} = loadWorkflow(cwd);
  const issues = [];
  const validRef = typeof name === 'string' && name.length > 0 && !name.startsWith('-') &&
    !name.includes('@{') && name !== 'HEAD' && git(['check-ref-format', `refs/heads/${name}`], cwd) !== null;
  if (!validRef) issues.push(issue('BRANCH_INVALID_REF', 'Use a valid Git branch name', 'branch'));
  const ignored = validRef && branch.ignore.some(pattern => matchesGlob(name, pattern));
  if (validRef && !ignored) {
    if (name.length > branch.maxLength) issues.push(issue('BRANCH_TOO_LONG', `Branch must not exceed ${branch.maxLength} characters`, 'branch', {maxLength: branch.maxLength}));
    if (!new RegExp(`^(?:${branch.pattern})$`, 'u').test(name)) {
      issues.push(issue('BRANCH_FORMAT', `Branch must match ${branch.pattern}; example: ${branch.example}`, 'branch', {expected: branch.pattern, example: branch.example}));
    }
  }
  return {kind: 'branch', rules: 'workflow', original: name, final: name, status: ignored ? 'ignored' : issues.length ? 'invalid' : 'valid', ignored, issues, deterministicFixes: [], suggestedFixes: []};
}

function mergeKind(method) {
  if (!['squash', 'merge'].includes(method)) throw new WorkflowError('Merge method must be squash or merge');
  return method === 'squash' ? COMMIT_TYPE.COMMIT : COMMIT_TYPE.MERGE;
}

function applyCase(value, rule) {
  if (rule === 'upper') return value.toUpperCase();
  if (rule === 'lower') return value.toLowerCase();
  if (rule === 'sentence') return value.charAt(0).toUpperCase() + value.slice(1);
  return value;
}

/** Produce an editable draft and validate it with the same project linter. */
function createTemplate(kind = 'commit', {cwd = process.cwd()} = {}) {
  const kinds = {commit: COMMIT_TYPE.COMMIT, request: COMMIT_TYPE.REQUEST, merge: COMMIT_TYPE.MERGE};
  const workflow = loadWorkflow(cwd);
  if (kind === 'branch') return {kind, message: workflow.branch.example, rules: workflow.branch, sources: {}, result: lintBranch(workflow.branch.example, {cwd})};
  if (!kinds[kind]) throw new WorkflowError('Template kind must be branch, commit, request or merge');
  const {settings} = getSettings(createConfiguration(cwd), kinds[kind], QUIET_LOADER);
  if (!settings) throw new WorkflowError('Cannot load message settings');
  const {sources} = createCommitContext(settings, kinds[kind]);
  const rules = settings.commitSettings;
  const header = buildHeader({
    type: applyCase(sources.types?.[0] || 'feat', rules.header?.type?.case),
    scope: rules.header?.scope?.required || sources.scopes?.length ? applyCase(sources.scopes?.[0] || 'core', rules.header?.scope?.case) : null,
    subject: applyCase('describe the change', rules.header?.subject?.case),
    breaking: rules.breakingChange?.requireAtLeastOne && rules.breakingChange?.header !== 'forbid'
  });
  const body = rules.body?.required
    ? '\n\nExplain what changes and why it is needed.\nDescribe the checks performed and their results.' : '';
  let message = workflow.templates[kind].replace(/\{\{(header|body)\}\}/gu, (_, key) => ({header, body})[key]);
  if (/\{\{[^}]+\}\}/u.test(message)) throw new WorkflowError('Unknown template placeholder; use {{header}} and {{body}}');
  if (rules.footer?.required) message += `\n\n${sources.tokens?.[0] || 'Refs'}: describe the reference`;
  // Lazy import avoids a cycle through the public entry point.
  let result;
  try {
    result = require('../index').lint(message, {type: kinds[kind], cwd, loader: QUIET_LOADER});
  } catch (error) {
    if (!error.result) throw error;
    result = error.result;
  }
  return {kind, message, rules, sources, result};
}

module.exports = {loadWorkflow, lintBranch, createTemplate, mergeKind, WorkflowError, QUIET_LOADER};
