const fs = require('fs');
const os = require('os');
const path = require('path');
const {execFileSync} = require('child_process');
const {run} = require('../../cli');
const {runCi} = require('../../cli/ci');
const {lintBranch, createTemplate, lint, COMMIT_TYPE} = require('../../index');

let cwd: string;
const gitEnv: Record<string, string | undefined> = {};
beforeAll(() => {
  Object.keys(process.env).filter(key => key.startsWith('GIT_')).forEach(key => {
    gitEnv[key] = process.env[key]; delete process.env[key];
  });
});
afterAll(() => Object.assign(process.env, gitEnv));
beforeEach(() => { cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'kysaro-workflow-')); });
afterEach(() => fs.rmSync(cwd, {recursive: true, force: true}));
function settings(value: object) {
  const dir = path.join(cwd, '.kysaro/settings/workflow');
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'workflow.json'), JSON.stringify(value));
}
function stream() {
  return {output: '', write(value: string) { this.output += value; }};
}
async function cli(args: string[]) {
  const stdout = stream(); const stderr = stream();
  const exitCode = await run(args, {cwd, stdout, stderr, stdin: {isTTY: true}});
  return {exitCode, stdout: stdout.output, stderr: stderr.output};
}
function git(...args: string[]) {
  return execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}).trim();
}

test.each(['feat/add-export', 'fix/issue-123', 'docs/usage'])('accepts a task branch %s', name => {
  expect(lintBranch(name, {cwd}).status).toBe('valid');
});
test.each(['WRONG', 'feat/Upper', 'feat/a b', 'feat/a..b', 'feat/a.lock', '-bad', '@{-1}', 'HEAD'])('rejects invalid branch %s', name => {
  expect(lintBranch(name, {cwd}).status).toBe('invalid');
});
test('supports main and automation exceptions without skipping Git syntax', () => {
  expect(lintBranch('main', {cwd}).status).toBe('ignored');
  expect(lintBranch('dependabot/npm_and_yarn/foo-1.0', {cwd}).status).toBe('ignored');
  expect(lintBranch('dependabot/bad..name', {cwd}).status).toBe('invalid');
});
test('custom patterns match the whole name and enforce length', () => {
  settings({branch: {pattern: 'TASK-[0-9]+', ignore: [], maxLength: 10}});
  expect(lintBranch('TASK-123', {cwd}).status).toBe('valid');
  expect(lintBranch('prefixTASK-123', {cwd}).status).toBe('invalid');
  expect(lintBranch('TASK-1234567', {cwd}).issues[0].code).toBe('BRANCH_TOO_LONG');
});
test.each([{branch: {pattern: '['}}, {branch: {enabled: 'yes'}}, {unknown: true}, {merge: {method: 'rebase'}}])('rejects invalid workflow settings %j', async value => {
  settings(value);
  const result = await cli(['branch', 'feat/test', '--json']);
  expect(result.exitCode).toBe(2);
  expect(JSON.parse(result.stdout).error.code).toBe('USAGE_OR_SETTINGS_ERROR');
  expect(result.stderr).toBe('');
});
test('reports malformed JSON as a settings error', async () => {
  settings({});
  fs.writeFileSync(path.join(cwd, '.kysaro/settings/workflow/workflow.json'), '{');
  expect((await cli(['branch', 'main', '--json'])).exitCode).toBe(2);
});
test.each(['branch', 'commit', 'request', 'merge'])('creates a checked %s template', kind => {
  const draft = createTemplate(kind, {cwd});
  expect(draft.result.status).toBe('valid');
  expect(draft.message).not.toContain('{{');
});
test('template uses project types and scope resources', () => {
  const dir = path.join(cwd, '.kysaro/settings/commits');
  fs.mkdirSync(dir, {recursive: true});
  const rules = JSON.parse(fs.readFileSync(path.join(__dirname, '../../settings/commits/commit.json'), 'utf8'));
  rules.header.type.value = {inline: ['task']};
  rules.header.scope = {...rules.header.scope, required: true, source: {inline: ['engine']}};
  fs.writeFileSync(path.join(dir, 'commit.json'), JSON.stringify(rules));
  const draft = createTemplate('commit', {cwd});
  expect(draft.message).toMatch(/^task\(engine\):/);
  expect(draft.result.status).toBe('valid');
});
test('custom template failing project rules returns failure and diagnostics', async () => {
  settings({templates: {commit: 'invalid'}});
  const result = await cli(['template', 'commit', '--json']);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout).results[0].result.issues.length).toBeGreaterThan(0);
});
test('unknown template variables fail explicitly', async () => {
  settings({templates: {commit: '{{unknown}}'}});
  expect((await cli(['template', 'commit', '--json'])).exitCode).toBe(2);
});
test('JSON success and validation failures use one envelope without stderr', async () => {
  for (const [message, code] of [['feat: add export', 0], ['bad', 1]] as const) {
    const result = await cli(['-m', message, '--type', 'commit', '--json']);
    expect(result.exitCode).toBe(code);
    expect(JSON.parse(result.stdout)).toMatchObject({schemaVersion: 1, exitCode: code});
    expect(result.stderr).toBe('');
  }
});
test('JSON usage failures have exit 2', async () => {
  const result = await cli(['--unknown', '--json']);
  expect(result.exitCode).toBe(2);
  expect(JSON.parse(result.stdout).error).toBeDefined();
});
test('squash uses commit line limits while merge uses merge rules', async () => {
  const message = 'feat: add export\n\n' + 'Long description '.repeat(8);
  expect((await cli(['merge', '-m', message, '--method', 'squash', '--json'])).exitCode).toBe(1);
  expect((await cli(['merge', '-m', message, '--method', 'merge', '--json'])).exitCode).toBe(0);
});
test('checking a merge file never rewrites it', async () => {
  const file = path.join(cwd, 'message.txt');
  fs.writeFileSync(file, 'feat: add export\r\n');
  expect((await cli(['merge', file, '--json'])).exitCode).toBe(0);
  expect(fs.readFileSync(file, 'utf8')).toBe('feat: add export\r\n');
});
test('current branch and detached HEAD diagnostics', async () => {
  git('init', '-b', 'feat/check-name');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'feat: add export');
  expect((await cli(['branch', '--json'])).exitCode).toBe(0);
  git('checkout', '--detach');
  expect((await cli(['branch', '--json'])).exitCode).toBe(2);
});
test('CI checks the PR source branch and proposed squash message, opt-in only', async () => {
  git('init', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'feat: add export');
  const sha = git('rev-parse', 'HEAD');
  const event = path.join(cwd, 'event.json');
  fs.writeFileSync(event, JSON.stringify({pull_request: {number: 1, title: 'feat: add export', body: 'Long description '.repeat(8), base: {sha}, head: {sha, ref: 'WRONG'}}}));
  const env = {GITHUB_ACTIONS: 'true', GITHUB_EVENT_PATH: event, GITHUB_EVENT_NAME: 'pull_request'};
  const check = (message: string, type: string) => lint(message, {cwd, type});
  expect(runCi({cwd, env, check})).not.toHaveProperty('branch');
  settings({branch: {enabled: true}, merge: {enabled: true, method: 'squash'}});
  const result = runCi({cwd, env, check});
  expect(result.branch.status).toBe('invalid');
  expect(result.pullRequest.result.status).toBe('valid');
  expect(result.merge.status).toBe('invalid');
  expect(result.merge.kind).toBe(COMMIT_TYPE.COMMIT);
  const stdout = stream(); const stderr = stream();
  expect(await run(['ci', '--json'], {cwd, env, stdout, stderr})).toBe(1);
  expect(JSON.parse(stdout.output).results).toHaveLength(3);
  expect(stderr.output).toBe('');
});

