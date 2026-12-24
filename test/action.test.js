import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Runs the action the way GitHub does: inputs come from environment variables.
function action(inputs, workspace = root) {
  // Without this, the tests would write on the page of their own run on GitHub.
  const env = { ...process.env, GITHUB_WORKSPACE: workspace, GITHUB_STEP_SUMMARY: '' };
  for (const [name, value] of Object.entries(inputs)) env[name.startsWith('GITHUB_') ? name : `INPUT_${name.toUpperCase()}`] = value;
  const { status, stdout } = spawnSync(process.execPath, [join(root, 'bin/action.js')], { env, encoding: 'utf8' });
  return { status, lines: stdout.trim().split('\n') };
}

test('action: reports each problem on its line, from the repository root', () => {
  assert.deepEqual(action({ 'working-directory': './example' }), {
    status: 1,
    lines: [
      '::error file=example/README.md,line=9::command "npm run start" does not exist (available: dev, build)',
      '::error file=example/README.md,line=16::file "docs/guide.md" not found',
      'example/README.md',
      '  line 9: command "npm run start" does not exist (available: dev, build)',
      '  line 16: file "docs/guide.md" not found',
      '',
      '2 problems found',
    ],
  });
});

test('action: accepts lists of files and names to ignore', () => {
  assert.deepEqual(action({ files: 'README.md\nCLAUDE.md\n' }), { status: 0, lines: ['No problems found'] });
  assert.equal(action({ 'working-directory': 'example', ignore: 'start\ndocs/guide.md' }).status, 0);
});

test('action: fails clearly when a file is missing', () => {
  assert.deepEqual(action({ files: 'missing.md' }), { status: 2, lines: ['::error::file not found: missing.md'] });
});

test('explains what to do when the folder has no README', () => {
  const { status, lines } = action({ 'working-directory': 'src' });
  assert.equal(status, 2);
  assert.match(lines[0], /^::error::no README\.md in this folder\. Go to the root of your project/);
});

// Makes a repository in a temporary folder, and removes it after the test.
function repository(t, files) {
  const folder = mkdtempSync(join(tmpdir(), 'readme-verif-'));
  t.after(() => rmSync(folder, { recursive: true }));
  for (const [path, content] of Object.entries({ '.git/HEAD': '', ...files })) {
    mkdirSync(dirname(join(folder, path)), { recursive: true });
    writeFileSync(join(folder, path), content);
  }
  return folder;
}

test('action: in a subfolder, still knows the rest of the repository', (t) => {
  const workspace = repository(t, {
    'package.json': '{"scripts":{"all":"x"}}',
    '.gitignore': 'generated/',
    LICENSE: '',
    'app/package.json': '{"scripts":{"dev":"x"}}',
    'app/README.md': '`npm run all` [a](/LICENSE) [b](../LICENSE) [c](generated/a.md)\n[d](../no.md)\n'
      + '```bash\ngit clone x/y\ncd y\nnpm run dev\n```\n',
  });
  const expected = ['::error file=app/README.md,line=2::file "../no.md" not found', 'app/README.md',
    '  line 2: file "../no.md" not found', '', '1 problem found'];
  for (const folder of ['app', './app/', join(workspace, 'app')]) {
    assert.deepEqual(action({ 'working-directory': folder }, workspace).lines, expected);
  }
  assert.deepEqual(action({ files: 'app/README.md\n./app/README.md' }, workspace).lines, expected);
});

test('action: a project that the repository around it ignores stands alone', (t) => {
  const workspace = repository(t, { '.gitignore': 'app/', LICENSE: '', 'app/README.md': '[a](no.md) [b](../LICENSE)' });
  assert.equal(action({ 'working-directory': 'app' }, workspace).lines[0], '::error file=app/README.md,line=1::file "no.md" not found');
});

test('action: says when the folder does not exist', () => {
  assert.match(action({ 'working-directory': 'missing' }).lines[0], /^::error::folder not found: .*missing$/);
});

test('action: finds a README in .github or docs', (t) => {
  assert.equal(action({}, repository(t, { '.github/README.md': '[a](no.md)' })).lines[0], '::error file=.github/README.md,line=1::file "no.md" not found');
  assert.equal(action({}, repository(t, { 'docs/readme.md': '# Hi' })).status, 0);
});

test('action: lists every problem on the page of the run', (t) => {
  const workspace = repository(t, { 'README.md': '[a](no.md)', summary: '' });
  const summary = join(workspace, 'summary');
  action({ GITHUB_STEP_SUMMARY: summary }, workspace);
  assert.equal(readFileSync(summary, 'utf8'), '### readme-verif\n\n    README.md\n      line 1: file "no.md" not found\n\n    1 problem found\n');
  writeFileSync(join(workspace, 'README.md'), '# Fine');
  writeFileSync(summary, '');
  action({ GITHUB_STEP_SUMMARY: summary }, workspace);
  assert.equal(readFileSync(summary, 'utf8'), '');
});
