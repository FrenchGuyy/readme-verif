import test from 'node:test';
import assert from 'node:assert/strict';
import { check } from '../src/check.js';
import { findAnchors } from '../src/headings.js';

// Fake project held in memory: { path: content }.
function project(files) {
  const names = Object.keys(files);
  return {
    read: (path) => files[path],
    list: (folder = '') => [...new Set(names.filter((f) => !folder || f.startsWith(`${folder}/`)).map((f) => f.slice(folder && folder.length + 1).split('/')[0]))],
    folders: () => [...new Set(names.flatMap((f) => f.split('/').slice(0, -1).map((_, i, all) => all.slice(0, i + 1).join('/'))))],
    type: (path) => (path in files ? 'file' : path === '' || names.some((f) => f.startsWith(`${path}/`)) ? 'folder' : null),
  };
}
const messages = (files, document = 'README.md', options) => check(document, project(files), options).map((p) => p.message);
const readme = (text) => messages({ 'README.md': text });
const names = (text) => [...findAnchors(text).ids];

test('reports a link to a heading that does not exist', () => {
  assert.deepEqual(check('README.md', project({ 'README.md': '# App\n\n[Setup](#setup)' })), [{ line: 3, message: 'heading "#setup" not found' }]);
  assert.deepEqual(readme('# App\n[Setup][s]\n\n[s]: #setup\n<a href="#other">x</a>'), ['heading "#setup" not found', 'heading "#other" not found']);
});

test('accepts a link to a heading of the document, in any letter case', () => {
  assert.deepEqual(readme('# App\n## Get started\n[a](#get-started) [b](#Get-Started) [c](#user-content-get-started)'), []);
});

test('checks headings of other documents', () => {
  const files = { 'docs/guide.md': '# Guide\n## Install', 'docs/api.md': '# API' };
  assert.deepEqual(messages({ ...files, 'README.md': '[a](docs/guide.md#install) [b](docs/guide.md#usage) [c](/docs/api.md#api)' }), ['heading "docs/guide.md#usage" not found']);
  assert.deepEqual(messages({ ...files, 'docs/guide.md': '# Guide\n[a](api.md#api) [b](./api.md#auth)' }, 'docs/guide.md'), ['heading "./api.md#auth" not found']);
});

test('reports a missing file only once', () => {
  assert.deepEqual(readme('# App\n[a](missing.md#install)'), ['file "missing.md" not found']);
});

test('suggests the right name when only the punctuation differs', () => {
  assert.deepEqual(readme('# App\n## FAQ & help\n[a](#faq-help)'), ['heading "#faq-help" not found (did you mean "#faq--help"?)']);
  assert.deepEqual(messages({ 'README.md': '[a](A.md#get_started)', 'A.md': '# Get started' }), ['heading "A.md#get_started" not found (did you mean "A.md#get-started"?)']);
});

// Every name below was compared with the one that GitHub gives.
test('names headings as GitHub does', () => {
  assert.deepEqual(names('# FAQ & Help'), ['faq--help']);
  assert.deepEqual(names('## 🚀 Launch'), ['-launch']);
  assert.deepEqual(names('## :rocket: Launch'), ['rocket-launch']);
  assert.deepEqual(names('## test262.properties format'), ['test262properties-format']);
  assert.deepEqual(names('## `my_code` and *this* _word_'), ['my_code-and-this-word']);
  assert.deepEqual(names('## [Link](https://x.y) ![alt](a.png)'), ['link-']);
  assert.deepEqual(names('## 中文，测试 Éa'), ['中文测试-éa']);
  assert.deepEqual(names('## Contents <!-- omit in toc -->'), ['contents-']);
  assert.deepEqual(names('## Closed ##'), ['closed']);
  assert.deepEqual(names('# A\n# A\n# A'), ['a', 'a-1', 'a-2']);
});

test('finds headings written in other ways', () => {
  assert.deepEqual(names('One\n===\n\nTwo\n---'), ['one', 'two']);
  assert.deepEqual(names('<h2 align="center">Three</h2>'), ['three']);
  assert.deepEqual(names('<h1>\nFour\n</h1>'), ['four']);
  assert.deepEqual(names('> ## Five\n- ## Six'), ['five', 'six']);
  assert.deepEqual(names('<a name="Seven"></a> <div id=eight>'), ['seven', 'eight']);
});

test('does not take code, comments or settings for headings', () => {
  assert.deepEqual(names('```sh\n# one\n```\n<!--\n# two\n-->\n---\n\ntext'), []);
  assert.deepEqual(names('```js\n/**\n * ```\n * code\n * ```\n */\n# no\n```\n# Real'), ['real']);
  assert.deepEqual(names('---\ntitle: x\n---\n# Real'), ['real']);
});

