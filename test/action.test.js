import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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

// Names of the files checked, when each one holds a mistake.
const checked = (files, workspace, inputs = {}) => action({ files, ...inputs }, workspace).lines
  .filter((line) => line.startsWith('::error')).map((line) => line.match(/file=([^,]*),|$/)[1] ?? line);

test('patterns: find the Markdown files of a folder', (t) => {
  const bad = '[a](no.md)';
  const workspace = repository(t, {
    'README.md': bad, 'docs/a.md': bad, 'docs/b.mdx': bad, 'docs/c.txt': bad, 'docs/x/d.md': bad, 'docs/x/y/e.md': bad, 'docs/[id]/f.md': bad,
  });
  assert.deepEqual(checked('docs/**/*.md', workspace), ['docs/[id]/f.md', 'docs/a.md', 'docs/x/d.md', 'docs/x/y/e.md']);
  assert.deepEqual(checked('docs/*.md', workspace), ['docs/a.md']);
  assert.deepEqual(checked('docs/*/*.md', workspace), ['docs/[id]/f.md', 'docs/x/d.md']);
  assert.deepEqual(checked('docs/**', workspace), ['docs/[id]/f.md', 'docs/a.md', 'docs/b.mdx', 'docs/x/d.md', 'docs/x/y/e.md']);
  assert.deepEqual(checked('docs/[id]/*.md', workspace), ['docs/[id]/f.md']);
  assert.deepEqual(checked('**/?.md', workspace).length, 4);
  // With other files, in a folder, and written the Windows way.
  assert.deepEqual(checked('README.md\n./docs/*.md\ndocs/a.md', workspace), ['README.md', 'docs/a.md']);
  assert.deepEqual(checked('x/**/*.md', workspace, { 'working-directory': 'docs' }), ['docs/x/d.md', 'docs/x/y/e.md']);
  assert.deepEqual(checked('docs\\x\\*.md', workspace), ['docs/x/d.md']);
});

test('patterns: leave out what is not part of the project', (t) => {
  const bad = '[a](no.md)';
  const workspace = repository(t, {
    '.gitignore': 'out/\nsecret.md\n', '.gitmodules': '[submodule "lib"]\n  path = lib\n', 'a.md': bad, 'secret.md': bad, 'out/a.md': bad, 'lib/a.md': bad,
    'node_modules/x/a.md': bad, 'web/node_modules/x/a.md': bad, '.github/a.md': bad, '.git/a.md': bad, 'docs/build/a.md': '[a](../../no.md)', 'web/.tool/a.md': bad,
  });
  assert.deepEqual(checked('**/*.md', workspace), ['a.md', 'docs/build/a.md']);
  assert.deepEqual(checked('.github/*.md', workspace), ['.github/a.md']);
  assert.deepEqual(checked('**/.tool/*.md', workspace), ['web/.tool/a.md']);
});

test('patterns: leave out changelogs, unless they are named', (t) => {
  const bad = '[a](no.md)';
  const workspace = repository(t, { 'CHANGELOG.md': bad, 'docs/release-notes-js.md': bad, 'docs/HISTORY.md': bad, 'docs/changelog.md': bad, 'docs/history-types.md': bad });
  assert.deepEqual(checked('**/*.md', workspace), ['docs/changelog.md', 'docs/history-types.md']);
  assert.deepEqual(checked('CHANGELOG*.md\ndocs/HISTORY.md', workspace), ['CHANGELOG.md', 'docs/HISTORY.md']);
});

test('patterns: do not follow links, which could loop', { skip: process.platform === 'win32' }, (t) => {
  const workspace = repository(t, { 'docs/a.md': '[a](no.md)' });
  symlinkSync('..', join(workspace, 'docs/loop'));
  symlinkSync('a.md', join(workspace, 'docs/b.md'));
  assert.deepEqual(checked('**/*.md', workspace), ['docs/a.md']);
});

test('patterns: fail clearly when they find nothing, or leave the project', (t) => {
  const workspace = repository(t, { 'docs/a.txt': '' });
  const first = (files) => action({ files }, workspace).lines[0];
  assert.equal(first('docs/**/*.md'), '::error::no Markdown file matches: docs/**/*.md');
  assert.equal(first('missing/*.md'), '::error::no Markdown file matches: missing/*.md');
  assert.match(first('../*.md'), /the path must be inside the project$/);
});

test('patterns: a file with such a name is still a file', { skip: process.platform === 'win32' }, (t) => {
  const workspace = repository(t, { 'what?.md': '[a](no.md)', 'whats.md': '[a](no.md)' });
  assert.deepEqual(checked('what?.md', workspace), ['what?.md']);
});
