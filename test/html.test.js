// Commands and paths written in HTML: <pre> and <code>.
import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/check.js';

const files = {
  'package.json': '{"scripts":{"dev":"x"}}',
  Makefile: 'all:\n',
  'src/index.js': '',
  'client/package.json': '{"scripts":{"web":"x"}}',
};

function problemsOf(...lines) {
  const all = { ...files, 'README.md': lines.join('\n') };
  const inside = (folder) => Object.keys(all).filter((f) => !folder || f.startsWith(`${folder}/`)).map((f) => f.slice(folder && folder.length + 1));
  return check('README.md', {
    read: (path) => all[path],
    list: (folder = '') => [...new Set(inside(folder).map((f) => f.split('/')[0]))],
    folders: () => ['src', 'client'],
    type: (path) => (path in all ? 'file' : inside(path).length ? 'folder' : null),
  });
}
const linesOf = (...lines) => problemsOf(...lines).map((p) => p.line);

test('checks commands and paths in <code>', () => {
  assert.deepEqual(problemsOf('Run <code>npm run gone</code>.'), [{ line: 1, message: 'command "npm run gone" does not exist (available: dev)' }]);
  assert.deepEqual(linesOf('<td><code>npm run dev</code></td><td><code class="x">make gone</code></td>', 'See <code>src/gone.js</code>.'), [1, 2]);
  assert.deepEqual(linesOf('<code>npm run dev</code> <code>make all</code> <code>src/index.js</code>'), []);
  assert.deepEqual(linesOf('<code>npm run dev<br>npm run <b>gone</b></code>'), [1]);
});

test('checks each command of a <pre>, on its own line', () => {
  assert.deepEqual(linesOf('<pre>', '$ npm run dev &amp;&amp; npm run gone', '', 'make gone', '</pre>'), [2, 4]);
  assert.deepEqual(linesOf('<pre><code class="language-bash">npm run gone', 'npm run dev</code></pre>', '`npm run gone`'), [1, 3]);
  assert.deepEqual(linesOf('<td><pre>npm run dev</pre></td><td><pre>npm run gone</pre></td>'), [1]);
  assert.deepEqual(linesOf('<pre>', 'npm run \\', '  gone', '</pre>'), [2]);
  assert.deepEqual(linesOf('> <pre>', '> $ make gone', '> </pre>'), [2]);
});

test('follows cd in a <pre>', () => {
  assert.deepEqual(linesOf('<pre>', 'cd client', 'npm run web', 'npm run gone', '</pre>'), [4]);
});

test('skips HTML code in another language', () => {
  assert.deepEqual(linesOf('<pre lang="js">', 'npm run gone', '</pre>', '', '<pre><code class="language-yaml">npm run gone</code></pre>'), []);
  assert.deepEqual(linesOf('<div class="highlight-source-js"><pre>npm run gone</pre></div>'), []);
  assert.deepEqual(linesOf('<code class="language-js">npm run gone</code>'), []);
});

test('skips names to replace in HTML code', () => {
  assert.deepEqual(linesOf('<code>npm run &lt;name&gt;</code> <code>npm run <em>name</em></code> <code>npm run build:<env></code>'), []);
  assert.deepEqual(linesOf('<pre>npm run <var>name</var></pre>'), []);
});

test('understands the text around <code>, as around backticks', () => {
  assert.deepEqual(linesOf('Do not run <code>npm run gone</code>.', '', '<code>src/old.js</code> was removed.', '', 'Create a file at <code>src/new.js</code>.'), []);
  assert.deepEqual(linesOf('<del><code>src/old.js</code></del>', '', '<td><code>src/older.js</code></td><td>deleted</td>'), []);
  assert.deepEqual(linesOf('<a href="https://x.y"><code>src/gone.js</code></a>'), []);
  assert.deepEqual(linesOf('<a class="x" href="https://x.y">the file <code>src/gone.js</code></a>'), []);
  assert.deepEqual(linesOf('Write `<a id>` as in `src/gone.js`.', '', 'Use `<a href="x">` as in `src/gone.js`.', '', '<a id="x"> `src/gone.js`'), [1, 3, 5]);
});

test('skips a file whose content is just below, in a part to unfold', () => {
  const code = ['', '```yaml', 'a: 1', '```', '</details>'];
  assert.deepEqual(linesOf('<details>', '<summary><code>src/new.yml</code></summary>', ...code), []);
  assert.deepEqual(linesOf('<details><summary><b>`src/new.yml`</b></summary>', ...code), []);
  assert.deepEqual(linesOf('<details>', '<summary>Full example (<code>src/new.yml</code>)</summary>', ...code), []);
  assert.deepEqual(linesOf('<details>', '<summary>See <code>src/gone.yml</code></summary>', ...code), [2]);
  assert.deepEqual(linesOf('<details>', '<summary><code>src/gone.yml</code></summary>', '', 'Some text.'), [2]);
});

test('leaves out HTML code that is only shown, or hidden in a comment', () => {
  assert.deepEqual(linesOf('`<code>src/gone.js</code>` and `<pre>`', '', '```html', '<pre>npm run gone</pre>', '```'), []);
  assert.deepEqual(linesOf('<!-- <code>npm run gone</code>', '<pre>npm run gone</pre> -->'), []);
});

test('a <pre> that nothing closes does not hide the text below', () => {
  assert.deepEqual(linesOf('<pre>', '[a](gone.md)', '', '`npm run gone`'), [2, 4]);
});

test('still checks links in HTML code', () => {
  assert.deepEqual(linesOf('<pre>', '<a href="gone.md">a</a> <img src="gone.png">', '</pre>', '<code><a href="gone.md">a</a></code>', '<code>[a](gone.md)</code>'), [2, 2, 4, 5]);
  assert.deepEqual(linesOf('# A', '<pre>', 'the <a href="#gone"><b>fat</b></a> <a href="#gone">cat</a> and <a href="gone.md#a">dog</a>', '</pre>', '<a href="#gone">a</a>'), [3, 5]); // the first ones only add color
  assert.deepEqual(linesOf('<pre>', '[a](gone.md)', '</pre>'), []); // Markdown means nothing there
});

test('checks the demos that <code src> shows', () => {
  assert.deepEqual(linesOf('<code src="./src/index.js">Demo</code>', '<code src="./src/gone.js" version="5">Demo</code>'), [2]);
  assert.deepEqual(linesOf('<code src="./src/index">Demo</code>'), []); // the extension is optional
});

test('Markdown starts again after an empty line, in the <pre> of a table', () => {
  assert.deepEqual(linesOf('<table><td><pre>', '', '```js', 'npm run gone', '```', '', '[a](gone.md)', '</pre></td></table>'), [7]);
});

test('stays fast on very long lines', () => {
  const start = Date.now();
  linesOf('<pre>x</pre>'.repeat(20_000), '', '<code>'.repeat(20_000), '', '`<pre>` '.repeat(20_000), '', '<code>x</code>'.repeat(20_000));
  assert.ok(Date.now() - start < 5000);
});