test('ignores links that do not name a heading', () => {
  assert.deepEqual(readme('# App\n[a](#) [b](#top) [c](#readme) [d](src/a.js#L10) [e](#tab=api) [f](#/guide) [g](https://x.y#z) `[h](#h)`'), ['file "src/a.js" not found']);
  assert.deepEqual(readme('# App\nText[^1]\n<a href="#fn-1">1</a>'), []);
});

test('ignores links around an image, and lists of contributors', () => {
  assert.deepEqual(readme('# App\n[![Badge](https://x.y/b.svg)](#badge)\n<a href="#badge"><img src="https://x.y/b.svg"></a>\n<a href="#badge">\n  <img src="https://x.y/b.svg">\n</a>'), []);
  assert.deepEqual(readme('# App\n<a href="#infra-someone" title="Infrastructure">🚇</a> [🚇](#infra-someone "Infrastructure")'), []);
});

test('says nothing about a document without headings', () => {
  assert.deepEqual(readme('[a](#setup)'), []);
});

test('says nothing about the pages of a site, which name headings in their own way', () => {
  const page = '# Page\n[a](#made-by-the-site)';
  assert.deepEqual(messages({ 'docs/a.md': page }, 'docs/a.md'), ['heading "#made-by-the-site" not found']);
  assert.deepEqual(messages({ 'docs/a.md': page, 'mkdocs.yml': '' }, 'docs/a.md'), []);
  assert.deepEqual(messages({ 'docs/a.md': page, 'docs/.vitepress/config.ts': '' }, 'docs/a.md'), []);
  assert.deepEqual(messages({ 'docs/a.md': `---\ntitle: A\n---\n${page}` }, 'docs/a.md'), []);
  // The README at the root is still read on GitHub.
  assert.deepEqual(messages({ 'README.md': page, 'mkdocs.yml': '' }), ['heading "#made-by-the-site" not found']);
});

test('accepts names that a site generator may give, outside of the files read on GitHub', () => {
  assert.deepEqual(messages({ 'docs/a.md': '# FAQ & help\n[a](#faq-help)' }, 'docs/a.md'), []);
  assert.deepEqual(messages({ 'docs/a.md': '# A {#custom}\n[a](#custom)' }, 'docs/a.md'), []);
  assert.deepEqual(messages({ 'docs/a.mdx': '# A\n<Options />\n[a](#options)' }, 'docs/a.mdx'), []);
});

test('ignores a heading on request', () => {
  const files = { 'README.md': '# App\n[a](#later) [b](A.md#later)', 'A.md': '# A' };
  assert.deepEqual(messages(files, 'README.md', { ignore: ['#later'] }), ['heading "A.md#later" not found']);
  assert.deepEqual(messages(files, 'README.md', { ignore: ['./A.md#later'] }), ['heading "#later" not found']);
  assert.deepEqual(messages(files, 'README.md', { ignore: ['A.md'] }), ['heading "#later" not found']);
});

test('stays fast on strange headings', () => {
  const start = performance.now();
  for (const part of ['[', '![', '<a ', '<h2', '<!--', '_', '`']) findAnchors(`# ${part.repeat(50_000)}`);
  assert.ok(performance.now() - start < 3000);
});

test('keeps the underscores that do not surround a text, as GitHub does', () => {
  assert.deepEqual(names('# ZipFile::__construct'), ['zipfile__construct']);
  assert.deepEqual(names('# _list'), ['_list']);
  assert.deepEqual(names('# __init__ and _a_b_'), ['init-and-a_b']);
  assert.deepEqual(names('# __a_ b'), ['_a-b']);
  assert.deepEqual(names('# _a __b__ c_'), ['a-b-c']);
  assert.deepEqual(names('# $_GET and $_POST'), ['_get-and-_post']);
});

test('reports a link to a heading that GitHub does not make, when the heading exists', () => {
  assert.deepEqual(readme('# App\n## Some words\n[a](#some words)'), ['heading "#some words" not found (did you mean "#some-words"?)']);
  assert.deepEqual(readme('# App\n[a](#https://x.y/z#b)'), ['heading "#https://x.y/z#b" not found (did you mean "https://x.y/z#b"?)']);
  assert.deepEqual(readme('# App\n[a](#just a text) `[b](#some words)` [![c](d.svg)](#https://x.y)').filter((m) => m.startsWith('heading')), []);
});