test('range JSON includes commit identity and configuration failures stay structured', async () => {
  git('init', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'feat: add export');
  const base = git('rev-parse', 'HEAD');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'bad message');
  const result = await cli(['--range', `${base}..HEAD`, '--json']);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout).results[0].sha).toBe(git('rev-parse', 'HEAD'));
  const dir = path.join(cwd, '.kysaro/settings/commits');
  fs.mkdirSync(dir, {recursive: true});
  fs.writeFileSync(path.join(dir, 'commit.json'), JSON.stringify({header: {maxLength: 'bad'}}));
  const invalid = await cli(['-m', 'feat: add export', '--json']);
  expect(invalid.exitCode).toBe(2);
  expect(JSON.parse(invalid.stdout).results[0].result.issues[0].code).toBe('CONFIGURATION_ERROR');
  expect(invalid.stderr).toBe('');
});
test('push CI checks branch policy but ignores deleted refs and tag pushes', () => {
  git('init', '-b', 'main');
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'feat: add export');
  const sha = git('rev-parse', 'HEAD');
  settings({branch: {enabled: true}});
  const file = path.join(cwd, 'event.json');
  const env = {GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_PATH: file};
  const check = (message: string, type: string) => lint(message, {cwd, type});
  fs.writeFileSync(file, JSON.stringify({ref: 'refs/heads/WRONG', before: sha, after: sha}));
  expect(runCi({cwd, env, check}).branch.status).toBe('invalid');
  for (const event of [{ref: 'refs/heads/WRONG', deleted: true}, {ref: 'refs/tags/v1.0.0'}]) {
    fs.writeFileSync(file, JSON.stringify(event));
    expect(runCi({cwd, env, check})).not.toHaveProperty('branch');
  }
});
test('JSON checks preserve output.invalid throw behavior as a result', async () => {
  const dir = path.join(cwd, '.kysaro/settings/main');
  fs.mkdirSync(dir, {recursive: true});
  const main = require('../../settings/main/main.json');
  fs.writeFileSync(path.join(dir, 'main.json'), JSON.stringify({...main, output: {invalid: 'throw'}}));
  const result = await cli(['-m', 'bad', '--json']);
  expect(result.exitCode).toBe(1);
  expect(JSON.parse(result.stdout).results[0].result.status).toBe('invalid');
});
