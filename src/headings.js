// Finds the places of a document that a link such as `#install` can lead to.
import { closesFence, findCodes, removeComments } from './markdown.js';

const HEADING = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*#{1,6}(?:\s+(.*?))?(?:\s+#+)?\s*$/;
const FENCE = /^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*(`{3,}|~{3,})[^`]*$/;

// Text that comes from another file, or that a program adds: the headings are not all here.
const INCLUDED = /\{[{%]|^\s*(?:--8<--|:::+\s*\{?include|import\s.*\sfrom\s|<!--\s*@include|!?\[\[)|\{\{?#include|<[A-Z][\w.]*[\s/>]/;

// Longer headings do not exist, and would be slow to read.
const MAX_LENGTH = 1000;

/**
 * Returns { ids, isPartial }: the names that a link can use, in lowercase, and whether the
 * document may have other ones that we cannot see.
 */
export function findAnchors(text) {
  const ids = new Set();
  const counts = new Map();
  let isPartial = false;
  const add = (heading) => {
    const name = nameOf(heading);
    const count = counts.get(name) ?? 0;
    counts.set(name, count + 1);
    ids.add(count ? `${name}-${count}` : name);
  };

  const lines = text.replace(/^\uFEFF?---\r?\n[^]*?\n---\s*?(?=\n|$)/, (settings) => settings.replace(/[^\n]/g, '')).split(/\r?\n/);
  const lastCommentEnd = lines.findLastIndex((l) => l.includes('-->'));
  let inComment = false;
  let fence = null;
  let paragraph = ''; // the lines before, which `---` or `===` turn into a heading
  let html = null; // the text of an HTML heading that is still open

  lines.forEach((raw, index) => {
    if (fence) {
      if (closesFence(raw, fence)) fence = null;
      return;
    }
    const mark = raw.match(FENCE);
    if (INCLUDED.test(raw) && INCLUDED.test(withoutCodes(raw))) isPartial = true;
    let line;
    [line, inComment] = removeComments(raw, inComment, index < lastCommentEnd);
    if (mark && line === raw) {
      fence = mark[1];
      paragraph = '';
      return;
    }

    const bare = withoutCodes(line);
    for (const m of bare.matchAll(/(?<=\s)(?:id|name)\s*=\s*\{?(?:"([^"]*)"|'([^']*)'|([^\s"'>{}]+))/gi)) ids.add((m[1] ?? m[2] ?? m[3]).toLowerCase());
    // Names that site generators read: `{#install}`, `{: #install}` and `(install)=`.
    for (const m of bare.matchAll(/\{[^{}]{0,80}?#([^\s{}]+)[^{}]{0,80}\}|^\s*\(([^()\s]+)\)=\s*$/g)) ids.add((m[1] ?? m[2]).toLowerCase());

    for (const [part, open, close] of htmlHeadings(line)) {
      if (open) html = '';
      if (html !== null) html += `${part} `;
      if (close && html !== null) {
        add(html.trim());
        html = null;
      }
    }

    // A comment at the end leaves a space, which counts.
    const heading = line.match(HEADING) && (raw.match(HEADING) ?? line.match(HEADING));
    if (heading) add(heading[1] ?? '');
    else if (paragraph && /^[\s>]*(?:=+|-+)\s*$/.test(line)) add(paragraph);
    const isText = !heading && line.trim() && !/^[\s>]*(?:=+|-+)\s*$/.test(line);
    paragraph = isText ? `${paragraph} ${line.replace(/^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)*/, '')}`.trim().slice(-500) : '';
  });
  return { ids, isPartial };
}

/** Cuts a line around the tags of HTML headings, as [text, starts a heading, ends it]. */
function htmlHeadings(line) {
  const parts = [];
  let open = false;
  let position = 0;
  for (const m of line.matchAll(/<(\/?)h[1-6]\b[^<>]{0,1000}>/gi)) {
    parts.push([line.slice(position, m.index), open, Boolean(m[1])]);
    open = !m[1];
    position = m.index + m[0].length;
  }
  parts.push([line.slice(position), open, false]);
  return parts;
}

function withoutCodes(text) {
  let result = '';
  let position = 0;
  for (const { start, end } of findCodes(text)) {
    result += `${text.slice(position, start)} `;
    position = end;
  }
  return result + text.slice(position);
}

/** The name that GitHub gives to a heading. */
function nameOf(text) {
  const heading = text.slice(0, MAX_LENGTH);
  // Keep inline code as it is, since `*` and `_` mean nothing there.
  const codes = [];
  let marked = '';
  let position = 0;
  for (const { code, start, end } of findCodes(heading)) {
    marked += `${heading.slice(position, start)}\uE000${codes.push(code) - 1}\uE001`;
    position = end;
  }
  marked = plain(marked + heading.slice(position));
  return toSlug(marked.replace(/\uE000(\d+)\uE001/g, (_, index) => codes[index] ?? ''));
}

/** Leaves out the marks of Markdown and HTML, and keeps the text that readers see. */
function plain(text) {
  return withoutEmphasis(text
    .replace(/<!--.*?-->/g, '')
    .replace(/!\[[^\]]*\](?:\([^)]*\)|\[[^\]]*\])/g, '')
    .replace(/<(https?:[^>\s]+)>/g, '$1')
    .replace(/<\/?[a-z][^>]*>/gi, '')
    .replace(/\[([^\]]*)\](?:\([^()]*(?:\([^()]*\)[^()]*)*\)|\[[^\]]*\])/g, '$1')
    .replace(/&[a-z]+;|&#\w+;/gi, ''))
    .replace(/\\(?=[!-/:-@[-`{-~])/g, '');
}

/** Leaves out the `_` that surround a text, as in `_a_`, but not those of `a_b` or `A::__construct`. */
function withoutEmphasis(text) {
  if (!text.includes('_')) return text;
  const runs = [];
  for (const { 0: run, index } of text.matchAll(/(?<![\\_])_+/g)) {
    const before = text[index - 1] ?? ' ';
    const after = text[index + run.length] ?? ' ';
    const isLeft = !/\s/.test(after) && (!isMark(after) || /\s/.test(before) || isMark(before));
    const isRight = !/\s/.test(before) && (!isMark(before) || /\s/.test(after) || isMark(after));
    const canOpen = isLeft && (!isRight || isMark(before));
    const canClose = isRight && (!isLeft || isMark(after));
    let left = run.length;
    for (let i = runs.length - 1; canClose && left && i >= 0; i--) {
      if (!runs[i].canOpen || !runs[i].left) continue;
      const count = Math.min(left, runs[i].left);
      left -= count;
      runs[i].left -= count;
      runs.splice(i + 1).forEach((r) => runs.push({ ...r, canOpen: false }));
    }
    runs.push({ index, length: run.length, left, canOpen });
  }
  let result = '';
  let position = 0;
  for (const { index, length, left } of runs) {
    result += text.slice(position, index) + '_'.repeat(left);
    position = index + length;
  }
  return result + text.slice(position);
}

const isMark = (character) => /[\p{P}\p{S}]/u.test(character);

function toSlug(text) {
  return text.toLowerCase().replace(/[^\p{Alphabetic}\p{M}\p{Nd}\p{Pc}\p{Join_Control}\- ]/gu, '').replace(/ /g, '-');
}
