import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/check.js';

// Fake project held in memory: { path: content }.
function project(files) {
  return {
    read: (c) => files[c],
    list: () => [...new Set(Object.keys(files).map((f) => f.split('/')[0]))],
    folders: () => [...new Set(Object.keys(files).flatMap((f) => f.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'))))],
    type: (c) => {
      if (c in files) return 'file';
      return c === '' || Object.keys(files).some((f) => f.startsWith(`${c}/`)) ? 'folder' : null;
    },
  };
}
const base = {
  Makefile: '.PHONY: test lint\nall: build\nbuild test:\n\techo ok\nlint: ; echo ok\n',
  'docs/Makefile': 'html:\n\techo ok\n',
};
const block = (...l) => ['```bash', ...l, '```'].join('\n');
const linesOf = (readme, files = base) =>
  check('README.md', project({ ...files, 'README.md': readme })).map((p) => p.line);
// Lines reported for `make missing`, given a Makefile.
const withMakefile = (makefile, files = {}) => linesOf('`make missing`', { Makefile: makefile, ...files });

test('make: reports a missing target and lists the available ones', () => {
  const problems = check('README.md', project({ ...base, 'README.md': 'Run `make deploy`.' }));
  assert.deepEqual(problems, [{
    line: 1,
    message: 'command "make deploy" does not exist (available: test, lint, all, build)',
  }]);
});

test('make: accepts existing targets, variables and options', () => {
  assert.deepEqual(linesOf(block('make', '$ make build', 'sudo make test', 'gmake lint', 'make -j 8 build', 'make -j8', 'make build V=1', 'CC="gcc -O2" make test > log # make it fast')), []);
});

test('make: checks every target of a command', () => {
  assert.deepEqual(linesOf(block('make build missing', 'make build && make missing')), [2, 3]);
});

test('make: skips sentences, placeholders and files to build', () => {
  assert.deepEqual(linesOf('```\nmake sure it works\nmake file unlisted. Fixed\necho make missing\n```'), []);
  assert.deepEqual(linesOf('`make <target>` `make bin/app` `make manual.pdf` `make -f other.mk missing`'), []);
});

test('make: follows -C and cd', () => {
  assert.deepEqual(linesOf(block('make -C docs html', 'make -C docs build', 'cd docs', 'make html', 'make build')), [3, 6]);
  assert.deepEqual(linesOf(block('git clone x', 'cd my-project', 'make missing')), [4]);
});

test('make: skips folders that are not in the repository', () => {
  assert.deepEqual(linesOf(block('mkdir out && cd out', 'make missing')), []);
  assert.deepEqual(linesOf(block('cd build', 'make missing')), []);
  assert.deepEqual(linesOf(block('cd /usr/ports/devel/x/ && make missing')), []);
});

test('make: docs in a subfolder may mention targets from the root', () => {
  const p = project({ ...base, 'docs/guide.md': '`make html`\n`make build`\n`make missing`' });
  assert.deepEqual(check('docs/guide.md', p).map((x) => x.line), [3]);
});

test('make: stays silent without a Makefile or when it is generated', () => {
  assert.deepEqual(linesOf('`make missing`', {}), []);
  assert.deepEqual(withMakefile('all:\n', { 'configure.ac': '' }), []);
});

test('make: understands variables, patterns and includes', () => {
  assert.deepEqual(withMakefile('A = miss\nB := $(A)ing\n$(B):\n'), []);
  assert.deepEqual(withMakefile('miss%:\n'), []);
  assert.deepEqual(withMakefile('include mk/a.mk\n', { 'mk/a.mk': 'missing:\n' }), []);
  assert.deepEqual(withMakefile('A = $(A) x\n$(B)-suffix:\nall:\n'), [1]);
  assert.deepEqual(withMakefile('-include .env\nall:\n'), [1]);
});

test('make: stays silent when some targets cannot be known', () => {
  assert.deepEqual(withMakefile('$(TARGETS):\n'), []);
  assert.deepEqual(withMakefile('include $(DIR)/a.mk\nall:\n'), []);
  assert.deepEqual(withMakefile('$(eval $(call rule,x))\nall:\n'), []);
  assert.deepEqual(withMakefile('.DEFAULT:\n\techo\n'), []);
});

test('make: does not take recipes, assignments or comments for targets', () => {
  assert.deepEqual(withMakefile('all:\n\tmissing: x\n# missing:\nmissing := x\nmissing ::= x\ndefine y\nmissing:\nendef\n'), [1]);
});

test('make: words after the first target may be arguments', () => {
  const makefile = 'ARGS = $(wordlist 2, 9, $(MAKECMDGOALS))\nrun:\n';
  assert.deepEqual(linesOf('`make run hello`\n`make hello`', { Makefile: makefile }), [2]);
});

test('make: a folder with the same name is not a target, but a source file is', () => {
  assert.deepEqual(withMakefile('all:\n', { 'missing/a.txt': '' }), [1]);
  assert.deepEqual(withMakefile('all:\n', { 'missing.c': '' }), []);
});

test('make: accepts sudo options and folders named in the same sentence', () => {
  assert.deepEqual(linesOf('`sudo -E make missing`', { Makefile: 'all:\n' }), [1]);
  assert.deepEqual(linesOf('Run `make html` in `docs`.', { Makefile: 'all:\n', 'docs/Makefile': 'html:\n' }), []);
});

test('make: many wildcards do not freeze the check', () => {
  const start = performance.now();
  const name = 'a'.repeat(200);
  assert.deepEqual(linesOf(`\`make ${name}\``, { Makefile: `${'%a'.repeat(40)}z:\n` }), [1]);
  assert.deepEqual(linesOf(`\`make ${name}\``, { Makefile: `${'%a'.repeat(40)}:\n` }), []);
  assert.ok(performance.now() - start < 2000);
});

test('make: skips a sentence after an arrow, and names to replace', () => {
  assert.deepEqual(linesOf(block('# make build V=1  → Dashboard at http://localhost', 'make build-IMAGE_TYPE')), []);
});

test('make: accepts a target from a folder named in the same section', () => {
  assert.deepEqual(linesOf(`Move to the \`docs\` folder:\n\n${block('make html', 'make missing')}`), [5]);
});

test('make: skips a sentence in a comment', () => {
  assert.deepEqual(linesOf(['```bash', '# make ebs as a default storage class', '# make missing', '```'].join('\n')), [3]);
});

test('make: skips a target that many folders have', () => {
  const folders = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`packages/p${i}/Makefile`, 'missing:\n']));
  assert.deepEqual(withMakefile('all:\n', folders(4)), []);
  assert.deepEqual(withMakefile('all:\n', folders(3)), [1]);
});
