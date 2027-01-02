import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { check } from '../src/check.js';
import { openProject } from '../src/project.js';

// Fake project held in memory: { path: content }.
function project(files) {
  return {
    read: (c) => files[c],
    list: (c = '') => [...new Set(Object.keys(files).filter((f) => !c || f.startsWith(`${c}/`)).map((f) => f.slice(c && c.length + 1).split('/')[0]))],
    folders: () => [...new Set(Object.keys(files).flatMap((f) => f.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'))))],
    type: (c) => {
      if (c in files) return 'file';
      return c === '' || Object.keys(files).some((f) => f.startsWith(`${c}/`)) ? 'folder' : null;
    },
  };
}
const base = {
  'package.json': '{"scripts":{"dev":"x","test:unit":"x"}}',
  'src/index.js': '',
  'docs/guide.md': '',
  'docs/my image (1).png': '',
  'client/package.json': '{"scripts":{"web":"x"}}',
};
const linesOf = (readme, options, files = {}) =>
  check('README.md', project({ ...base, ...files, 'README.md': readme }), options).map((p) => p.line);
const block = (...l) => ['```bash', ...l, '```'].join('\n');

test('reports a missing script and lists the available ones', () => {
  const r = check('README.md', project({ ...base, 'README.md': block('npm run start') }));
  assert.deepEqual(r, [{
    line: 2,
    message: 'command "npm run start" does not exist (available: dev, test:unit)',
  }]);
});

test('accepts existing scripts', () => {
  assert.deepEqual(linesOf(block('$ npm run dev', 'npm run test:unit -- --watch', 'npm run --silent dev # note')), []);
  assert.deepEqual(linesOf('Run `npm run dev`.'), []);
});

test('checks every command on a line', () => {
  assert.deepEqual(linesOf(block('npm run dev && npm run missing')), [2]);
  assert.deepEqual(linesOf(block('npm run dev # or npm run missing')), [2]);
});

test('skips placeholders and commands aimed at another package', () => {
  assert.deepEqual(linesOf(block('npm run <script>', 'npm run', 'npm run # list', 'npm run x -w client', 'npm run x --workspace=client')), []);
});

test('checks the folder that npm --prefix names', () => {
  const r = check('README.md', project({ ...base, 'README.md': block('npm --prefix client run missing') }));
  assert.deepEqual(r, [{
    line: 2,
    message: 'command "npm --prefix client run missing" does not exist (available: web)',
  }]);
  assert.deepEqual(linesOf(block('npm --prefix=client run x', 'npm -C ./client/ run x', 'npm run x --prefix "client"', 'npm run --prefix client x')), [2, 3, 4, 5]);
  assert.deepEqual(linesOf(block('npm --prefix client run web', 'npm run web --prefix=client -- --prefix x')), []);
  // npm does not use the scripts of the root here.
  assert.deepEqual(linesOf(block('npm --prefix client run dev')), [2]);
  assert.deepEqual(linesOf('Run `npm --prefix client run missing`.'), [1]);
});

test('finds where the folder of npm --prefix starts', () => {
  const files = { 'client/admin/package.json': '{"scripts":{"admin":"x"}}' };
  assert.deepEqual(linesOf(block('cd client', 'npm --prefix admin run admin', 'npm --prefix admin run missing'), {}, files), [4]);
  const guide = (text) => check('docs/guide.md', project({ ...base, 'docs/guide.md': text })).map((p) => p.line);
  assert.deepEqual(guide(block('npm --prefix client run web', 'npm --prefix ../client run web', 'npm --prefix ../client run missing')), [4]);
});

test('reports the letter case of the folder of npm --prefix', () => {
  const files = { 'apps/web/package.json': '{"scripts":{"build":"x"}}' };
  const messages = (text, document = 'README.md', more = {}) =>
    check(document, project({ ...base, ...files, ...more, [document]: text })).map((p) => p.message);
  const expected = 'folder "apps/Web" not found (did you mean "apps/web"?)';
  assert.deepEqual(messages(block('npm --prefix apps/Web run build')), [expected]);
  assert.deepEqual(messages('Run `npm run build --prefix=apps/Web`.'), [expected]);
  assert.deepEqual(messages(block('npm --prefix ./Apps/web/ run build')), ['folder "./Apps/web/" not found (did you mean "./apps/web"?)']);
  assert.deepEqual(messages(block('npm --prefix ../Client run web'), 'docs/guide.md'), ['folder "../Client" not found (did you mean "../client"?)']);
  assert.deepEqual(messages(block('cd apps', 'npm --prefix Web run build')), ['folder "Web" not found (did you mean "web"?)']);

  // Another folder with this name does not matter without a package.json, or when it is written the same way.
  assert.deepEqual(messages(block('npm --prefix Web run build'), 'apps/README.md', { 'web/a.js': '' }), ['folder "Web" not found (did you mean "web"?)']);
  assert.deepEqual(messages(block('npm --prefix Web run build'), 'apps/README.md', { 'web/package.json': '{}' }), ['folder "Web" not found (did you mean "web"?)']);

  // Any other folder may belong to the reader's project.
  assert.deepEqual(messages(block('npm --prefix apps/website run build', 'npm --prefix Docs run build', 'npm --prefix CLIENT run web')), []);
  // Both exist, or it is not clear which one is meant.
  assert.deepEqual(messages(block('npm --prefix apps/Web run build'), 'README.md', { 'apps/Web/a.js': '' }), []);
  assert.deepEqual(messages(block('npm --prefix apps/Web run build'), 'README.md', { 'apps/WEB/package.json': '{}' }), []);
  // The reader makes this folder, or Git ignores it.
  assert.deepEqual(messages(block('git clone https://x.y/a/Client', 'npm --prefix Client run web')), []);
  assert.deepEqual(messages(block('npm create vite@latest Client', 'npm --prefix Client run dev')), []);
  assert.deepEqual(messages(block('npm --prefix Client run web'), 'README.md', { '.gitignore': 'Client/' }), []);
});

test('only a command that makes the folder hides its letter case', () => {
  const problems = (first) => linesOf(block(first, 'npm --prefix Client run web'));
  assert.deepEqual(problems('npx --prefix Client playwright install'), [3]);
  assert.deepEqual(problems('npx pnpm --dir Client install'), [3]);
  assert.deepEqual(problems('git clone https://x.y/a/ClientTools'), [3]);
  assert.deepEqual(problems('git clone https://x.y/a/Client.git'), []);
  assert.deepEqual(problems('mkdir -p apps "Client"'), []);
  assert.deepEqual(problems('npx create-react-app Client'), []);
});

test('skips a script name in capital letters, which is to be replaced', () => {
  assert.deepEqual(linesOf(block('npm --prefix client run NAME', 'npm run YOUR_SCRIPT', 'npm run Name')), [4]);
});

test('npm --prefix . is about the folder where the reader is', () => {
  assert.deepEqual(linesOf('Run it from client as `npm run web --prefix .`.'), []);
  assert.deepEqual(linesOf(block('cd client', 'npm --prefix ./ run web', 'npm --prefix . run missing')), [4]);
  assert.deepEqual(linesOf(block('npm --prefix . run missing')), [2]);
});

test('skips the result of a command that was run at another time', () => {
  assert.deepEqual(linesOf('| `npm run no` | Passed |\n- `npm run no`: ✅ PASS, exit 0\n- `npm run no` passed.\n- Passed: `npm run no`\n| `npm run no` | **PASS** (0) |'), []);
  assert.deepEqual(linesOf('`npm run no` must pass.\n`npm run no` | Passes the options\nMake sure `npm run no` passes.\n| `npm run no` | Failed |\nThe options passed to `npm run no`'), [1, 2, 3, 4, 5]);
});

test('skips npm --prefix when the folder or the script is not certain', () => {
  assert.deepEqual(linesOf(block('npm --prefix app run x', 'npm --prefix docs run x', 'npm --prefix ../client run x', 'npm --prefix <folder> run x', 'npm --prefix $DIR run x', 'npm run x --prefix')), []);
  assert.deepEqual(linesOf(block('npm --prefix client run x --if-present', 'npm --prefix client install', 'npm --prefix client run x -w y')), []);
  assert.deepEqual(linesOf(block('npm --prefix client run start'), {}, { 'client/server.js': '' }), []);
  const other = '{"scripts":{"y":"x"}}';
  assert.deepEqual(linesOf(block('npm --prefix dist run x', 'npm --prefix my-template run x', 'npm --prefix broken run x'), {}, { 'broken/package.json': '{{ name }}', 'dist/package.json': other, 'my-template/package.json': other }), []);
  assert.deepEqual(linesOf(block('npm --prefix lib run x', 'npm --prefix out run x'), {}, { 'lib/package.json': other, 'out/package.json': other, '.gitmodules': 'path = lib', '.gitignore': 'out/' }), []);
});

test('leaves options after -- to the script', () => {
  assert.deepEqual(linesOf(block('npm run missing -- --prefix x')), [2]);
});

test('skips blocks that are not shell code', () => {
  assert.deepEqual(linesOf('```js\nnpm run missing\n```\n\n```text\nnpm run missing\n```'), []);
});

test('follows cd', () => {
  assert.deepEqual(linesOf(block('cd client', 'npm run web', 'cd ..', 'npm run web')), [5]);
  assert.deepEqual(linesOf(block('git clone x', 'cd my-project', 'npm run dev')), []);
});

test('does not take names inherited from Object for scripts', () => {
  assert.deepEqual(linesOf(block('npm run constructor')), [2]);
});

test('reports broken links and images', () => {
  assert.deepEqual(linesOf('[a](missing.md)\n![b](docs/b.png)\n<img src="c.png">\n[d]: d.md'), [1, 2, 3, 4]);
  assert.deepEqual(linesOf('[![badge](https://x.y/b.svg)](missing.md)'), [1]);
});

test('accepts valid links, external links and anchors', () => {
  assert.deepEqual(linesOf('[a](docs/guide.md#x "title") [b](/src) [c](https://x.y) [d](#z) [e](mailto:a@b.c) [f](../../issues) [g](docs/my%20image%20(1).png)'), []);
});

test('reports a path in backticks only if it looks like a project file', () => {
  assert.deepEqual(linesOf('`src/missing.js`'), [1]);
  assert.deepEqual(linesOf('`src/index.js` `and/or` `application/json` `package.json` `github.com/a/b.git` `src/*.js`'), []);
  assert.deepEqual(linesOf('`dist/a.js` `output/a.js`', {}, { '.gitignore': 'output/\n' }), []);
});

test('skips HTML comments and keeps line numbers right', () => {
  assert.deepEqual(linesOf('<!--\n[a](missing.md)\n-->\n[b](missing.md)'), [4]);
});

test('resolves paths from the folder of the document', () => {
  const p = project({ ...base, 'docs/guide.md': '[a](../src/index.js) [b](src/index.js) `src/index.js`\n`npm run dev`' });
  assert.deepEqual(check('docs/guide.md', p).map((x) => x.message), ['file "src/index.js" not found (did you mean "../src/index.js"?)']);
});

test('ignore option', () => {
  assert.deepEqual(linesOf('`npm run missing` [a](missing.md)', { ignore: ['missing', 'missing.md'] }), []);
});

// False alarms found on Express, Vite and Prettier.
const linesInDocs = (text) =>
  check('docs/page.md', project({ ...base, 'docs/page.md': text })).map((p) => p.line);

test('skips Vue attributes, which hold code', () => {
  assert.deepEqual(linesOf('<a :href="dep.url"> <img v-bind:src="a.b">'), []);
});

test('judges `/page` links only in a README or at the root', () => {
  assert.deepEqual(linesInDocs('[a](/team)'), []);
  assert.deepEqual(linesOf('[a](/team)'), [1]);
});

test('accepts site links to a Markdown page', () => {
  assert.deepEqual(linesInDocs('[a](./guide) [b](guide.html)\n[c](./missing)'), [2]);
});

test('skips a path in backticks whose first folder is unknown', () => {
  assert.deepEqual(linesOf('`plugins/a.js` `./views/a.jade`\n`./src/missing.js`'), [2]);
});

test('checks pnpm and yarn, with or without run', () => {
  assert.deepEqual(linesOf(block('pnpm run missing', 'yarn run missing', 'pnpm build', 'yarn build', 'yarn lint:missing')), [2, 3, 4, 5, 6]);
  assert.deepEqual(linesOf(block('pnpm run dev', 'yarn run dev', 'pnpm dev', 'yarn dev --filter x', 'pnpm --silent dev', 'yarn test:unit')), []);
  const p = project({ ...base, 'README.md': '`yarn build` `pnpm run build`' });
  assert.deepEqual(check('README.md', p).map((x) => x.message.split(' (')[0]), [
    'command "yarn build" does not exist',
    'command "pnpm run build" does not exist',
  ]);
});

test('skips built-in commands and installed programs', () => {
  assert.deepEqual(linesOf(block('yarn', 'pnpm install', 'yarn add -D build', 'yarn lefthook install', 'pnpm exec build', 'yarn workspace client build', 'npm install -g pnpm')), []);
  assert.deepEqual(linesOf(block('pnpm --filter client run missing', 'pnpm -r build', 'yarn --cwd client build', 'yarn run <script>')), []);
});

test('accepts a program from a dependency, except with pnpm run', () => {
  const manifest = { 'package.json': '{"devDependencies":{"serve":"1"}}' };
  assert.deepEqual(linesOf(block('yarn serve', 'yarn run serve', 'pnpm serve', 'pnpm run serve'), {}, manifest), [5]);
});

test('lets yarn find scripts with a colon in any workspace', () => {
  const manifest = { 'package.json': '{"workspaces":["client"]}' };
  assert.deepEqual(linesOf(block('yarn web:dev', 'yarn build', 'pnpm web:dev'), {}, manifest), [3, 4]);
});

test('lets subproject docs mention a script from the root', () => {
  const p = project({ ...base, 'client/README.md': block('npm run web', 'npm run dev', 'npm run missing') });
  assert.deepEqual(check('client/README.md', p).map((x) => x.line), [4]);
  assert.deepEqual(linesOf(block('cd client', 'npm run dev')), [3]);
});

test('treats cd to an unknown folder as the project root', () => {
  const p = project({ ...base, 'docs/guide.md': block('git clone x', 'cd my-project', 'npm run dev', 'cd client', 'npm run web', 'npm run dev') });
  assert.deepEqual(check('docs/guide.md', p).map((x) => x.line), [7]);
});

test('HTML comments: only real ones hide text', () => {
  assert.deepEqual(linesOf('a <!-- `npm run no` --> `npm run no`\n<!--\n`npm run no`\n--> `npm run no`'), [1, 4]);
  assert.deepEqual(linesOf('Write `<!-- x` here.\n`npm run no`\n`-->`'), [2]);
  assert.deepEqual(linesOf(block('echo "<!-- x"', 'npm run no')), [3]);
  assert.deepEqual(linesOf('An open <!-- mark\n`npm run no`'), [2]);
});

test('a project made by a generator is not this one', () => {
  assert.deepEqual(linesOf(block('npx sv create my-app', 'cd my-app', 'npm run no')), []);
  assert.deepEqual(linesOf(block('git clone x', 'cd my-app', 'npm run no')), [4]);
});

test('accepts a script from a folder named in the same sentence', () => {
  assert.deepEqual(linesOf('Run `npm run web` in `client`.'), []);
  assert.deepEqual(linesOf('Run `npm run no` in `client`.'), [1]);
});

test('reads a package.json with an invisible mark, or without an object', () => {
  assert.deepEqual(linesOf('`npm run dev`', {}, { 'package.json': '\ufeff{"scripts":{"dev":"x"}}' }), []);
  assert.deepEqual(linesOf('`npm run dev`', {}, { 'package.json': 'null' }), [1]);
});

test('versions are not files', () => {
  assert.deepEqual(linesOf('Tags such as `src/v1.x.x` or `src/v2.x`.'), []);
});

test('stays fast on extreme lines', () => {
  const start = performance.now();
  for (const text of ['`a ', '`npm run no` ', '<!-- ', '<!-- --> ', '` <!-- ']) linesOf(text.repeat(20_000));
  assert.ok(performance.now() - start < 5000);
});

test('after an empty line or `cd x && command`, the reader may be back at the root', () => {
  assert.deepEqual(linesOf(block('cd client && npm run web', 'npm run dev')), []);
  assert.deepEqual(linesOf(block('cd client', 'npm run web', '', 'npm run dev')), []);
  assert.deepEqual(linesOf(block('cd client && npm run web', '', 'npm run web', 'npm run no')), [5]);
  assert.deepEqual(linesOf(block('git clone x && cd x', 'npm run no')), [3]);
});

test('accepts a script from a folder named in the same section', () => {
  assert.deepEqual(linesOf('Use `npm run web` in\n`client/` first.'), []);
  assert.deepEqual(linesOf(`Go to \`client\`:\n\n${block('npm run web', 'npm run no')}`), [5]);
  assert.deepEqual(linesOf('# A\nSee `client`.\n# B\n`npm run web`'), [4]);
  assert.deepEqual(linesOf('`npm run no` in `tpl`', {}, { 'tpl/package.json': '{{ name }}' }), [1]);
  // Even when the root has no package.json.
  const files = { 'site/package.json': '{"scripts":{"build":"x"}}', 'README.md': '`npm run build` in `site/`, `npm run no`' };
  assert.deepEqual(check('README.md', project(files)).map((p) => p.message), ['command "npm run no" is mentioned, but there is no package.json']);
});

test('skips files ignored by Git', () => {
  const ignored = (rules, path, files = {}) => !linesOf(`[a](${path})`, {}, { '.gitignore': rules, ...files }).length;
  assert.ok(ignored('*.keys', 'src/api.keys'));
  assert.ok(ignored('/src/local.json', 'src/local.json'));
  assert.ok(ignored('src/**/out', 'src/a/b/out/c.js'));
  assert.ok(ignored('out/', 'src/out'));
  assert.ok(ignored('log[0-9].t?t', 'src/log1.txt'));
  assert.ok(ignored('', 'src/a.key', { 'src/.gitignore': '*.key' }));
  assert.ok(ignored('', 'src/a.key', { 'src/.gitignore': '*\n!.gitignore' }));
  assert.ok(!ignored('*.keys', 'src/api.key'));
  assert.ok(!ignored('/local.json', 'src/local.json'));
  assert.ok(!ignored('*.md\n!guide.md', 'src/guide.md'));
  assert.ok(!ignored('# src\n*\n/*\n!src/', 'src/a.js'));
});

test('skips submodules, whose files live elsewhere', () => {
  const files = { '.gitmodules': '[submodule "lib"]\n\tpath = libs/lib\n\turl = x\n', 'libs/a.js': '' };
  assert.deepEqual(linesOf('[a](libs/lib/a.md) `libs/lib/a.js`\n[b](libs/library.md)', {}, files), [2]);
  const p = project({ ...files, 'README.md': '`npm run dev`' });
  assert.deepEqual(check('README.md', p), []);
});

test('skips names to replace', () => {
  assert.deepEqual(linesOf('`docs/vX.Y.Z.md` `docs/RFC-NNNN-title.md` `docs/YYYY-MM-DD.md` `docs/your-app/a.md` `docs/.../a.md`'), []);
  assert.deepEqual(linesOf('`docs/ANNN.md`\n`docs/yours.md`'), [1, 2]);
});

test('text in parentheses is not always a link', () => {
  assert.deepEqual(linesOf('[a](Use `x` instead) [b](git clone x) [c]({{< ref "x" >}})\n[1]: One of `x` or `y`.'), []);
  assert.deepEqual(linesOf('[a](no.md "Title")\n[b]( no.md )\n[c](<no no.md>)\n[d]: <no.md> "Title"'), [1, 2, 3, 4]);
});

test('ignore rules with many wildcards do not freeze the check', () => {
  const start = performance.now();
  const files = { '.gitignore': `${'*a'.repeat(2000)}b\n${'**/a/'.repeat(500)}b` };
  linesOf(`[x](${'a'.repeat(5000)}) [y](${'a/'.repeat(100)}c)`, {}, files);
  assert.ok(performance.now() - start < 5000);
});

test('a path in backticks may start from any folder above the document', () => {
  const p = project({ 'app/api/admin/a.md': '`utils/a.js`\n`utils/no.js`\n[b](utils/a.js)', 'app/api/utils/a.js': '', 'utils/x.js': '' });
  assert.deepEqual(check('app/api/admin/a.md', p).map((x) => x.line), [2, 3]);
});

test('skips code in the text of a link, and files the reader has to create', () => {
  assert.deepEqual(linesOf('[Other `src/no.js` file](https://x.y) `src/no.js`\n[a] `src/no.js` [b](https://x.y)'), [1, 2]);
  assert.deepEqual(linesOf('[Other `src/no.js` file](https://x.y)'), []);
  assert.deepEqual(linesOf('Create `src/a.js`. Add a new file `src/b.js`. Create a page at `docs/c.md`. Copy it into your `docs/d.md`.'), []);
  assert.deepEqual(linesOf('Create a call in `src/no.js`\nCreate it, then see `src/no.js`\n[Create](src/no.js)'), [1, 2, 3]);
});

test('without a package.json at the root, a script may come from another folder', () => {
  const files = { 'site/package.json': '{"scripts":{"build":"x"}}', 'README.md': '`npm run build`\n`npm run no`' };
  assert.deepEqual(check('README.md', project(files)).map((p) => p.line), [2]);
});

// False alarms found on n8n, Backstage, Medusa and other large projects.
test('a path in backticks may start from another folder that the section names', () => {
  const files = { 'client/src/routes.ts': '', 'src/a.js': '' };
  assert.deepEqual(linesOf('The client package reads\n`src/routes.ts`.', {}, files), []);
  assert.deepEqual(linesOf('# Client\n# Other\nSee `src/routes.ts`.', {}, files), [3]);
  assert.deepEqual(linesOf('The client package reads `src/no.ts` and [this](src/routes.ts).', {}, files), [1, 1]);
  // Found in too many folders to tell which one is meant.
  const common = Object.fromEntries(['client', 'b', 'c', 'd'].map((f) => [`${f}/src/main.ts`, '']));
  assert.deepEqual(linesOf('The client starts, see `src/main.ts`.', {}, common), [1]);
});

test('a path in backticks may be a file that a template gives to the reader', () => {
  const files = { 'cli/templates/app/src/routes.ts': '', 'cli/templates/app/README.md': 'See `src/routes.ts`, `src/no.ts`.' };
  assert.deepEqual(linesOf('Open `src/routes.ts`.\nOpen `src/no.ts`.', {}, files), [2]);
  // The docs of a template are about their own files.
  const p = project({ ...files, 'cli/templates/b/src/a.ts': '', 'cli/templates/b/README.md': 'See `src/routes.ts`.' });
  assert.deepEqual(check('cli/templates/b/README.md', p).map((x) => x.line), [1]);
});

test('skips files of the reader and examples', () => {
  assert.deepEqual(linesOf('In your `src/no.js`. In your plugin\'s `src/no.js`. A helper (e.g. `src/no.js`). For example `src/no.js`.'), []);
  assert.deepEqual(linesOf('Create a file called `src/no.js`.\nCreate a file\nnamed `src/no.js`.'), []);
  assert.deepEqual(linesOf('Your app reads `src/no.js`.\nOur `src/no.js` is an example.\nAdd to `src/no.js`.'), [1, 2, 3]);
});

test('skips what the text itself says is missing', () => {
  assert.deepEqual(linesOf('It replaces `npm run no`; this one replaces\n`npm run old`. There is no `src/no.js`.'), []);
  assert.deepEqual(linesOf('`src/no.js`, which is gone. The `npm run no` script was removed. `src/no.js` no longer exists. `src/no.js` doesn\'t exist.'), []);
  assert.deepEqual(linesOf('Replace the text in `src/no.js`.\n`npm run no` is faster.\nThere is no need for `npm run no`.\nRemove `src/no.js`.'), [1, 2, 3, 4]);
});

test('skips commands that must not be run', () => {
  assert.deepEqual(linesOf('You MUST NOT run builds with `npm run no`, `npm run no2`. Never use `npm run no`.'), []);
  assert.deepEqual(linesOf('Do not run it. Use `npm run no`.\nNever edit `src/no.js`.'), [1, 2]);
});

test('skips GitHub pages and shortened paths', () => {
  const p = project({ ...base, 'docs/page.md': '[a](../blob/main/no.md) `src/...js`\n[c](../blobs/no.md)' });
  assert.deepEqual(check('docs/page.md', p).map((x) => x.line), [2]);
  // A web address with extra parentheses is a broken link.
  assert.deepEqual(linesOf('[a]: (https://x.y/no.md)'), [1]);
});

// False alarms found by running the tool again on 188 projects.
test('skips files that a program makes, or that may not be there', () => {
  assert.deepEqual(linesOf('It writes `src/a.json`. The report is saved to `src/b.json`. Copy `src/index.js` to `src/c.js`.'), []);
  assert.deepEqual(linesOf('`src/a.json` is generated by a script. Check if `src/b.json` exists.'), []);
  // The text may name them again.
  assert.deepEqual(linesOf('It writes `src/a.json`.\n\nThen read `src/a.json`, not `src/no.json`.'), [3]);
  assert.deepEqual(linesOf('Write tests in `src/no.js`.\nIt is generated from `src/no2.js`.\nCopy `src/no3.js` to `src/a.js`.'), [1, 2, 3]);
});

test('skips files marked as deleted in a table or crossed out', () => {
  assert.deepEqual(linesOf('| `src/a.js` (old) | Deleted |\n- ~~`src/b.js`~~ not needed\n| `src/no.js` | Kept |'), [3]);
});

test('skips files of another project named after the path', () => {
  assert.deepEqual(linesOf('Edit `src/a.js` in your app. See `src/b.js` in the backend repository.'), []);
  assert.deepEqual(linesOf('See `src/a.js` in this repository.\nSee `src/b.js` in the main repository.'), [1, 2]);
});

test('skips links that a site generator replaces, but not others', () => {
  assert.deepEqual(linesOf('<a href="{{ site.url }}">a</a> [b]({% url %}) ![c](@site/static/c.png)\n[d](site/no.png)'), [2]);
  const p = project({ ...base, 'docs/conf.py': '', 'docs/a/page.md': '[a](some-label)\n[b](no.md)', 'b.md': '[a](some-label)' });
  assert.deepEqual(check('docs/a/page.md', p).map((x) => x.line), [2]);
  assert.deepEqual(check('b.md', p).map((x) => x.line), [1]);
});

test('skips names of code and of Git, and more names to replace', () => {
  assert.deepEqual(linesOf('`src/tools.Run` and `.git/config.json`\n`src/no.R`', {}, { 'src/tools/a.go': '' }), [2]);
  assert.deepEqual(linesOf('`src/PLUGIN_NAME.js` `src/1.MINOR.md` `src/vYYYY_MM.js`\n`src/NAMES.js` `src/MY_FILE.js`'), [2, 2]);
});

test('settings are not HTML', () => {
  assert.deepEqual(linesOf("  src = 'no.png'\n<img src='no.png'>"), [2]);
});

test('reads code blocks made with four spaces', () => {
  assert.deepEqual(linesOf('Run:\n\n    npm run dev\n    npm run no\n\n    npm run no2\n\nThen [a](no.md).'), [4, 6, 8]);
  assert.deepEqual(linesOf('Code:\n\n    f := g[T](x)\n\tcd client\n    npm run web'), []);
  // In a list or a paragraph, the same spaces do not make a code block.
  assert.deepEqual(linesOf('- a\n\n    [b](no.md)\n\ntext\n    [c](no.md)'), [3, 6]);
});

test('the docs of a template are about the project that it creates', () => {
  const p = project({ ...base, 'cli/template/README.md': '`npm run no`', 'cli/README.md': '`npm run no`' });
  assert.deepEqual(check('cli/template/README.md', p), []);
  assert.equal(check('cli/README.md', p).length, 1);
});

test('accepts a script from the folder that the sentence names', () => {
  const files = { 'sites/website/package.json': '{"scripts":{"start":"x"}}' };
  assert.deepEqual(linesOf('Run `npm run start` in the website directory.\n\nIn the website folder, run:\n' + block('npm run start'), {}, files), []);
  assert.deepEqual(linesOf('Our website is nice. Use `npm run start`.\nRun `npm run no` in the website directory.', {}, files), [1, 2]);
});

test('without any package.json, only trusts the docs at the root', () => {
  const p = project({ 'README.md': '`npm run no`', 'docs/a.md': '`npm run no`' });
  assert.equal(check('README.md', p).length, 1);
  assert.deepEqual(check('docs/a.md', p), []);
});

// Found by trying the action with difficult documents.
test('checks a path followed by line numbers', () => {
  assert.deepEqual(linesOf('`src/index.js:42` `src/index.js#L4-L9`\n`src/no.js:42`\n`src/no.js:4-9`\n`src/no.js#L42`'), [2, 3, 4]);
});

test('follows cd in a subshell, with pushd, or with spaces in the name', () => {
  assert.deepEqual(linesOf(block('(cd client && npm run web)')), []);
  assert.deepEqual(linesOf(block('pushd client', 'npm run web', 'popd', 'npm run dev', 'npm run no')), [6]);
  assert.deepEqual(linesOf(block('cd "my app"', 'npm run up'), {}, { 'my app/package.json': '{"scripts":{"up":"x"}}' }), []);
});

test('a cd may last until the next block of the section', () => {
  const next = `Then:\n${block('npm run web')}`;
  assert.deepEqual(linesOf(`${block('cd client')}\n${next}`), []);
  assert.deepEqual(linesOf('Go to `cd client`, then `npm run web`.'), []);
  assert.deepEqual(linesOf(`${block('cd client')}\n# Other\n${next}`), [7]);
  assert.deepEqual(linesOf(`${block('cd client && npm run web')}\n${next}`), [6]);
});

test('skips commands that run elsewhere or are only shown', () => {
  assert.deepEqual(linesOf(block('docker compose exec web npm run no', 'ssh host "cd /app && npm run no"', 'echo "npm run no"')), []);
  assert.deepEqual(linesOf(block('docker compose up -d && npm run no')), [2]);
});

test('skips two scripts written as one, and the old yarn check', () => {
  assert.deepEqual(linesOf('`npm run dev/test:unit` `yarn check`\n`npm run no/nope`\n`yarn run check`'), [2, 3]);
});

test('reads escaped characters in links, and srcset', () => {
  const files = { 'docs/my_file.md': '', 'docs/a&b.md': '' };
  assert.deepEqual(linesOf('[a](docs/my\\_file.md) [b](docs/a&amp;b.md)\n[c](docs/no\\_file.md)', {}, files), [2]);
  assert.deepEqual(linesOf('<source srcset="src/index.js 1x, https://x.y/w_1,h_2/a.png 2x">\n<source srcset="src/index.js, no.png 2x">'), [2]);
});

test('skips one-word links in the pages of a site, but not in a README', () => {
  const p = project({ ...base, 'docs/a.md': '[a](glossary)\n[b](LICENSE)', 'docs/README.md': '[a](glossary)' });
  assert.deepEqual(check('docs/a.md', p).map((x) => x.line), [2]);
  assert.deepEqual(check('docs/README.md', p).map((x) => x.line), [1]);
});

test('ignores an item written in full', () => {
  assert.deepEqual(linesOf('`npm run no` [a](docs/no.md)\n`npm run other`', { ignore: ['npm run no', './docs/no.md'] }), [2]);
});

// Found by training on 50 more projects.
test('a verb is about every item of a list', () => {
  assert.deepEqual(linesOf('Create `src/a.js`, `src/b.js` and `src/c.js`.\nThis writes `src/d.js` and `src/e.js`.\nWe removed `src/f.js` or `src/g.js`.'), []);
  assert.deepEqual(linesOf('See `src/index.js` and `src/no.js`.'), [1]);
  assert.deepEqual(linesOf('Add `src/index.js` and `src/no.js` to the list.'), [1]);
  assert.deepEqual(linesOf('Create or update `src/a.js`.\n\nCreate a new file, `src/b.js`:'), []);
});

test('skips files that the text says are not there, in other words', () => {
  assert.deepEqual(linesOf('It _does not_ include a `src/a.js` file.\n\nFormerly `src/b.js`.\n\nDeleting `src/c.js` is fine.\n\n(`src/d.js` deleted, for now)\n\n`src/e.js` and `src/f.js` are removed.'), []);
  assert.deepEqual(linesOf('There is deliberately **no `npm run ci`**.\n\nIt does not use `src/no.js`.'), [3]);
});

test('skips examples and files of the original project', () => {
  assert.deepEqual(linesOf('**Examples:** `src/logo.png` for icons, `src/font.ttf` for fonts\n\nSee upstream\'s `src/a.js`.'), []);
  assert.deepEqual(linesOf('These examples use `src/no.js`.'), [1]);
});

test('skips more names to replace', () => {
  assert.deepEqual(linesOf('`src/foo.js` `src/foo/bar.js` `docs/my-project/plan.md` `docs/vN-to-vM.md`'), []);
  assert.deepEqual(linesOf('`src/food.js`\n`docs/my-projects.md`\n`src/bar-chart.js`'), [1, 2, 3]);
});

test('skips changesets, which each release deletes', () => {
  const files = { '.changeset/config.json': '' };
  assert.deepEqual(linesOf('`.changeset/red-dogs-run.md`\n[a](.changeset/README.md)', {}, files), [2]);
});

test('skips the addresses of other pages of a site', () => {
  const p = (start) => project({ ...base, 'docs/react/a.md': `${start}[a](../examples/basic)\n[b](../../src/no)\n[c](../examples/no.md)` });
  assert.deepEqual(check('docs/react/a.md', p('---\ntitle: A\n---\n')).map((x) => x.line), [5, 6]);
  assert.deepEqual(check('docs/react/a.md', p('')).map((x) => x.line), [1, 2, 3]);
});

test('finds a script in a folder that the text does not name', () => {
  assert.deepEqual(linesOf('Change into its directory and run `npm run web`.\n\nUse `npm run web` in the package folder.'), []);
  assert.deepEqual(linesOf('Change into its directory and run `npm run no`.\n\nUse `npm run web`.'), [1, 3]);
  const p = project({ ...base, 'app/package.json': '{}', 'app/README.md': 'Go into the directory and run `npm run web`.' });
  assert.equal(check('app/README.md', p).length, 1);
});

test('suggests where a missing file may be', () => {
  const messages = (document, text, files) => check(document, project({ ...base, ...files, [document]: text }))
    .map((p) => p.message.match(/ not found(?: \(did you mean "(.*)"\?\))?$/)[1]);
  const files = { 'src/new/run.js': '', 'src/util.ts': '', 'CONTRIBUTING.md': '', 'a/x/helper.js': '', 'b/y/helper.js': '', 'pkg/src/tool.js': '' };
  // Moved, with another extension, or with other capital letters.
  assert.deepEqual(messages('README.md', '`src/run.js` `src/util.js` [a](docs/Guide.md)', files), ['src/new/run.js', 'src/util.ts', 'docs/guide.md']);
  // Written the way the document would.
  assert.deepEqual(messages('pkg/README.md', '[a](./CONTRIBUTING.md) [b](/docs/run.js) `src/old/tool.js`', { ...files, 'pkg/package.json': '{}' }),
    ['pkg/src/tool.js', '../CONTRIBUTING.md', '/src/new/run.js']);
  assert.deepEqual(messages('pkg/README.md', '`lib/old/tool.js`', { 'pkg/lib/new/tool.js': '' }), ['lib/new/tool.js']);
  // Several files with this name: the path that looks the most like the old one, or nothing.
  assert.deepEqual(messages('README.md', '`src/helper.js` `src/y/helper.js`', files), [undefined, 'b/y/helper.js']);
  // Names that many folders have need more than the name.
  assert.deepEqual(messages('README.md', '[a](docs/index.js) [b](docs/new) [c](lib/new/index.js)', { 'src/new/index.js': '' }), [undefined, undefined, 'src/new/index.js']);
  assert.deepEqual(messages('README.md', '`src/old/types.js` `src/only.js` `src/data.js`', { 'other/src/types.js': '', 'test/fixtures/only.js': '', 'src/data.css': '', 'src/data/a.js': '' }), [undefined, undefined, undefined]);
});

test('an ignored folder does not hide the files with a similar name', () => {
  const files = { '.gitignore': 'build*/\npkg/*/*/\n', 'docs/a.md': '', 'pkg/a/b.js': '' };
  assert.deepEqual(linesOf('[a](docs/building.md)\n\n[b](pkg/a/c.js)', {}, files), [1, 3]);
  assert.deepEqual(linesOf('[a](docs/build-x) [b](docs/build-x/a.md) [c](pkg/a/new/c.js)', {}, files), []);
  // `!*/` keeps every folder, even one that another rule ignores.
  assert.deepEqual(linesOf('[a](lib/tool/b.md) [b](lib/tool)', {}, { '.gitignore': 'tool\n!*/\n', 'lib/tool/a.md': '' }), [1]);
});

// Found by training on 118 more projects.
test('skips the addresses of pages, as many sites write them', () => {
  const files = { 'docs/set-up/install.md': '', 'docs/tutorials/1_first.ipynb': '', 'docs/clients/index.md': '' };
  const links = (document, text) => check(document, project({ ...base, ...files, [document]: text })).map((p) => p.line);
  // docs/set-up/docker.md becomes docs/set-up/docker/, so `../install/` is the page next to it.
  assert.deepEqual(links('docs/set-up/docker.md', '[a](../install/) [b](../install#x) [c](../../clients/)\n\n[d](../missing/)'), [3]);
  assert.deepEqual(links('docs/README.md', '[a](tutorials/1_first)\n\n[b](tutorials/2_second)'), [3]);
  assert.deepEqual(links('README.md', '[a](./button?tab=api) [b](docs/no.md?raw=true)\n\n[c](./button)'), [1, 3]);
});

test('skips links that are not about files', () => {
  assert.deepEqual(linesOf('| calls [name](a,b) |'), []);
  const docs = (text) => check('docs/Api.md', project({ ...base, 'docs/Api.md': text })).length;
  assert.equal(docs('[[Back to Model list]](no/README.md#documentation-for-models) [[Back to README]](no/README.md)'), 0);
  assert.equal(docs('[Back to README](no/README.md)'), 1);
});

test('finds the images that Hugo keeps in static/', () => {
  const p = project({ 'content/posts/a.md': '![x](a.png)\n\n![y](b.png)', 'static/posts/a.png': '' });
  assert.deepEqual(check('content/posts/a.md', p).map((x) => x.line), [3]);
});

test('only checks the links in the docs of older versions', () => {
  const text = '`src/gone.js` and `npm run gone`\n\n[a](gone.md)';
  assert.deepEqual(check('docs/versioned_docs/version-1.0/a.md', project({ ...base, 'docs/versioned_docs/version-1.0/a.md': text })).map((x) => x.line), [3]);
});

test('knows more words for files to create, and for examples', () => {
  assert.deepEqual(linesOf('Create debug files like `src/debug.js`.\n\nAdd a new source file called `src/a.js`.\n\nCall the file `src/b.js`.\n\nTake it and copy it to `src/c.js`.'), []);
  assert.deepEqual(linesOf('`src/**.js` does not match `src/x/a.js`, but `src/*.js` matches `src/b.js`.\n\nIt must match `src/no.js`.\n\nFor `src/Foo.js`, add a test.'), [3]);
});

test('skips commands in a folder to choose, or in another project', () => {
  const files = { 'examples/a/package.json': '{}' };
  assert.deepEqual(linesOf(block('cd examples/<name>', 'npm run no'), {}, files), []);
  assert.deepEqual(linesOf(block('cd examples/path-to-example', 'npm run no'), {}, files), []);
  assert.deepEqual(linesOf(block('cd ../my-app && npm run no'), {}, files), []);
  // But a folder that does not exist, or the project itself, still counts.
  assert.deepEqual(linesOf(block('cd examples/old', 'npm run no'), {}, files), [3]);
  assert.deepEqual(linesOf(block('cd /path/to/your-project', 'npm run no'), {}, files), [3]);
  assert.deepEqual(linesOf(block('cd client', 'npm run no', 'cd ../examples/a', 'npm run no'), {}, files), [3, 5]);
});

test('finds the folder of a command in the link of a title', () => {
  const files = { 'web/package.json': '{"scripts":{"web":""}}' };
  assert.deepEqual(linesOf('### [The website](./web)\n\nRun `npm run web`.\n\n### Other\n\nRun `npm run web`.', {}, files), [7]);
});

test('skips the version that yarn prints', () => {
  assert.deepEqual(linesOf(block('yarn run v1.22.19', 'yarn run no')), [3]);
});

test('lists the folders of a project, without Git\'s own', () => {
  const folders = openProject(fileURLToPath(new URL('..', import.meta.url))).folders();
  assert.ok(folders.includes('src/tools') && folders.includes('.github/workflows'));
  assert.ok(!folders.some((f) => f === '' || /^(\.git|node_modules)(\/|$)/.test(f)));
});

test('a fence in a comment does not end a code block', () => {
  assert.deepEqual(linesOf('```js\n/**\n * ```\n */\n```\n\nnpm run missing, says the error.'), []);
});

const linesIn = (document, text, files = {}) =>
  check(document, project({ ...base, ...files, [document]: text })).map((p) => p.line);

test('plans, decisions and dated notes only have their links checked', () => {
  const text = '`src/no.js`\n[a](no.md)\n`npm run no`';
  for (const document of ['docs/plans/a.md', 'docs/adr/0001-a.md', 'docs/2026-02-14-a.md', 'ROADMAP.md', 'docs/a-plan.md',
    'docs/release-notes.md', 'docs/release-notes/v2.md', 'docs/work-archive.md', 'docs/backlog/a.md', 'docs/research/a.md',
    'specs/002-audio/tasks.md', 'docs/releases/v1.2.0.md', 'HANDOFF.md', 'docs/hand-offs/a.md', 'docs/backlog.md', 'tasks/done/a.md', 'tasks/finished_archived/a.md']) {
    assert.deepEqual(linesIn(document, text), [2], document);
  }
  for (const document of ['docs/planes.md', 'docs/planning.md', 'docs/releasing.md', 'RELEASES.md', 'docs/archives.md', 'docs/2026-a.md', 'specs/audio.md', 'docs/releases/v143-readiness.md', 'docs/releases/how-to.md', 'docs/issue-20261399.md', 'docs/a.md']) {
    assert.deepEqual(linesIn(document, text), [1, 2, 3], document);
  }
});

test('the reports and the notes of coding assistants only have their links checked', () => {
  const text = '- Ran `npm --prefix client run lint`\n[a](no.md)\n`npm run no`';
  for (const document of ['reports/a.md', 'docs/reports/ui/a.md', 'docs/v2/reports/a.md', '.planning/phases/a.md', '.superpowers/sdd/a.md']) {
    assert.deepEqual(linesIn(document, text), [2], document);
  }
  // How to make the reports, or a part of the program with this name.
  for (const document of ['reports/README.md', 'docs/reports/README.md', 'src/reports/guide.md', 'docs/reporting.md']) {
    assert.deepEqual(linesIn(document, text), [1, 2, 3], document);
  }
});

test('skips files that a list or a table plans to change', () => {
  assert.deepEqual(linesOf('- Delete `src/a.js`\n1. **Remove** `src/b.js`\n- Read `src/c.js`\n- Delete the cache with `src/d.js`'), [3, 4]);
  assert.deepEqual(linesOf('| `src/a.js` | NEW |\n| `src/b.js` | News |'), [2]);
  assert.deepEqual(linesOf('Add a new `src/a.js` here.\nUse it instead of `src/b.js`.\nThe `src/c.js` file.'), [3]);
});

test('skips the file that a code block shows', () => {
  const shown = (before, language) => linesOf(`${before}\`src/a.js\`:\n\n\`\`\`${language}\nx\n\`\`\``);
  assert.deepEqual(shown('', 'js'), []);
  // But not the end of a sentence, or a file that a command uses.
  assert.deepEqual(shown('Draw it with\n', 'js'), [2]);
  assert.deepEqual(shown('', 'bash'), [1]);
});

test('skips example names in a text, but not in a link', () => {
  assert.deepEqual(linesOf('`src/example.js` `src/my_plugin.py` `src/X.glsl` `docs/AGENT_TYPE.md`'), []);
  assert.deepEqual(linesOf('[a](src/example.js)\n`src/examples.js`\n`src/XY.glsl`'), [1, 2, 3]);
});

test('skips links to fill in, marks and optional files', () => {
  assert.deepEqual(linesOf('[Docs]([DOCS_URL])\n\n[#]: sh-start\n\nIf [notes.md](./notes.md) exists, read it.'), []);
  assert.deepEqual(linesOf('[a]: docs/no.md\n\nIf [notes.md](./notes.md) is long, skip it.'), [1, 3]);
});

test('skips a command given as an example', () => {
  assert.deepEqual(linesOf('Start your app (e.g. `npm run no`).\nThen `npm run no`.'), [2]);
});

test('finds the folder of a command in the words of a title', () => {
  const files = { 'admin-web/package.json': '{"scripts":{"lint":""}}' };
  assert.deepEqual(linesOf('### Admin (admin-web)\n\n`npm run lint`\n\n### Other\n\n`npm run lint`', {}, files), [7]);
});

test('starts `cd` from the folders above the document, except after a clone', () => {
  const files = { 'apps/one/web/package.json': '{"scripts":{"web":""}}' };
  assert.deepEqual(linesIn('apps/one/docs/a.md', block('cd web && npm run web'), files), []);
  const clone = block('git clone https://github.com/a/web', 'cd web', 'npm run dev');
  assert.deepEqual(linesIn('apps/one/docs/a.md', clone, files), []);
});

test('finds the pages of a site under other addresses', () => {
  const files = { 'docs/_server/a.md': '', 'docs/v4/README.md': '', 'docs/v4/start.md': '', 'lessons/a/limits.md': '' };
  assert.deepEqual(linesIn('docs/index.md', '[a](server/)\n[b](client/)', files), [2]);
  assert.deepEqual(linesIn('docs/README.md', '[a](v4/index.html)\n[b](/v4/start.html)\n[c](/v4/no.html)\n[d](/v4/start.md)', files), [3, 4]);
  assert.deepEqual(linesIn('lessons/b/sums.md', '[a](../limits/)\n[b](../a/no.md)\n[c](../LIMITS)', files), [2, 3]);
});

test('skips the files of an installed package', () => {
  assert.deepEqual(linesOf('Read `docs/README.md` inside that installed package.\nRead `docs/README.md` first.'), [2]);
});

test('stays fast with a very long path', () => {
  const p = openProject(fileURLToPath(new URL('..', import.meta.url)));
  const start = performance.now();
  assert.deepEqual(check('README.md', { ...p, read: () => `[a](${'a/'.repeat(1500)}b.js)` }), []);
  assert.ok(performance.now() - start < 2000);
});

test('skips the Markdown files that tests use as data', () => {
  const text = '[a](no.md)\n`src/no.js`';
  for (const document of ['tests/format/a.md', 'pkg/test/b.md', 'src/__tests__/c.md']) assert.deepEqual(linesIn(document, text), [], document);
  for (const document of ['tests/README.md', 'test/TESTING.md', 'tests/HOW_TO.md', 'docs/tests.md']) assert.deepEqual(linesIn(document, text), [1, 2], document);
});

test('skips a script that the document asks to add', () => {
  const run = 'Then `npm run codegen`.';
  assert.deepEqual(linesOf(`\`\`\`json\n"scripts": {\n  "codegen": "x"\n}\n\`\`\`\n\n${run}`), []);
  assert.deepEqual(linesIn('CLAUDE.md', `\`\`\`json\n"scripts": {\n  "codegen": "x"\n}\n\`\`\`\n\n${run}`), [7]);
  assert.deepEqual(linesOf(`\`\`\`sh\nnpm pkg set scripts.codegen="x"\n\`\`\`\n\n${run}`), []);
  assert.deepEqual(linesOf(`\`\`\`json\n"scripts": {\n  "other": "x"\n}\n\`\`\`\n\n${run}`), [7]);
});

test('skips targets that cannot be paths', () => {
  assert.deepEqual(linesOf('[_]: _\n\n[a](…)\n\n$[w^n](\\phi(w)^n)$\n\n[English](ENGLISH_VERSION_URL)'), []);
  assert.deepEqual(linesOf('[a](a)\n\n[b](é.md)'), [1, 3]);
});

test('finds pages written for each programming language, but not translations', () => {
  const files = { 'docs/setup-js.md': '', 'docs/setup-python.md': '', 'docs/intro.fr.md': '', 'docs/intro-guide.md': '' };
  assert.deepEqual(linesIn('docs/a.md', '[a](setup.md)\n[b](./setup)\n[c](intro.md)', files), [3]);
  assert.deepEqual(linesIn('README.fr.md', '[English](README.md)'), [1]);
});

test('skips links to pages that are still to write', () => {
  assert.deepEqual(linesOf('- TODO: [a](no.md)\n- [ ] **TODO** [b](no.md)\n- [c](no.md), see the TODO'), [3]);
});

test('skips files of another version or branch, and files that are gone', () => {
  assert.deepEqual(linesOf('From theirs, `src/a.js` @ 55be284.\n`src/b.js` on branch `next`.\nThis removes `src/c.js`.\n`src/d.js` is also gone.\nA project with no `src/e.js`.'), []);
  assert.deepEqual(linesOf('`src/a.js` @ home.\nWork with `src/b.js`.'), [1, 2]);
});

test('skips the files of GitHub Agentic Workflows, which are elsewhere', () => {
  const files = { '.github/workflows/a.yml': '' };
  assert.deepEqual(linesOf('`.github/aw/debug.md`\n`.github/workflows/no.yml`', {}, files), [2]);
});

test('looks for make targets in the folders above the document', () => {
  const files = { Makefile: 'all:\n', 'python/Makefile': 'sample:\n' };
  assert.deepEqual(linesIn('python/samples/a/README.md', block('make sample', 'make all', 'make gone'), files), [4]);
  assert.deepEqual(linesOf(block('make sample'), {}, files), [2]);
});

test('skips what is somewhere else, as in "`x` there"', () => {
  assert.deepEqual(linesOf('The app is in `tmp/app`, try `npm run gone` there.\n\nIn the site, `src/gone.js` there is the list.'), []);
  assert.deepEqual(linesOf('In `src/gone.js` there are two lists, and in `src/none.js` there is a name.'), [1, 1]);
});

test('skips files that are gone in bold, and those of the reader', () => {
  assert.deepEqual(linesOf('It names `src/a.js`, which **does not exist**.\n\n`src/b.js` is **removed**.\n\nYour own `src/c.js` stays.'), []);
  assert.deepEqual(linesOf('`src/a.js` is **required**.'), [1]);
});

test('skips the files that coding assistants read in any project', () => {
  const text = 'Copilot reads `.github/copilot-instructions.md` and `.github/instructions/a.instructions.md`.\n\nSee `.github/gone.md`.';
  const files = { '.github/a.md': '' };
  assert.deepEqual(linesOf(text, {}, files), [3]);
  assert.deepEqual(linesIn('CLAUDE.md', text, files), [1, 1, 3]); // it is about this project
});

test('skips the commands in the notes of a skill made for other projects', () => {
  const text = '`npm run build`\n\n[a](gone.md)';
  assert.deepEqual(linesIn('skills/deploy/references/a.md', text), [3]);
  assert.deepEqual(linesIn('skills/deploy/references/a.md', '`npm run cache:audit`'), [1]); // probably a script of this project
  for (const document of ['.claude/skills/deploy/references/a.md', 'skills/deploy/SKILL.md', 'docs/references/a.md']) assert.deepEqual(linesIn(document, text), [1, 3], document);
});

test('skips a link to fill in, such as release_url', () => {
  assert.deepEqual(linesOf('[a](my_release_url) [b](release_curl)'), [1]);
});

test('skips what GitHub does not show as a link, and links that a script completes', () => {
  assert.deepEqual(linesOf('[a](<ROOT>/a.md) [b](Docker.volume () to create one)'), []);
  assert.deepEqual(linesOf('[a]({root}a.md) ![b]({root}b.png)'), []);
  assert.deepEqual(linesOf('[a](<gone a.md>)\n[b](<gone.md> "title")\n[c](gone.md (title))\n[d](gone.md "a (b) c")'), [1, 2, 3, 4]);
});

// Found by training on commits that fix a README, a CLAUDE.md or an AGENTS.md.
const messagesIn = (document, text, files = {}) =>
  check(document, project({ '.git/HEAD': '', ...files, [document]: text })).map((p) => p.message);

test('reports links to the folder next to the repository', () => {
  const outside = 'is outside the repository, so this link does not work on GitHub';
  assert.deepEqual(messagesIn('README.md', '[a](../other/README.md) [b](/../releases)'), [`file "../other/README.md" ${outside}`, `file "/../releases" ${outside}`]);
  assert.deepEqual(messagesIn('app/README.md', '[a](../../docs/a.md)', { 'docs/a.md': '' }), [`file "../../docs/a.md" ${outside} (did you mean "../docs/a.md"?)`]);
});

test('accepts links that leave the repository but work on GitHub, or elsewhere', () => {
  assert.deepEqual(messagesIn('README.md', '[a](../../issues) [b](../../../other) [c](../main/a.md) [d](../v1.2/a.md) [e](../release-2/a.md) [f](../blob/x/a.md)'), []);
  assert.deepEqual(messagesIn('docs/guide.md', '[a](../../other/a.md)'), []);
  assert.deepEqual(messagesIn('template/README.md', '[a](../../other/a.md)'), []);
  assert.deepEqual(messagesIn('README.md', '[a](../other/a.md)', { 'mkdocs.yml': '' }).length, 1);
  assert.deepEqual(check('README.md', project({ 'README.md': '[a](../other/a.md)' })), []); // not a repository
});

test('reports links to a page that Git ignores, but not to generated pages', () => {
  const files = { '.gitignore': '/PLAN.md\n**/.claude/\ngenerated/\n*.key' };
  assert.deepEqual(messagesIn('README.md', '[a](PLAN.md) [b](.claude/a.md)', files), ['file "PLAN.md" not found (Git ignores it)', 'file ".claude/a.md" not found (Git ignores it)']);
  assert.deepEqual(messagesIn('README.md', '`./PLAN.md` [a](generated/a.md) [b](a.key)\n[c](PLAN.md) (local only)', files), []);
  assert.deepEqual(messagesIn('docs/guide.md', '[a](../PLAN.md)', files), []);
});

test('skips commands that the text announces for later, when there is no package.json', () => {
  const text = 'These commands work once the `scaffold` branch is merged.\n\nYou need Node.js.\n\n```bash\nnpm run dev\n```';
  assert.deepEqual(messagesIn('README.md', text), []);
  assert.equal(messagesIn('README.md', text, { 'package.json': '{}' }).length, 1);
  assert.equal(messagesIn('README.md', `${text}\n\n## Other\n\n\`npm run dev\``).length, 1);
});

test('does not take a sentence with an address for a command', () => {
  assert.deepEqual(linesOf(block('# Recommended use pnpm https://pnpm.io/installation', 'pnpm no:script')), [3]);
});

test('without a package.json at the root, a script may come from a deeper folder', () => {
  const files = { 'programs/vault/test/package.json': '{"scripts":{"test:all":"x"}}' };
  assert.deepEqual(messagesIn('README.md', '`npm run test:all`', files), []);
  assert.equal(messagesIn('README.md', '`npm run test:no`', files).length, 1);
});

test('skips the file that a program makes, when a setting chooses its place', () => {
  assert.deepEqual(linesOf('| `DB_PATH` | `src/app.db` |\n\n`LOG_FILE`=`src/app.log`'), []);
  assert.deepEqual(linesOf('| `DB_PATH` | `src/app.yml` |\n\nOpen `src/app.db`'), [1, 3]);
});

test('just after a clone, finds the folder in `cd project/folder`', () => {
  const clone = (command) => linesOf(block('git clone https://github.com/a/app.git', 'cd app/client', command));
  assert.deepEqual(clone('npm run web'), []);
  assert.deepEqual(clone('npm run gone'), [4]);
  assert.deepEqual(linesOf(block('cd app/gone', 'npm run web')), [3]);
});

test('the links of a README model start from the folder of the README', () => {
  const files = { 'img/a.png': '' };
  assert.deepEqual(messagesIn('md/README_TEMPLATE.md', '![a](./img/a.png)', files), []);
  assert.deepEqual(messagesIn('md/README_TEMPLATE.md', '![a](./old/a.png)', files), ['file "./old/a.png" not found (did you mean "img/a.png"?)']);
  assert.equal(messagesIn('md/other.md', '![a](./img/a.png)', files).length, 1);
});

test('skips the files that a command of the same section makes', () => {
  const text = (folder) => `${block(`$ xo pg://localhost/db -o ${folder} --template-path templates/`)}\n\nSee \`${folder}/user.go\`.`;
  assert.deepEqual(messagesIn('README.md', text('models'), { 'models/a.go': '' }), []);
  assert.equal(messagesIn('README.md', text('src'), { 'src/a.go': '' }).length, 1);
  assert.equal(messagesIn('README.md', `${text('models')}\n\n## Next\n\n\`models/b.go\``, { 'models/a.go': '' }).length, 1);
});

test('skips files that the text says may be absent', () => {
  assert.deepEqual(linesOf('It changes `docs/plan.yml`.\nWhen `docs/plan.yml` is absent, it writes one.'), []);
});

test('skips the settings of coding assistants, except in the documents of the project itself', () => {
  const files = { '.gemini/a.md': '', '.cursor/a.md': '' };
  assert.deepEqual(messagesIn('README.md', '`.gemini/settings.json` `.cursor/mcp.json`', files), []);
  assert.equal(messagesIn('AGENTS.md', '`.gemini/settings.json`', files).length, 1);
  assert.equal(messagesIn('README.md', '`.gemini/rules.md`', files).length, 1);
});

test('skips a file of one commit, or of a branch that is not merged', () => {
  const name = '405daacba9720731608dba46dd2c7592e62b40d5';
  assert.deepEqual(linesOf(`At commit \`1394938\`, \`src/a.js\`\nFrom \`src/b.js\`, snapshot \`${name}\`.`), []);
  assert.deepEqual(linesOf('The plan (`docs/a.md`, pull request 7, not on main yet).\nSee `docs/a.md` in pull request 7.'), []);
  assert.deepEqual(linesOf('Commit `src/a.js`.\nThe main file is `src/b.js`, not `src/index.js`.'), [1, 2]);
});

test('skips a file or a command of another project named in the text', () => {
  assert.deepEqual(linesOf('Use `src/a.js` in `owner/other`.\nRun `npm run no` in `../other`.'), []);
  assert.deepEqual(linesOf('Use `src/a.js` in `client/lib`.\nRun `npm run no` to put files in `dist/assets`.'), [1, 2]);
});

test('skips example names in the middle of a path, unless they are real', () => {
  assert.deepEqual(linesOf('`src/x.md` `src/myprovider_stt.py` `src/MyAppKit/a.swift` `docs/LANG/a.md`'), []);
  assert.deepEqual(linesOf('`src/MyApp/b.swift`\n`docs/LANG/b.md`\n`src/myself.js`', {}, { 'src/MyApp/a.swift': '', 'docs/LANG/a.md': '' }), [1, 2, 3]);
});

test('skips formulas and compiled files', () => {
  assert.deepEqual(linesOf('$[f](x_{S-s}) = 0$ and `src/lib.so`'), []);
  assert.deepEqual(linesOf('[lib](src/lib.so)'), [1]);
});

test('skips llms.txt in the pages of a site, but not in a README', () => {
  assert.deepEqual(linesIn('site/page.md', '[a](llms.txt) [b](../llms-full.txt)'), []);
  assert.deepEqual(linesOf('[a](llms.txt)'), [1]);
});

test('a guide in a project without any script explains the commands of others', () => {
  const none = { 'package.json': '{"name":"x"}' };
  assert.deepEqual(linesIn('agents/coder.md', 'Run `pnpm build`.\nRun `npm run no`.', none), [2]);
  assert.deepEqual(linesIn('README.md', 'Run `pnpm build`.', none), [1]);
  assert.deepEqual(linesIn('agents/coder.md', 'Run `pnpm build`.'), [1]);
});

test('checks links to a generated folder that is in the repository', () => {
  const files = { '.git/HEAD': '', 'build/README.md': '' };
  assert.deepEqual(linesOf('[a](build/no.md)\n[b](dist/no.js)\n`build/no.js`', {}, files), [1]);
  assert.deepEqual(linesOf('[a](build/no.md)', {}, { ...files, '.gitignore': 'build' }), []);
  assert.deepEqual(linesOf('[a](build/no.md)', {}, { 'build/README.md': '' }), []);
  // A copy of the README made with the program.
  assert.deepEqual(linesIn('dist/README.md', '[a](docs/no.md)', files), []);
});

// Found by training on 284 more projects.
test('skips a file that the text says may be missing', () => {
  assert.deepEqual(linesOf('Read `src/a.js` (if present).\nUse `src/b.js` if the repo has one.\nNo `src/c.js` is needed.'), []);
  assert.deepEqual(linesOf('Read `src/a.js` if you like.\nIs it ready? See `src/b.js`.'), [1, 2]);
});

test('skips a file of a tag, of an old commit or of another repository', () => {
  assert.deepEqual(linesOf('The data (`src/a.js`, in the tag `old`).\nIn Git history at `aa81e9b`, `src/b.js`.\nSee [x](https://github.com/me/x) `src/c.js`.'), []);
  assert.deepEqual(linesOf('See [the page](https://github.com/me/x/issues/2) and `src/c.js`.'), [1]);
});

test('skips a command of another repository, or one that is only an example', () => {
  assert.deepEqual(linesOf('They run their own `npm run b`.'), []);
  assert.deepEqual(linesOf('One command (e.g., `bun test`, `cargo check`, `npm run c`).\nStart the server (usually `npm run d`).'), []);
  assert.deepEqual(linesOf('Do not continue using old commands such as `npm run dev`, `npm run e`.'), []);
  assert.deepEqual(linesOf('Run `npm run a` in the tool repo.\nRun `bun test`, `npm run b`.'), [1, 2]);
});

test('follows a cd inside quotes', () => {
  const files = { 'apps/api/package.json': '{"scripts":{"api":"x"}}' };
  assert.deepEqual(linesOf(block('cd apps/api && npx deploy --cmd "cd ../.. && npm run dev"', 'cd apps/api && npm run dev'), {}, files), [3]);
});

test('skips names in capitals and numbered names that stand for others', () => {
  assert.deepEqual(linesOf('`src/KEY/jobs.js` `src/KEY.glb.txt` `src/upgrade-N.js`'), []);
  assert.deepEqual(linesOf('`src/KEYS/jobs.js` `src/plan.js`'), [1, 1]);
});

test('skips the pages that the site of an Elixir project makes', () => {
  const files = { 'mix.exs': '' };
  assert.deepEqual(linesIn('guides/a.md', '[a](Credo.Plugin.html#x) [b](b.html)', files), []);
  assert.deepEqual(linesIn('guides/a.md', '[a](no.md) [b](../no/b.html)', files), [1, 1]);
  assert.deepEqual(linesIn('guides/a.md', '[a](Credo.Plugin.html)'), [1]);
  assert.deepEqual(linesOf('[a](Credo.Plugin.html)', {}, files), [1]);
});

test('checks only the links of a numbered design note', () => {
  assert.deepEqual(linesIn('.claude/designs/mut-115-passkeys.md', '`npm run no` `src/no.js`\n[a](no.md)'), [2]);
  assert.deepEqual(linesIn('docs/designs/colors.md', '`npm run no` `src/no.js`'), [1, 1]);
});

test('checks npm test and npm start, which need no "run"', () => {
  const files = { 'package.json': '{"scripts":{"build":"x"}}' };
  assert.deepEqual(messagesIn('README.md', block('npm test', 'npm start -- --port 1', 'npm install', 'npm t'), files), [
    'command "npm test" does not exist (available: build)',
    'command "npm start" does not exist (available: build)',
  ]);
  assert.deepEqual(messagesIn('CONTRIBUTING.md', 'Run `npm test`.', files).length, 1);
  assert.deepEqual(messagesIn('docs/contributing.md', 'Run `npm test`.', files).length, 1);
  assert.deepEqual(messagesIn('README.md', block('npm --prefix app test'), { ...files, 'app/package.json': '{"scripts":{"dev":"x"}}' }), ['command "npm --prefix app test" does not exist (available: dev)']);
  assert.deepEqual(messagesIn('README.zh-CN.md', block('npm test'), files).length, 1);
  assert.deepEqual(messagesIn('README.md', block('cd site', '', 'npm test'), { 'site/package.json': '{"scripts":{"dev":"x"}}' }).length, 1);
  assert.deepEqual(messagesIn('README.md', block('npm test', 'npm start'), { 'package.json': '{"scripts":{"test":"x"}}', 'server.js': '' }), []);
});

test('skips npm test and npm start when they are about any project', () => {
  const files = { 'package.json': '{"scripts":{"build":"x"}}' };
  const count = (document, text, more = {}) => messagesIn(document, text, { ...files, ...more }).length;
  assert.equal(count('docs/guide.md', 'Run `npm test`.'), 0);
  assert.equal(count('building-blocks.md', 'Run `npm test`.'), 0);
  assert.equal(count('README.md', 'The backend starts with `npm start`.', { 'backend/package.json': '{"scripts":{"start":"x"}}' }), 0);
  const app = { 'app/package.json': files['package.json'], 'server/package.json': '{"scripts":{"start":"x"}}' };
  assert.equal(count('app/README.md', 'Start the server with `npm start`.', app), 0);
  assert.equal(count('app/README.md', 'Start the app with `npm start`.', app), 1);
  assert.equal(count('examples/README.md', 'Run `npm start`.'), 0);
  assert.equal(count('packages/create-app/README.md', 'Run `npm start`.', { 'packages/create-app/package.json': '{"scripts":{"build":"x"}}' }), 0);
  assert.equal(count('README.md', 'Run your tests (`npm test`, `cargo test`).'), 0);
  assert.equal(count('README.md', block('sandbox run -- npm test')), 0);
  assert.equal(count('README.md', 'Go to `path/to/app/examples/web`, then run `npm start`.'), 0);
  assert.equal(count('README.md', 'No `start` script: hosts that run `npm start` fail.'), 0);
  assert.equal(count('README.md', 'This project defines no `npm test` script.'), 0);
  assert.deepEqual(messagesIn('README.md', 'Run `npm test`.'), []);
});

test('skips npm start in the README of a library that the reader installs', () => {
  const files = { 'package.json': '{"name":"@me/lib","scripts":{"build":"x"}}' };
  const count = (text, more = {}) => messagesIn('README.md', text, { ...files, ...more }).length;
  assert.equal(count(block('npm install @me/lib', 'npm start')), 0);
  assert.equal(count('Run `npm i --save other @me/lib@latest`.\n\nThen run `npm start`.'), 0);
  assert.equal(count(block('yarn add @me/lib', 'npm start')), 0);
  // The tests are those of the library.
  assert.equal(count(block('npm install @me/lib', 'npm test')), 1);
  // After a clone, the reader is in the library.
  assert.equal(count(`Run \`npm install @me/lib\`.\n\n${block('git clone https://x.y/lib', 'cd lib', 'npm start')}`), 1);
  // Another package, a program, or an example with its own scripts.
  assert.equal(count(block('npm install', 'npm install @me/lib-extra', 'npm start')), 1);
  assert.equal(count(block('npm install -g @me/lib', 'npm start')), 1);
  assert.equal(count(block('npm install @me/lib', 'cd site && npm start'), { 'site/package.json': '{"name":"site","scripts":{"dev":"x"}}' }), 1);
});

test('skips a command given to another program, in a project without package.json', () => {
  const only = (text) => check('README.md', project({ 'README.md': text })).map((p) => p.line);
  assert.deepEqual(only(`It can run \`npm run build\` for you:\n\n${block('$ watchexec -e js,css npm run build')}`), []);
  assert.deepEqual(only(block('sudo -E npm run build')), [2]);
  assert.deepEqual(only(block('npm run build')), [2]);
});

test('skips the files and commands of another project named just before or after', () => {
  const files = { 'libs/my-lib/a.md': '', 'src/a.js': '' };
  assert.deepEqual(linesOf("Start vite-task's `src/no.js` or run ovumcy-app's `npm run no`.", {}, files), []);
  assert.deepEqual(linesOf('The spec is `src/no.js` in mobends-api.', {}, files), []);
  // A folder of this project, or the name of the project itself.
  assert.deepEqual(linesOf("See my-lib's `src/no.js`.\n\nOr `src/no.js` in my-lib.", {}, files), [1, 3]);
  assert.deepEqual(linesOf("# Vite-Task\n\nOpen vite-task's `src/no.js`.", {}, files), [3]);
  assert.deepEqual(linesOf('Set `src/no.js` in read-only mode.', {}, files), [1]);
});

test('skips the files of another repository that a table links to', () => {
  const row = (path) => `| [Plugin](https://github.com/o/r/tree/main/${path}) | \`src/no.js\` | \`npm run no\` |`;
  assert.deepEqual(linesOf(row('lode-git')), []);
  assert.deepEqual(linesOf(row('client')), [1, 1]);
  assert.deepEqual(linesOf(row('lode-git').replaceAll('|', '')), [1, 1]);
});

test('skips the original files in a document about the code of other projects', () => {
  const text = '- Mem, https://github.com/o/mem: after `src/core/no.js`.\n- Copied to `src/no.js`, from https://github.com/o/mem.\n- Changed in `src/core/no.js`.';
  assert.deepEqual(linesIn('NOTICE.md', text, {}), [2, 3]);
  assert.deepEqual(linesIn('THIRD_PARTY_NOTICES.md', text, {}), [2, 3]);
  assert.deepEqual(linesIn('CONTRIBUTING.md', text, {}), [1, 2, 3]);
});

test('skips the files of a commit written before a list', () => {
  assert.deepEqual(linesOf('Since commit `ca6182f` (`src/no.js`, `src/no2.js`).'), []);
  assert.deepEqual(linesOf('Since commit 3 (`src/no.js`).'), [1]);
});

test('skips the files that a list says are deleted', () => {
  assert.deepEqual(linesOf('Removed in the same pull request: `src/a.js`, `src/b.js`.'), []);
  assert.deepEqual(linesOf('`src/a.js` + `src/b.js` deleted (superseded).'), []);
  assert.deepEqual(linesOf('- 删除 `src/a.js`、`src/b.js`。\n- `src/c.js`（仓库已删）\n- `src/d.js`를 삭제했습니다.'), []);
  assert.deepEqual(linesOf('`src/a.js` is not included.'), []);
  assert.deepEqual(linesOf('Kept: `src/a.js` + `src/b.js`.\n- 打开 `src/c.js`。'), [1, 1, 2]);
});

test('skips the files to write or to create, also in Chinese', () => {
  assert.deepEqual(linesOf('把结果写进 `src/a.js`，存到 `src/b.js`。'), []);
  assert.deepEqual(linesOf('Add a test in `src/a.js` (create it if it does not exist).'), []);
  assert.deepEqual(linesOf('Add a test in `src/a.js` (it is short).'), [1]);
});

test('skips more names to replace, and the example of a kind of file', () => {
  assert.deepEqual(linesOf('`src/X-Y.md` `src/xx.json` `src/xxx.md` `src/path/name.php` [text](url)'), []);
  assert.deepEqual(linesOf('`src/x-y.md` `src/boxx.json` `src/name.php`'), [1, 1, 1]);
  assert.deepEqual(linesOf('A longer path, such as `src/no.js`, helps.\n\nPut it in that folder’s `src/no2.js`.'), []);
  assert.deepEqual(linesOf('Read the files such as `src/no.js`.'), [1]);
});

test('skips the commands that a package may not have', () => {
  const text = (words) => `Use \`npm run dev\`${words}`;
  assert.deepEqual(linesOf(text(', not `npm run no`.')), []);
  assert.deepEqual(linesOf(text(' and `npm run no` in the package if it defines those scripts.')), []);
  assert.deepEqual(linesOf(text(' and `npm run no`, if you want.')), [1]);
});

test('skips the pages of the site that Rust makes', () => {
  assert.deepEqual(linesOf('[`Api`]: vulkan/struct.Api.html\n[b]: vulkan/no.html'), [2]);
});

test('reports a missing file given to a program', () => {
  const files = { 'scripts/build.py': '', 'scripts/a.sh': '', 'tools/x.mjs': '' };
  assert.deepEqual(check('README.md', project({ ...base, ...files, 'README.md': block('python scripts/missing.py --fast') })), [{
    line: 2,
    message: 'file "scripts/missing.py" not found',
  }]);
  assert.deepEqual(linesOf(block('python scripts/build.py', './scripts/a.sh', 'node --test tools/x.mjs # a note'), {}, files), []);
  assert.deepEqual(linesOf(block('$ bash scripts/b.sh', './scripts/b.sh now', 'DEBUG=1 sudo sh ./scripts/b.sh', 'uv run python -u scripts/c.py', 'npx tsx tools/y.ts && node tools/z.js'), {}, files), [2, 3, 4, 5, 6, 6]);
  assert.deepEqual(linesOf('Run `node tools/y.mjs` first.', {}, files), [1]);
  assert.deepEqual(linesOf(block('python scripts/b.py'), { ignore: ['scripts/b.py'] }, files), []);
});

test('a path alone in backticks is reported once', () => {
  assert.deepEqual(linesOf('Run `./scripts/b.sh`.', {}, { 'scripts/a.sh': '' }), [1]);
});

test('finds the file of a command from every folder that the reader may be in', () => {
  const files = { 'scripts/a.py': '', 'client/tools/b.py': '', 'client/README.md': block('python tools/b.py', 'python scripts/a.py', 'python tools/c.py') };
  assert.deepEqual(check('client/README.md', project({ ...base, ...files })).map((p) => p.line), [4]);
  assert.deepEqual(linesOf(block('cd client', 'python tools/b.py', 'python tools/c.py'), {}, files), [4]);
  assert.deepEqual(linesOf('In `client`, run `python tools/b.py`.', {}, files), []);
});

test('skips the file of a command when there is any doubt', () => {
  const files = { 'scripts/a.py': '', 'other/moved.py': '', '.gitignore': 'scripts/local.py\n' };
  // In an unknown folder, with the name of another file, ignored, generated, without a folder, or to replace.
  assert.deepEqual(linesOf(block('python tools/b.py', 'python scripts/moved.py', 'python scripts/local.py', 'node dist/scripts/b.js',
    'python b.py', './install.sh', 'python scripts/<name>.py', 'python scripts/your_script.py', 'bash scripts/tool.sh', 'python scripts/script_name.py', 'node --test scripts/specific.test.ts', 'source /opt/tool/env.sh', 'node "/scripts/b.js"'), {}, files), []);
  // Not a file to run.
  assert.deepEqual(linesOf(block('echo python scripts/b.py', 'python -m scripts.b', 'python -c "import b"', 'docker run x python scripts/b.py'), {}, files), []);
});

test('skips the file of a command in another project', () => {
  const files = { 'scripts/a.py': '' };
  assert.deepEqual(linesOf(block('cd ../other', 'python scripts/b.py'), {}, files), []);
  assert.deepEqual(linesOf(block('(cd "$OTHER" && python scripts/b.py)'), {}, files), []);
  assert.deepEqual(linesOf(block('cd ../client', 'python scripts/b.py'), {}, files), [3]);
});

test('skips the file of a command that the text shows as an example, or that the reader makes', () => {
  const files = { 'scripts/a.py': '' };
  assert.deepEqual(linesOf('Use another program, such as `python scripts/b.py`.', {}, files), []);
  assert.deepEqual(linesOf('A text like `python scripts/b.py` works too.', {}, files), []);
  assert.deepEqual(linesOf('Save `scripts/b.py` and run `python scripts/b.py`.', {}, files), []);
  assert.deepEqual(linesOf(block('curl -o scripts/b.sh https://x.y/b.sh', 'bash scripts/b.sh', 'cat > scripts/c.sh', './scripts/c.sh'), {}, files), []);
});

test('in a skill for other projects, only checks the files of the skill itself', () => {
  const text = block('python scripts/b.py');
  const files = { ...base, 'scripts/a.py': '', 'skills/one/SKILL.md': text, 'skills/two/SKILL.md': text, 'skills/two/scripts/c.py': '', '.claude/skills/three/SKILL.md': text };
  assert.deepEqual(check('skills/one/SKILL.md', project(files)), []);
  assert.deepEqual(check('skills/two/SKILL.md', project(files)).map((p) => p.line), [2]);
  assert.deepEqual(check('.claude/skills/three/SKILL.md', project(files)).map((p) => p.line), [2]);
});
