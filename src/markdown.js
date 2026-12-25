// Reads Markdown text and extracts the commands and paths it mentions.
import { tools } from './tools/index.js';

const SHELL_LANGUAGES = new Set([
  '', 'sh', 'bash', 'zsh', 'fish', 'shell', 'console', 'shell-session', 'shellsession', 'sh-session', 'terminal',
  'powershell', 'pwsh', 'ps1', 'cmd', 'bat', 'batch',
]);

/**
 * Returns the list of items to check:
 *   { type: 'command', tool, name, cds, line, ... }   a command such as `npm run name`
 *   { type: 'link', path, line }                      the target of a link or image
 *   { type: 'code', path, line }                      a path written in backticks
 * `tool` is a key of `tools`, which may add its own properties. `cds` holds the
 * `cd` commands that come earlier in the same block, as { path, created }. When the
 * reader may have gone back to the first folder since, `newCds` holds the later ones.
 * `mentions` is the set of names written as code in the same section of the document,
 * and `section.text` is the text of that section. `sentence` is the text around a command,
 * or just before its block.
 */
export function extract(text) {
  const items = [];
  const lines = text.split(/\r?\n/);
  const lastCommentEnd = lines.findLastIndex((l) => l.includes('-->'));
  let inComment = false;
  let mentions = new Set();
  let section = { text: '' };
  let previous = ''; // the line before, when it belongs to the same paragraph
  let intro = ''; // the last line of text, which often introduces a code block
  let block = null; // current code block: { fence, shell, pending, ...newBlock() }
  let canIndent = true; // four spaces would start a code block: not in a paragraph or a list
  let inList = false;
  // Files that the text says are missing, or made later. It may name them again elsewhere.
  const absent = new Set();

  const flush = () => {
    if (block?.pending) items.push(...findCommands(block.pending.text, block, block.pending.line, mentions, intro));
    if (block) block.pending = null;
  };

  lines.forEach((raw, index) => {
    const line = index + 1;
    let content = raw;
    if (!block) [content, inComment] = removeComments(raw, inComment, index < lastCommentEnd);
    if (block?.indented && /^ {0,3}\S/.test(content)) {
      flush();
      block = null;
      [content, inComment] = removeComments(raw, inComment, index < lastCommentEnd);
    } else if (!block && canIndent && !inList && /^(?: {4}|\t)\s*\S/.test(content)) {
      block = { indented: true, shell: true, pending: null, ...newBlock() };
    }
    canIndent = !content.trim() || /^#{1,6}\s/.test(content);
    if (/^\s{0,3}(?:[-*+]|\d+[.)])\s/.test(content)) inList = true;
    else if (/^\S/.test(content)) inList = false;
    const fence = content.match(/^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})\s*([^`]*)$/);

    if (block) {
      const closes = fence && block.fence && fence[2].trim() === ''
        && fence[1][0] === block.fence[0] && fence[1].length >= block.fence.length;
      if (closes) {
        flush();
        block = null;
      } else if (block.shell) {
        // Join a command split over several lines, and report it on its first line.
        const command = block.quoted ? content.replace(/^[\s>]*>\s?/, '') : content;
        if (block.indented) section.text += `${content}\n`;
        block.pending ??= { text: '', line };
        block.pending.text += command.replace(/\\\s*$/, ' ');
        if (!/\\\s*$/.test(command)) flush();
      }
      return;
    }
    if (fence) {
      const language = fence[2].trim().split(/[\s{]/)[0].toLowerCase();
      const quoted = /^\s*>/.test(content);
      previous = '';
      canIndent = true;
      block = { fence: fence[1], shell: SHELL_LANGUAGES.has(language), quoted, pending: null, ...newBlock() };
      return;
    }

    const isHeading = /^#{1,6}\s/.test(content);
    if (isHeading) {
      mentions = new Set();
      section = { text: '' };
    }
    section.text += `${content}\n`;
    // Take inline code out before looking for links.
    const codes = findCodes(content);
    let rest = '';
    let position = 0;
    for (const { code, start, end } of codes) {
      // A section rarely names many folders, so the first ones are enough.
      if (mentions.size < 50 && /^[\w@./-]+$/.test(code)) mentions.add(code);
      // A limit keeps very long lines fast.
      const nearby = `${start < 120 ? previous.slice(-120) : ''} ${content.slice(Math.max(0, start - 120), start)}`.slice(-120);
      // In "create `a`, `b` and `c`", the verb is about the whole list.
      const before = nearby.replace(LIST, '');
      const after = content.slice(end, end + 120).replace(REST_OF_LIST, '');
      const isMissing = MISSING_BEFORE.test(before) || MISSING_AFTER.test(after)
        || (nearby.endsWith('~~') && after.startsWith('~~'));
      if (!isMissing && !NOT_TO_RUN.test(nearby)) items.push(...findCommands(code, newBlock(), line, mentions, `${nearby} ${after}`));
      const path = code.replace(LINE_NUMBERS, '');
      if (looksLikePath(path)) {
        if (isMissing || TO_CREATE.test(nearby) || (TO_CREATE.test(before) && !ADD.test(before)) || WRITTEN.test(before) || WRITTEN.test(nearby) || MADE_LATER.test(after)) absent.add(path);
        else if (!isLinkText(content, start, end)
          && !OF_READER.test(before) && !EXAMPLE.test(nearby) && !ELSEWHERE.test(after)) {
          items.push({ type: 'code', path, line, section });
        }
      }
      rest += `${content.slice(position, start)} `;
      position = end;
    }
    rest += content.slice(position);
    for (const target of findTargets(rest)) {
      const path = toLocalPath(target);
      if (path) items.push({ type: 'link', path, line });
      // "### [The website](./website)" names the folder of the commands below.
      if (path && isHeading && mentions.size < 50) mentions.add(path);
    }
    previous = content.trim() && !/^#{1,6}\s/.test(content) ? content : '';
    if (content.trim()) intro = content.slice(-300);
  });
  flush();
  return items.filter((item) => item.type !== 'code' || !absent.has(item.path));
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

/** Tells if some code is in the text of a link. Checking the link is then enough. */
function isLinkText(text, start, end) {
  // A limit keeps very long lines fast.
  const before = text.slice(Math.max(0, start - 200), start);
  const after = text.slice(end, end + 200);
  return before.lastIndexOf('[') > before.lastIndexOf(']') && /^[^[\]]*\]\(/.test(after);
}

// `past` counts the `cd` commands that may no longer apply.
const newBlock = () => ({ cds: [], past: 0, created: new Set(), generator: false });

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

// The items of a list around one of them: "`a`, `b` and ", then ", `d` or `e`".
const LIST = /(?:`[^`]+`(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+))+$/;
const REST_OF_LIST = /^(?:(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or)\s+)`[^`]+`)+/;

// Words before the path of a file that the reader has to create: "create a file at `x`".
const TO_CREATE = /\b(?:(?:creat(?:e|es|ing)|add)\s+(?:or\s+(?:update|edit)\s+)?(?:(?:a|an|the|new|file),?\s+)*|(?:creat(?:e|es|ing)|add)\b[^`.;,()]{0,40}(?:\sat|\slike|\ssuch\s+as|:)\s+|\bnew\b[^`.;,()]{0,40}\sfile\s+(?:called|named)\s+|call\s+(?:the|this|your)\s+(?:new\s+)?file\s+|(?:creat(?:e|es|ing)|add)\b[^`.;,()]{0,40}\s(?:called|named)\s+|installed\s+to\s+)$/i;

