import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Runs the action the way GitHub does: inputs come from environment variables.
function action(inputs, workspace = root) {
  const env = { ...process.env, GITHUB_WORKSPACE: workspace };
  for (const [name, value] of Object.entries(inputs)) env[`INPUT_${name.toUpperCase()}`] = value;
  const { status, stdout } = spawnSync(process.execPath, [join(root, 'bin/action.js')], { env, encoding: 'utf8' });
  return { status, lines: stdout.trim().split('\n') };
}

test('action: reports each problem on its line, from the repository root', () => {
  assert.deepEqual(action({ 'working-directory': './example' }), {
    status: 1,
    lines: [
      '::error file=example/README.md,line=9::command "npm run start" does not exist (available: dev, build)',
      '::error file=example/README.md,line=16::file "docs/guide.md" not found',
      '2 problems found',
    ],
  });
});

test('action: accepts lists of files and names to ignore', () => {
  assert.deepEqual(action({ files: 'README.md\nREADME.fr.md\n' }), { status: 0, lines: ['No problems found'] });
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
