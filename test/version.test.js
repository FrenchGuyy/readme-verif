import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (path) => readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');

test('the examples of the README use the version of package.json', () => {
  const { version } = JSON.parse(read('package.json'));
  const lines = read('README.md').split(/\r?\n/);
  const examples = lines.flatMap((text, index) =>
    [...text.matchAll(/FrenchGuyy\/readme-verif[#@]([^\s`]+)/g)].map((m) => ({ line: index + 1, version: m[1] })));

  assert.ok(examples.length > 0, 'no example found in the README');
  assert.deepEqual(examples.filter((example) => example.version !== `v${version}`), []);
});
