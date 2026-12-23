// Reads Markdown text and extracts the commands and paths it mentions.
import { tools } from './tools/index.js';

const SHELL_LANGUAGES = new Set([
  '', 'sh', 'bash', 'zsh', 'shell', 'console', 'shell-session', 'terminal', 'powershell', 'cmd', 'bat',
]);

/**
 * Returns the list of items to check:
 *   { type: 'command', tool, name, cds, line, ... }   a command such as `npm run name`
 *   { type: 'link', path, line }                      the target of a link or image
 *   { type: 'code', path, line }                      a path written in backticks
 * `tool` is a key of `tools`, which may add its own properties. `cds` holds the
 * `cd` commands that come earlier in the same block, as { path, created }.
 * A command written in a sentence also has `mentions`, the other code on its line.
 */
export function extract(text) {
  const items = [];
  const lines = text.split(/\r?\n/);
  const lastCommentEnd = lines.findLastIndex((l) => l.includes('-->'));
  let inComment = false;
  let block = null; // current code block: { fence, shell, pending, ...newBlock() }

  const flush = () => {
    if (block?.pending) items.push(...findCommands(block.pending.text, block, block.pending.line));
    if (block) block.pending = null;
  };

  lines.forEach((raw, index) => {
    const line = index + 1;
    let content = raw;
    if (!block) [content, inComment] = removeComments(raw, inComment, index < lastCommentEnd);
    const fence = content.match(/^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})\s*([^`]*)$/);

    if (block) {
      const closes = fence && fence[2].trim() === ''
        && fence[1][0] === block.fence[0] && fence[1].length >= block.fence.length;
      if (closes) {
        flush();
        block = null;
      } else if (block.shell) {
        // Join a command split over several lines, and report it on its first line.
        const command = block.quoted ? content.replace(/^[\s>]*>\s?/, '') : content;
        block.pending ??= { text: '', line };
        block.pending.text += command.replace(/\\\s*$/, ' ');
        if (!/\\\s*$/.test(command)) flush();
      }
      return;
    }
    if (fence) {
      const language = fence[2].trim().split(/[\s{]/)[0].toLowerCase();
      const quoted = /^\s*>/.test(content);
      block = { fence: fence[1], shell: SHELL_LANGUAGES.has(language), quoted, pending: null, ...newBlock() };
      return;
    }

    // Take inline code out before looking for links.
    const codes = findCodes(content);
    // A line rarely names many folders, so a few are enough.
    const mentions = codes.slice(0, 20).map(({ code }) => code);
    let rest = '';
    let position = 0;
    for (const { code, start, end } of codes) {
      items.push(...findCommands(code, newBlock(), line).map((item) => ({ ...item, mentions })));
      // When the code is the text of a link, checking the link is enough.
      const isLinkText = content[start - 1] === '[' && content.startsWith('](', end);
      if (!isLinkText && looksLikePath(code)) items.push({ type: 'code', path: code, line });
      rest += `${content.slice(position, start)} `;
      position = end;
    }
    rest += content.slice(position);
    for (const target of findTargets(rest)) {
      const path = toLocalPath(target);
      if (path) items.push({ type: 'link', path, line });
    }
  });
  flush();
  return items;
}

/** Finds the inline code of a line, which starts and ends with the same number of backticks. */
function findCodes(text) {
  const marks = [...text.matchAll(/`+/g)];
  // For each mark, the next one of the same length. A regular expression would be
  // very slow on a line full of backticks.
  const next = [];
  const latest = new Map();
  for (let i = marks.length - 1; i >= 0; i--) {
    next[i] = latest.get(marks[i][0].length);
    latest.set(marks[i][0].length, i);
  }
  const codes = [];
  for (let i = 0; i < marks.length; i++) {
    if (next[i] === undefined) continue;
    const start = marks[i].index;
    const last = marks[next[i]];
    const size = last[0].length;
    codes.push({ code: text.slice(start + size, last.index).trim(), start, end: last.index + size });
    i = next[i];
  }
  return codes;
}

const newBlock = () => ({ cds: [], created: new Set(), generator: false });

/** Removes the HTML comments of a line. Returns the text, and whether a comment is still open. */
function removeComments(text, inComment, canContinue) {
  if (!inComment && !text.includes('<!--')) return [text, false];
  let result = '';
  let position = 0;
  if (inComment) {
    const end = text.indexOf('-->');
    if (end === -1) return ['', true];
    position = end + 3;
  }
  const codes = findCodes(text);
  let c = 0;
  let search = position;
  for (;;) {
    const start = text.indexOf('<!--', search);
    if (start === -1) break;
    // Skip over inline code, which may show a comment.
    while (c < codes.length && codes[c].end <= start) c++;
    if (codes[c]?.start < start && codes[c].start >= position) {
      search = codes[c].end;
      continue;
    }
    const end = text.indexOf('-->', start + 4);
    if (end === -1 && !canContinue) break;
    result += text.slice(position, start);
    if (end === -1) return [result, true];
    position = end + 3;
    search = position;
  }
  return [result + text.slice(position), false];
}

// Commands that create a new project, which `cd` then enters.
const GENERATOR = /(?:^|\s)(?:npx|bunx|degit|(?:npm|yarn|pnpm|bun)\s+(?:create|init|dlx)|(?:ng|nest|vue|cargo|rails)\s+(?:new|create))\s/;

/** Finds the commands in some text, and records each `cd` and `mkdir` in `block`. */
function findCommands(text, block, line) {
  const found = [];
  for (const part of text.split(/&&|\|\||[;|]/)) {
    const move = part.match(/^\s*(?:[$>%]\s+)?(cd|mkdir)\s+(?:-\S+\s+)*["']?([^\s"']+)/);
    if (move) {
      const path = move[2].replace(/(.)\/+$/, '$1');
      if (move[1] === 'mkdir') block.created.add(path);
      else block.cds.push({ path, created: block.generator || block.created.has(path) });
      continue;
    }
    if (GENERATOR.test(part)) block.generator = true;
    for (const [tool, { parse }] of Object.entries(tools)) {
      for (const command of parse(part)) {
        found.push({ type: 'command', tool, ...command, cds: [...block.cds], line });
      }
    }
  }
  return found;
}

/** Targets of links and images, in Markdown and in HTML. */
function* findTargets(text) {
  const link = /\]\(\s*(?:<([^>]*)>|((?:[^\s()]|\([^\s()]*\))+))/g;
  for (const m of text.matchAll(link)) yield m[1] ?? m[2];
  const reference = text.match(/^\s{0,3}\[(?!\^)[^\]]+\]:\s*<?([^\s>]+)/);
  if (reference) yield reference[1];
  // Requiring a space before the attribute rules out Vue's `:href`, which holds code.
  for (const m of text.matchAll(/(?<=\s)(?:src|href)\s*=\s*["']([^"']+)["']/gi)) yield m[1];
}

/** Returns the path of a link, or null if it does not point to a project file. */
function toLocalPath(target) {
  if (/^([a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(target)) return null;
  const path = target.replace(/[?#].*$/, '');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
}

/** Strict on purpose: needs a slash and an extension, and no special characters. */
function looksLikePath(code) {
  return /^(\.{1,2}\/)*[\w.-]+(\/[\w.-]+)*\.[a-z][a-z\d]{0,9}$/i.test(code)
    && code.includes('/')
    && !/\d(\.x)+$/i.test(code) // a version, such as api/v1.x.x
    && !/^(www\.|[\w-]+(\.[\w-]+)*\.(com|org|net|io|dev|fr|app|ai|co)\/)/i.test(code);
}
