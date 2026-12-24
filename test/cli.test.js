import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

// Runs the command the way a user does, from a folder of this repository.
function cli(args, folder = '.') {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(root, 'bin/cli.js'), ...args], {
    cwd: join(root, folder),
    encoding: 'utf8',
  });
  return { status, stdout: stdout.trim(), stderr: stderr.trim() };
}

test('cli: lists the problems and exits with 1', () => {
  assert.deepEqual(cli([], 'example'), {
    status: 1,
    stdout: [
      'README.md',
      '  line 9: command "npm run start" does not exist (available: dev, build)',
      '  line 16: file "docs/guide.md" not found',
      '',
      '2 problems found',
    ].join('\n'),
    stderr: '',
  });
});

test('cli: groups the problems by file', () => {
  const { status, stdout } = cli(['README.md', 'example/README.md']);
  assert.equal(status, 1);
  assert.match(stdout, /^example\/README\.md\n {2}line 9: .*\n {2}line 16: .*\n\n2 problems found$/);
});

test('cli: exits with 0 when all is well', () => {
  assert.deepEqual(cli(['README.md', 'CLAUDE.md']), { status: 0, stdout: 'No problems found', stderr: '' });
});

test('cli: --ignore can be repeated', () => {
  assert.equal(cli(['--ignore', 'start'], 'example').stdout.split('\n').pop(), '1 problem found');
  assert.equal(cli(['--ignore', 'start', '--ignore', 'docs/guide.md'], 'example').status, 0);
});

test('cli: --help explains the options', () => {
  for (const option of ['--help', '-h']) {
    const { status, stdout } = cli([option]);
    assert.equal(status, 0);
    assert.match(stdout, /^Usage: readme-verif/);
    assert.match(stdout, /--ignore name/);
  }
});

test('cli: exits with 2 and explains why when it cannot run', () => {
  const errors = [
    [['missing.md'], 'Error: file not found: missing.md'],
    [['--unknown'], 'Error: unknown option: --unknown'],
    [['--ignore'], 'Error: --ignore needs a name'],
    [['../README.md'], 'Error: ../README.md: the path must be inside the project'],
  ];
  for (const [args, stderr] of errors) assert.deepEqual(cli(args), { status: 2, stdout: '', stderr });
});
