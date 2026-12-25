// Reads the code that a Markdown document shows with HTML: <pre> and <code>.
import { findCodes } from './markdown.js';

const PRE = /<pre(?:\s[^<>]*)?>/gi;
const PRE_END = /<\/pre\s*>/i;

// A limit keeps very long lines fast. Links and images inside have to stay links and images.
const CODE = /<code(?:\s[^<>]{0,200})?>((?:(?!<\/?(?:code|a|img)\b|\]\()[^`]){1,1000})<\/code>/gi;

// These tags only change how the text looks. Others may stand for a name to replace, as in
// `npm run <name>` or `npm run <em>name</em>`, so they stay, and the command is left out.
const STYLE = /<\/?(?:a|b|strong|span|code|font)(?:\s[^<>]*)?>/gi;

const ENTITIES = { lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'", '#x27': "'", nbsp: ' ', amp: '&' };

export const closesPre = (line) => PRE_END.test(line);

/** Tells if a line opens a <pre>, except in inline code, which may show one. */
export const opensPre = (line) => findPres(line).length > 0;

function findPres(line) {
  if (!/<pre/i.test(line)) return [];
  const codes = findCodes(line);
  let c = 0;
  return [...line.matchAll(PRE)].filter((m) => {
    while (c < codes.length && codes[c].end <= m.index) c++;
    return !(codes[c]?.start < m.index);
  });
}

/**
 * Cuts a line around its <pre> tags. Yields, in order:
 *   { text }              what is outside
 *   { opening, before }   the start of a <pre>: the line up to its text, and up to the tag
 *   { code }              what is inside
 *   { closed: true }      the end of a <pre>
 * A <pre> that nothing closes, here or below (`canContinue`), is only text.
 */
export function* readPre(line, isInside, canContinue) {
  const ends = [...line.matchAll(/<\/pre\s*>/gi)];
  let position = 0;
  for (const start of [...(isInside ? [null] : []), ...findPres(line)]) {
    if (start) {
      if (start.index < position) continue; // inside the one before
      const from = start.index + start[0].length;
      if (!canContinue && !(ends.at(-1)?.index >= from)) break;
      yield { text: line.slice(position, start.index) };
      // The language may be on a <code> just inside.
      const inner = line.slice(from, from + 200).match(/^\s*<code(?:\s[^<>]*)?>/i)?.[0] ?? '';
      yield { opening: line.slice(position, from) + inner, before: line.slice(0, start.index) };
      position = from;
    }
    while (ends[0]?.index < position) ends.shift();
    const end = ends[0];
    yield { code: line.slice(position, end?.index) };
    if (!end) return;
    yield { closed: true };
    position = end.index + end[0].length;
  }
  yield { text: line.slice(position) };
}

/** Only the tags of a <pre> that hold a link or an image. Links such as "#title" are often there for their color. */
export function linksOf(code) {
  const tags = code.match(/<[a-z][^<>]*\s(?:href|src|srcset)=[^<>]*>/gi) ?? [];
  return ` ${tags.filter((tag) => !/\shref=["']#/i.test(tag)).join(' ')} `;
}

/** The language that some tags give to their code, or an empty text. */
export function languageOf(tags) {
  const names = [...tags.matchAll(/\slang=["']?([\w-]+)|[\s"'](?:language|lang|highlight-source)-([\w-]+)/gi)];
  return (names.at(-1)?.[1] ?? names.at(-1)?.[2] ?? '').toLowerCase();
}

/** The text that readers see: without the tags that change its look, and with `&lt;` as `<`. */
export function decodeHtml(text) {
  return text.replace(STYLE, '').replace(/&(\w+|#\w+);/g, (all, name) => ENTITIES[name.toLowerCase()] ?? all);
}

/** Writes `<code>x</code>` as `x` in backticks, except in another language than `languages`. */
export function withBackticks(line, languages) {
  if (!/<code/i.test(line)) return line;
  const codes = findCodes(line);
  let c = 0;
  return line.replace(CODE, (all, code, index) => {
    while (c < codes.length && codes[c].end <= index) c++;
    if (codes[c]?.start < index) return all;
    const tag = all.slice(0, all.indexOf('>') + 1);
    // Some sites show a demo with <code src="demo/basic.tsx">, where the extension is optional.
    if (/\ssrc=["'][^"']*\.\w+["']/i.test(tag) || !languages.has(languageOf(tag))) return all;
    return `\`${decodeHtml(code.replace(/<br\s*\/?>/gi, ' ; ')).replaceAll('`', '')}\``;
  });
}