// "Add `a` and `b` to the list" is often about files that are already there.
const ADD = /\badd\s+$/i;

// Words before a file that a program makes: "writes `x`", "saved to `x`", "copy `a` to `x`".
const WRITTEN = /\b(?:(?:writ(?:e|es|ten|ing)|generat(?:e|es|ed|ing)|emit(?:s|ted)?|sav(?:e|es|ed|ing)|export(?:s|ed)?|outputs?)(?:\b[^`.;,()]{0,40})?\s(?:to|into|as)\s+|(?:writes?|generate[sd]?|emits?|outputs?)\s+(?:(?:a|an|the|new|file)\s+)*|(?:copy|rename)\s+`[^`]+`\s+(?:file\s+)?(?:to|into|as)\s+|(?:copy|rename|move|download)\s+(?:it|them)\s+(?:to|into|as)\s+)$/i;

// Words after a file that may not be there: "`x` is generated by", "if `x` exists".
const MADE_LATER = /^(?:\s+file)?,?\s+(?:(?:which|that)\s+)?(?:exists?\b|(?:is|are|gets?|will\s+be)\s+(?:auto(?:matically)?[\s-]*)?(?:generated|created|written|produced|(?:git-?)?ignored|optional)\b)/i;

// Words after a file of another project: "`x` in your app", "`x` in the backend repository".
const ELSEWHERE = /^(?:\s+file)?\s+(?:in|inside|from|of)\s+(?:your\b|(?:the\s+)?(?!(?:the|this|our|same|main|root|current|whole|git|github)\s)[\w@/.-]+\s+(?:repo|repository|source\s+tree|codebase|fork)\b)/i;

// Words before a file of the reader's project: "in your `x`", "your plugin's `x`", "e.g. `x`", or of
// the original project: "upstream's `x`". Also the examples of a pattern: "`*.js` matches `x`".
const OF_READER = /(?:\byour(?:\s+[\w-]+['’]s)?|\bupstream(?:['’]s)?|\bmatches|\bnot\s+match|\be\.g\.,?|\bfor example,?(?:\s+as)?)\s+$/i;

// "Examples: `x` for icons, `y` for fonts".
const EXAMPLE = /\bexamples?\**:\**\s+(?:`[^`]*`[^`]*)*$/i;

// Words around something that the text itself says is missing: "replaces `x`", "there is
// no `x`", "`x` was removed".
const MISSING_BEFORE = /(?<![a-z])(?:(?:replace[sd]|remov(?:ed|ing)|delet(?:ed|ing)|renamed|formerly|there\s+(?:is|was)\s+(?:\w+\s+)?\**no|(?:has|have)\s+no|no\s+longer\s+an?y?)\s+(?:the\s+)?|(?:does|do)(?:\s+not|n['’]t)[*_]*\s+(?:include|have|contain)\s+(?:(?:an?|any|the)\s+)?)$/i;
const MISSING_AFTER = /^(?:\s+(?:file|script|command|folder))?,?\s+(?:(?:which|that)\s+)?(?:(?:is|are|was|were|has\s+been)\s+(?:gone|removed|deleted|renamed|retired|no[t\s]+(?:longer\s+)?in)|no\s+longer\s+exists?|does\s*n[o'’]t\s+exist)\b|^\s+(?:deleted|removed)[,.;)]|^[^|]*\|\s*(?:deleted|removed)\b/i;

// Words before a command that must not be run, or before a list of them.
const NOT_TO_RUN = /\b(?:must\s+not|do\s+not|don['’]t|never)\s+(?:run|use)\b[^.;:`]*(?:`[^`]*`(?:,|,?\s+(?:or|and))\s+)*$/i;

// Lines of a file: `src/a.js:42`, `src/a.js:4-9` or `src/a.js#L42`. The limits keep long lines fast.
const LINE_NUMBERS = /(?::\d{1,7}(?:[-:,]\d{1,7}){0,9}|#L\d{1,7}(?:-L?\d{1,7})?)$/;

// Commands that run on another computer, or in a container with its own folders.
const ELSEWHERE_COMMAND = /^\s*(?:[$>%#]\s+)?(?:sudo\s+)?(?:docker|docker-compose|podman|kubectl|ssh|echo|printf)\s/;

// Commands that create a new project, which `cd` then enters.
const GENERATOR = /(?:^|\s)(?:npx|bunx|degit|(?:npm|yarn|pnpm|bun)\s+(?:create|init|dlx)|(?:ng|nest|vue|cargo|rails)\s+(?:new|create))\s/;

/** Finds the commands in some text, and records each `cd` and `mkdir` in `block`. */
function findCommands(text, block, line, mentions, sentence) {
  const found = [];
  let moved = false; // the line ends with `cd` or `mkdir`
  const before = block.cds.length;
  // After an empty line, or after `cd x && command`, the reader may start again from
  // the first folder.
  if (!text.trim()) block.past = before;
  for (const part of text.split(/&&|\|\||[;|]/)) {
    if (/^\s*(?:[$>%]\s+)?popd\b/.test(part)) block.cds.pop();
    const move = part.match(/^\s*(?:[$>%]\s+)?\(?\s*(cd|pushd|mkdir)\s+(?:-\S+\s+)*(?:"([^"]+)"|'([^']+)'|([^\s"')]+))/);
    if (move) {
      const path = (move[2] ?? move[3] ?? move[4]).replace(/(.)\/+$/, '$1');
      if (move[1] === 'mkdir') block.created.add(path);
      else block.cds.push({ path, created: block.generator || block.created.has(path) });
      moved = true;
      continue;
    }
    moved = false;
    if (ELSEWHERE_COMMAND.test(part)) {
      // An open quote means that the next commands also run there: ssh host "cd x && make".
      if ((part.match(/["']/g) ?? []).length % 2) break;
      continue;
    }
    if (GENERATOR.test(part)) block.generator = true;
    for (const [tool, { parse }] of Object.entries(tools)) {
      for (const command of parse(part)) {
        const newCds = block.past ? block.cds.slice(block.past) : undefined;
        found.push({ type: 'command', tool, ...command, cds: [...block.cds], newCds, mentions, sentence, line });
      }
    }
  }
  if (block.cds.length > before) {
    if (!moved) block.past = block.cds.length;
    // The reader stays in the folder, maybe until the next block of the section.
    else if (mentions.size < 50) mentions.add(block.cds.at(-1).path);
  }
  return found;
}

/** Targets of links and images, in Markdown and in HTML. */
function* findTargets(text) {
  // Only a title may follow the target: `[a](some words)` is not a link.
  const link = /\]\(\s*(?:<([^>]*)>|((?:[^\s()]|\([^\s()]*\))+)(?=\s*\)|\s+["'(]|\s*$))/g;
  for (const m of text.matchAll(link)) yield m[1] ?? m[2];
  const reference = text.match(/^\s{0,3}\[(?!\^)[^\]]+\]:\s*<?([^\s>]+)>?(?=\s+["'(]|\s*$)/);
  if (reference) yield reference[1];
  // Requiring a space before the attribute rules out Vue's `:href`, which holds code. Spaces
  // around `=` mean settings, such as TOML, rather than HTML.
  for (const m of text.matchAll(/(?<=\s)(?:src|href)=["']([^"']+)["']/gi)) yield m[1];
  // `srcset` holds a list, where a size may follow each image: "a.png 1x, b.png 2x".
  for (const m of text.matchAll(/(?<=\s)srcset=["']([^"']+)["']/gi)) {
    for (const image of m[1].split(/,\s+/)) yield image.trim().split(/\s/)[0];
  }
}

/** Returns the path of a link, or null if it does not point to a project file. */
function toLocalPath(target) {
  if (/^([a-z][a-z\d+.-]*:|\/\/|#|\?)/i.test(target)) return null;
  // The address of a page, such as `./button?tab=api`, or some code, such as `[f](a,b)`.
  if (/^[^?#]*\/[^./?#]+\/?\?(?!raw|plain)/.test(target) || /^\w+(,\w+)+$/.test(target)) return null;
  // `\_` and `&amp;` stand for `_` and `&`.
  const path = target.replace(/&amp;/g, '&').replace(/\\([!-/:-@[-`{-~])/g, '$1').replace(/[?#].*$/, '');
  if (!path) return null;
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
