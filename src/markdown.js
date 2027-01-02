// Reads Markdown text and extracts the commands and paths it mentions.
import { closesPre, decodeHtml, languageOf, linksOf, opensPre, readPre, withBackticks } from './html.js';
import { tools } from './tools/index.js';

const SHELL_LANGUAGES = new Set([
  '', 'sh', 'bash', 'zsh', 'fish', 'shell', 'console', 'shell-session', 'shellsession', 'sh-session', 'terminal',
  'powershell', 'pwsh', 'ps1', 'cmd', 'bat', 'batch',
]);

/**
 * Returns the list of items to check:
 *   { type: 'command', tool, name, cds, line, ... }   a command such as `npm run name`
 *   { type: 'link', path, line, isPrivate }           the target of a link or image. The text may
 *                                                     say that only the author has this file
 *   { type: 'heading', path, anchor, line }           the heading that a link points to, with
 *                                                     an empty path when it is in the document.
 *                                                     `isBroken` when the link is badly written
 *   { type: 'code', path, line }                      a path written in backticks or in <code>
 * `tool` is a key of `tools`, which may add its own properties. `cds` holds the
 * `cd` commands that come earlier in the same block, as { path, created, cloned }. When the
 * reader may have gone back to the first folder since, `newCds` holds the later ones.
 * `mentions` is the set of names written as code in the same section of the document,
 * and `section.text` is the text of that section. `section.outputs` lists what its commands make. `sentence` is the text around a command,
 * or just before its block. `setting` tells if a path comes after the name of a setting.
 * `owner` is the name of the project that a file or a command seems to belong to, and `target`
 * the path of a link to GitHub in the same line of a table.
 */
export function extract(text) {
  const items = [];
  const lines = text.split(/\r?\n/);
  const lastPreEnd = lines.findLastIndex(closesPre);
  const lastCommentEnd = lines.findLastIndex((l) => l.includes('-->'));
  let inComment = false;
  let mentions = new Set();
  let section = { text: '' };
  let previous = ''; // the line before, when it belongs to the same paragraph
  let intro = ''; // the last line of text, which often introduces a code block
  let block = null; // current code block: { fence, shell, pending, ...newBlock() }
  let pre = null; // current <pre>: { shell, literal, quoted, pending, ...newBlock() }
  let canIndent = true; // four spaces would start a code block: not in a paragraph or a list
  let inList = false;
  // Files that the text says are missing, or made later. It may name them again elsewhere.
  const absent = new Set();

  const flush = (code = block) => {
    for (const [, made] of (code?.pending?.text ?? '').matchAll(OUTPUT)) (section.outputs ??= []).push(made);
    if (code?.pending) items.push(...findCommands(code.pending.text, code, code.pending.line, mentions, intro, section));
    if (code) code.pending = null;
  };
  // Joins a command split over several lines, to report it on its first line.
  const addCode = (code, text, line) => {
    code.pending ??= { text: '', line };
    code.pending.text += text.replace(/\\\s*$/, ' ');
    if (!/\\\s*$/.test(text)) flush(code);
  };

  lines.forEach((raw, index) => {
    const line = index + 1;
    let content = raw;
    if (!block) [content, inComment] = removeComments(raw, inComment, index < lastCommentEnd);
    if (block?.indented && /^ {0,3}\S/.test(content)) {
      flush();
      block = null;
      [content, inComment] = removeComments(raw, inComment, index < lastCommentEnd);
    } else if (!block && !pre && canIndent && !inList && /^(?: {4}|\t)\s*\S/.test(content)) {
      block = { indented: true, shell: true, pending: null, ...newBlock() };
    }
    // An empty line ends the HTML around a <pre>, and Markdown starts again.
    if (pre && !pre.literal && !content.replace(/^[\s>]+/, '')) {
      flush(pre);
      pre = null;
    }
    if (!block && (pre || opensPre(content))) {
      const isInside = Boolean(pre);
      let outside = '';
      for (const part of readPre(content, isInside, index < lastPreEnd)) {
        if (part.opening !== undefined) {
          const literal = /^[\s>]*$/.test(part.before) && !/^\s*</.test(previous);
          pre = { shell: SHELL_LANGUAGES.has(languageOf(part.opening)), literal, quoted: /^\s*>/.test(content), pending: null, ...newBlock() };
        } else if (part.code !== undefined) {
          section.text += `${part.code}\n`;
          // The links of a <pre> still work.
          outside += linksOf(part.code);
          const code = pre.quoted ? part.code.replace(/^[\s>]*>\s?/, '') : part.code;
          if (pre.shell) for (const command of code.split(/<br\s*\/?>/i)) addCode(pre, decodeHtml(command), line);
        } else if (part.closed) {
          flush(pre);
          pre = null;
        } else outside += part.text;
      }
      content = outside;
      if (isInside && !content.trim()) return;
    }
    canIndent = !content.trim() || /^#{1,6}\s/.test(content);
    if (/^\s{0,3}(?:[-*+]|\d+[.)])\s/.test(content)) inList = true;
    else if (/^\S/.test(content)) inList = false;
    const fence = content.match(/^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})\s*([^`]*)$/);

    if (block) {
      if (block.fence && closesFence(content, block.fence)) {
        flush();
        block = null;
      } else if (block.shell) {
        const command = block.quoted ? content.replace(/^[\s>]*>\s?/, '') : content;
        if (block.indented) section.text += `${content}\n`;
        addCode(block, command, line);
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

    // From here, `<code>` is the same as backticks.
    content = withBackticks(content, SHELL_LANGUAGES);
    const isHeading = /^#{1,6}\s/.test(content);
    if (isHeading) {
      mentions = new Set();
      section = { text: '' };
      // "### Admin site (admin-web)" names the folder of the commands below.
      for (const [, name, folder] of content.slice(0, 200).matchAll(/([\w@.]+(?:[-/][\w@.]+)+)|\(([\w.]+)\)/g)) mentions.add(name ?? folder);
    }
    section.text += `${content}\n`;
    // Take inline code out before looking for links.
    const codes = findCodes(content);
    const target = content.match(GITHUB_TARGET)?.[1];
    let rest = '';
    let position = 0;
    for (const { code, start, end } of codes) {
      // A section rarely names many folders, so the first ones are enough.
      if (mentions.size < 50 && /^[\w@./-]+$/.test(code)) mentions.add(code);
      // A limit keeps very long lines fast.
      const nearby = `${start < 120 ? previous.slice(-120) : ''} ${content.slice(Math.max(0, start - 120), start)}`.slice(-120);
      // In "create `a`, `b` and `c`", the verb is about the whole list.
      const before = nearby.replace(LIST, '');
      const after = content.slice(end, end + 120).replace(REST_OF_LIST, '').replace(/<\/td>\s*<td\b[^<>]*>/i, '|');
      const owner = (before.match(OWNER_BEFORE) ?? after.match(OWNER_AFTER))?.[1];
      const isMissing = MISSING_BEFORE.test(before) || MISSING_AFTER.test(after)
        || TO_DELETE.test(content.slice(0, start)) || (nearby.endsWith('~~') && after.startsWith('~~')) || /<(?:del|s|strike)>$/i.test(nearby);
      // An example, or a file of another project.
      const isOther = OF_READER.test(before) || OTHER_REPO.test(nearby) || EXAMPLE.test(nearby) || ELSEWHERE.test(after) || AT_COMMIT.test(nearby) || AT_COMMIT.test(before);
      if (!isMissing && !/^\s+there\b/.test(after) && !NOT_TO_RUN.test(nearby) && !SUCH_AS.test(before) && !OTHER_REPO.test(nearby)
        && !HAS_PASSED.test(content.slice(end, end + 40)) && !PASSED.test(nearby) && !RATHER_THAN.test(nearby) && !IF_DEFINED.test(after)) {
        const around = `${nearby} ${content.slice(end, end + 120)}`; // with the rest of a list
        items.push(...findCommands(code, newBlock(), line, mentions, `${nearby} ${after}`, section)
          // A path alone is checked below.
          .filter((command) => command.tool !== 'file' || !(command.name === code || isOther || /\b(?:such\s+as|like)\s+$/i.test(nearby)))
          .map((command) => ({ ...command, around, owner, target })));
      }
      const path = code.replace(LINE_NUMBERS, '');
      if (looksLikePath(path)) {
        if (isMissing || TO_CREATE.test(nearby) || (TO_CREATE.test(before) && !ADD.test(before)) || WRITTEN.test(before) || WRITTEN.test(nearby) || MADE_LATER.test(after) || PLANNED.test(after)
          || isTitleOfCode(content, lines, index)) absent.add(path);
        else if (!isOther && !isLinkText(content, start, end)) {
          items.push({ type: 'code', path, line, section, setting: SETTING.test(before), place: after.match(IN_PLACE)?.[1], owner, target });
        }
      }
      rest += `${content.slice(position, start)} `;
      position = end;
    }
    rest += content.slice(position);
    const optional = rest.match(IF_LINK_EXISTS)?.[1];
    const decorations = new Set([...rest.matchAll(DECORATION)].map((m) => m[1] ?? m[2] ?? m[3]));
    for (const target of findTargets(rest)) {
      const path = target === optional || TODO.test(rest) ? null : toLocalPath(target);
      if (path) items.push({ type: 'link', path, line, isPrivate: PRIVATE.test(rest) });
      const anchor = toAnchor(target);
      if (anchor && (path || target.startsWith('#')) && !decorations.has(target)) items.push({ type: 'heading', path: path ?? '', anchor, line });
      // "### [The website](./website)" names the folder of the commands below.
      if (path && isHeading && mentions.size < 50) mentions.add(path);
    }
    for (const [, anchor] of rest.matchAll(BROKEN_ANCHOR)) items.push({ type: 'heading', path: '', anchor, isBroken: true, line });
    previous = content.trim() && !/^#{1,6}\s/.test(content) ? content : '';
    if (content.trim()) intro = content.slice(-300);
  });
  flush();
  flush(pre);
  return items.filter((item) => !(item.type === 'code' && absent.has(item.path)) && !(item.tool === 'file' && absent.has(item.name)));
}

/** Tells if a line ends a code block. After a list marker, as in a JSDoc comment, it is still code. */
export function closesFence(line, fence) {
  const mark = line.match(/^[\s>]*(`{3,}|~{3,})\s*$/)?.[1];
  return mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length;
}

/** Finds the inline code of a line, which starts and ends with the same number of backticks. */
export function findCodes(text) {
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
  // Not after `<a id="x">` in backticks, or a tag that only gives a name to a place.
  if (/<a\s(?:[^<>`]*\s)?href=[^<>`]*>(?:(?!<\/a>)[^`])*$/i.test(before)) return true;
  return before.lastIndexOf('[') > before.lastIndexOf(']') && /^[^[\]]*\]\(/.test(after);
}

/** Tells if a line only holds a path, just above a code block: the content of a file to write. */
function isTitleOfCode(content, lines, index) {
  // It may be the title of a part to unfold: <summary>`src/a.js`</summary>.
  const isSummary = /<summary\b/i.test(content);
  const title = isSummary ? content.replace(/<\/?(?:details|summary|b|strong|i|em|h[1-6])(?:\s[^<>]*)?>/gi, '') : content;
  // It may also end this title: <summary>Full example (`src/a.js`)</summary>.
  const isTitle = isSummary ? /(?:^[\s>]*|[(（])`[^`]+`[\s:*)）]*$/ : /^[\s>#*\d.)-]*`[^`]+`[\s:*]*$/;
  if ((!isSummary && lines[index - 1]?.trim()) || !isTitle.test(title)) return false;
  const next = lines[index + 1]?.trim() ? lines[index + 1] : lines[index + 2];
  return /^[\s>]*(?:<pre\b|`{3,}|~{3,})(?!\s*(?:bash|sh|shell|zsh|console|powershell)\b)/.test(next ?? '');
}

// `past` counts the `cd` commands that may no longer apply.
const newBlock = () => ({ cds: [], past: 0, created: new Set(), generator: false, cloned: false });

/** Removes the HTML comments of a line. Returns the text, and whether a comment is still open. */
export function removeComments(text, inComment, canContinue) {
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
const LIST = /(?:`[^`]+`(?:\s*[,、]\s*(?:(?:and|or)\s+)?|\s+(?:and|or|\+)\s+))+$/;
const REST_OF_LIST = /^(?:(?:\s*[,、]\s*(?:(?:and|or)\s+)?|\s+(?:and|or|\+)\s+)`[^`]+`)+/;

// Words before the path of a file that the reader has to create: "create a file at `x`".
const TO_CREATE = /\b(?:(?:creat(?:e|es|ing)|add)\s+(?:or\s+(?:update|edit)\s+)?(?:(?:a|an|the|new|file),?\s+)*|(?:creat(?:e|es|ing)|add)\b[^`.;,()]{0,40}(?:\sat|\slike|\ssuch\s+as|:)\s+|\bnew\b[^`.;,()]{0,40}\sfile\s+(?:called|named)\s+|\ba\s+new\s+|call\s+(?:the|this|your)\s+(?:new\s+)?file\s+|\bsave\s+|(?:creat(?:e|es|ing)|add)\b[^`.;,()]{0,40}\s(?:called|named)\s+|installed\s+to\s+)$/i;

// "Add `a` and `b` to the list" is often about files that are already there.
const ADD = /\badd\s+$/i;

// Words before a file that a program makes: "writes `x`", "saved to `x`", "copy `a` to `x`".
const WRITTEN = /\b(?:(?:writ(?:e|es|ten|ing)|generat(?:e|es|ed|ing)|emit(?:s|ted)?|sav(?:e|es|ed|ing)|export(?:s|ed)?|outputs?)(?:\b[^`.;,()]{0,40})?\s(?:to|into|as)\s+|(?:writes?|generate[sd]?|emits?|outputs?)\s+(?:(?:a|an|the|new|file)\s+)*|(?:copy|rename)\s+`[^`]+`\s+(?:file\s+)?(?:to|into|as)\s+|(?:copy|rename|move|download)\s+(?:it|them)\s+(?:to|into|as)\s+)$|(?:[写存](?:进|入|到)|保存[到为]|生成)\s*$/i;

// Words after a file that may not be there: "`x` is generated by", "if `x` exists".
const MADE_LATER = /^(?:\s+file)?,?\s+(?:(?:which|that)\s+)?(?:exists?\b|(?:is|are|gets?|will\s+be)\s+(?:auto(?:matically)?[\s-]*)?(?:generated|created|written|produced|(?:git-?)?ignored|optional|absent|missing)\b)|^,?\s+\(?if\s+(?:present|any|available|it\s+exists|there\s+is\s+one|(?:the|your)\s+(?:repo|repository|project)\s+has\s+(?:one|it))\b|^\s+\(create\s+it\b/i;

// The folder or file that a command makes: `xo db -o models`. A source folder also holds files written by people.
const OUTPUT = /\s(?:-o|--out(?:put)?(?:-?(?:dir|file|path))?)[\s=]+["']?(?:\.\/)*(?!(?:src|app|lib)\/*["']?(?:\s|$))(\w[\w./-]*?)\/*["']?(?=\s|$)/g;

// Words after a file of another project: "`x` in your app", "`x` in the backend repository". Also
// of another version: "`x` in pull request 12", "`x`, not on main yet", "`x`, `<full name of a commit>`".
const ELSEWHERE = /^(?:\s+file)?\s+(?:in|inside|from|of)\s+(?:your\b|(?:that|the)\s+installed\b|(?:the\s+)?(?!(?:the|this|our|same|main|root|current|whole|git|github)\s)[\w@/.-]+\s+(?:repo|repository|source\s+tree|codebase|fork)\b)|^\s+on\s+(?:the\s+)?branch\b|^\s+there\b(?!\s+(?:are|is\s+(?:an?|no|one)|was|were)\b)|^\s+in\s+(?:pull\s+request|PR)\s+#?\d|^[^`.|]{0,40}\bnot\s+(?:yet\s+)?(?:on|merged\s+into)\s+`?(?:main|master)\b|^[^`.|]{0,12}`[\da-f]{40}`|^,?\s+(?:in|at)\s+(?:the\s+)?tag\s+`/i;

// The folder or the project named after a file: "`x` in `../other`".
const IN_PLACE = /^(?:\s+file)?\s+(?:in|from|inside)\s+`([^`\s]+)`/i;

// A file as it was at one commit: "at commit `1a2b3c4`, `x`" or "in Git history at `1a2b3c4`, `x`".
const AT_COMMIT = /\b(?:commit|history\s+at)\s+`[\da-f]{7,40}`(?:[,:]|\s+is)?\s+\(?$/i;

// Words before a file of the reader's project: "in your `x`", "your plugin's `x`", "e.g. `x`", or of
// the original project: "upstream's `x`". Also the examples of a pattern: "`*.js` matches `x`".
const OF_READER = /(?:\byour(?:\s+own|\s+[\w-]+['’]s)?|\b(?:that|each|every)\s+(?:folder|project|repo|repository|package|plugin|app)['’]s|\bupstream(?:['’]s)?|\bmatches|\bnot\s+match|\be\.g\.,?|\bfor example,?(?:\s+as)?)\s+$/i;

// Words before a file or a command of another project: "their own `x`", or after a link to its
// repository: "[tool](https://github.com/owner/tool) `x`".
const OTHER_REPO = /(?:\btheir\s+own|\]\(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?\))\s+$/i;

// The other project that a file or a command belongs to: "vite-task's `x`" or "`x` in mobends-api".
const OWNER_BEFORE = /(?:^|[\s(])([a-z][\w.]*(?:-[\w.]+)+)['’]s?\s+$/i;
const OWNER_AFTER = /^\s+in\s+([a-z][a-z\d]*(?:-[a-z\d]+)+)(?=[,;)]|\.(?:\s|$)|$)/i;

// In a table, a link to a folder or a file on GitHub, which may be in another repository.
const GITHUB_TARGET = /^\s*\|.*\]\(https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:tree|blob)\/[\w.-]+\/([\w./-]+)/;

// "Examples: `x` for icons, `y` for fonts", or "a longer path, such as `x`". But "the files such
// as `x`" are often real.
const EXAMPLE = /\bexamples?\**:\**\s+(?:`[^`]*`[^`]*)*$|\b(?:an?|another)\s[^`.;()]{0,80}\ssuch\s+as\s+$/i;

// Words around something that the text itself says is missing: "replaces `x`", "there is
// no `x`", "`x` was removed".
const MISSING_BEFORE = /(?<![a-z])(?:(?:replace[sd]|replacing|instead\s+of|remov(?:es|ed|ing)|delet(?:es|ed|ing)|renamed|formerly|(?:there\s+(?:is|was)|with)\s+(?:\w+\s+)?\**no|(?:has|have|defines?)\s+no|(?<=(?:^|[.(:;])\s*)no|no\s+longer\s+an?y?)\s+(?:the\s+)?|(?:does|do)(?:\s+not|n['’]t)[*_]*\s+(?:include|have|contain)\s+(?:(?:an?|any|the)\s+)?|(?:removed|deleted)\b[^`.;:]{0,60}:\s+)$|(?:删除|移除|删掉)了?\s*$/i;
const MISSING_AFTER = /^(?:\s+(?:file|script|command|folder))?,?\s+(?:(?:which|that)\s+)?\**(?:(?:is|are|was|were|has\s+been)\s+\**(?:(?:also|now|already)\s+)?(?:gone|removed|deleted|renamed|retired|no[t\s]+(?:longer\s+)?in)|no\s+longer\s+exists?|does\s*n[o'’]t\s+exist)\b|^\s+@\s+`?[\da-f]{7,40}\b|^\s+(?:is|are)\s+not\s+(?:included|bundled|shipped)\b|^\s+(?:deleted|removed)(?:[,.;)]|\s+\()|^\s*[(（]?(?:仓库)?已(?:删|移除)|^\s*[을를]\s*삭제|^[^|]*\|\s*(?:deleted|removed)\b/i;

// "- Delete `x`", in a list of steps.
const TO_DELETE = /^\s*(?:[-*+]|\d+[.)])\s+(?:\[.\]\s+)?\**(?:delete|remove)\**:?\**\s+(?:the\s+)?$/i;

// The next column of a table of planned changes.
const PLANNED = /^[^|`]*\|\s*\**(?:NEW|CREATE|ADD|DELETE)\b/;

// "- TODO: [x](x.md)", a page to write.
const TODO = /^\s*[-*+]\s+(?:\[.\]\s+)?\**TODO\b/;

// "If [x](x) exists".
const IF_LINK_EXISTS = /\bif\s+(?:the\s+)?\[[^[\]]{0,200}\]\(([^\s()]{1,300})\)\s+exists\b/i;

// Words before a command that is only an example.
const SUCH_AS = /(?:\be\.g\.,?|\(usually)\s+$/i;

// Words before a command that must not be run, or before a list of them.
const NOT_TO_RUN = /\b(?:must\s+not|do\s+not|don['’]t|never)\s+(?:continue\s+|keep\s+)?(?:run(?:ning)?|us(?:e|ing))\b[^.;:`]*(?:`[^`]*`(?:,|,?\s+(?:or|and))\s+)*$/i;

// "Run `npm run test`, not `npm test`", or "`npm run check` if the package defines it".
const RATHER_THAN = /[,(]\s+not\s+$/i;
const IF_DEFINED = /^[^`.;|]{0,60}\bif\s+(?:it|they|(?:the|that|this)\s+(?:package|project|script))\s+(?:(?:defines?|exists?)\b|has\s+(?:it|one|this|that)\b)/i;

// The result of a command that was run at another time: "| `npm run lint` | Passed |", "`npm test`: PASS"
// or "Passed: `npm run lint`". Not "`npm test` must pass".
const HAS_PASSED = /^\s*(?:(?:[|:]|[-–—]+|→)\s*[*✅]*\s*pass(?:ed)?|passed)\b/i;
const PASSED = /(?:^|[-*+.|])\s*\**passed\**:\**\s+$/i;

// Links to `#name` that lead nowhere on purpose: around an image, or with a title, as in the
// lists of contributors.
const DECORATION = /\)\]\((#[^\s)]+)|\]\((#[^\s)]+)\s+["']|\shref=["'](#[^"']+)["'](?:[^<>]*\stitle=|[^<>]*>\s*(?:<img|$))/gi;

// Links to a heading with spaces, or with `#` before a full address. GitHub does not make a link of them.
const BROKEN_ANCHOR = /(?<!\))\]\(#(https?:\/\/[^\s()"']{1,300}|[^\s()"'<>{}=/][^()"'<>{}=/]{0,200}\s[^\s()"'<>{}=/][^()"'<>{}=/]{0,200})\)/g;

// "[plan](.internal/plan.md) (local only)".
const PRIVATE = /\blocal(?:ly)?[\s-]+only\b|\bnot\s+(?:committed|tracked|public)\b|\bgit-?ignored\b|\bprivate\b/i;

// The name of a setting, just before its value.
const SETTING = /`[A-Z][A-Z\d]*(?:_[A-Z\d]+)+`\s*(?:\||=|:|\(default:?)\s*$/;

// Lines of a file: `src/a.js:42`, `src/a.js:4-9` or `src/a.js#L42`. The limits keep long lines fast.
const LINE_NUMBERS = /(?::\d{1,7}(?:[-:,]\d{1,7}){0,9}|#L\d{1,7}(?:-L?\d{1,7})?)$/;

// Commands that run on another computer, or in a container with its own folders.
const ELSEWHERE_COMMAND = /^\s*(?:[$>%#]\s+)?(?:sudo\s+)?(?:docker|docker-compose|podman|kubectl|ssh|echo|printf)\s/;

// Commands that create a new project, which `cd` then enters.
const GENERATOR = /(?:^|\s)(?:npx|bunx|degit|(?:npm|yarn|pnpm|bun)\s+(?:create|init|dlx)|(?:ng|nest|vue|cargo|rails)\s+(?:new|create))\s/;

/** Finds the commands in some text, and records each `cd` and `mkdir` in `block`. */
function findCommands(text, block, line, mentions, sentence, section) {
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
      else {
        block.cds.push({ path, created: block.generator || block.created.has(path), cloned: block.cloned });
        block.cloned = false;
      }
      moved = true;
      continue;
    }
    moved = false;
    if (ELSEWHERE_COMMAND.test(part)) {
      // An open quote means that the next commands also run there: ssh host "cd x && make".
      if ((part.match(/["']/g) ?? []).length % 2) break;
      continue;
    }
    // A command may be the value of an option: deploy --cmd "cd ../.. && npm run build".
    const quoted = part.match(/\s["']cd\s+([^\s"'`]+)\s*$/);
    if (quoted) block.cds.push({ path: quoted[1], created: false, cloned: false });
    if (GENERATOR.test(part)) block.generator = true;
    if (/\bgit\s+clone\s/.test(part)) block.cloned = true;
    for (const [tool, { parse }] of Object.entries(tools)) {
      for (const command of parse(part)) {
        const newCds = block.past ? block.cds.slice(block.past) : undefined;
        found.push({ type: 'command', tool, ...command, cds: [...block.cds], newCds, mentions, sentence, section, line });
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
  const link = /\]\(\s*(?:<([^>]*)>|(?!<)((?:[^\s()]|\([^\s()]*\))+))(?=\s*\)|\s+["']|\s+\([^()]{0,300}\)\s*\)|\s*$)/g;
  for (const m of text.matchAll(link)) yield m[1] ?? m[2];
  const reference = text.match(/^\s{0,3}\[(?!\^)[^\]]+\]:\s*<?([^\s>]+)>?(?=\s+["'(]|\s*$)/);
  // Some tools use `[text]: sh-start` as a mark.
  if (reference && !/^[a-z]+-(?:start|end)$/.test(reference[1])) yield reference[1];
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
  return decode(unescape(target).replace(/[?#].*$/, '')) || null;
}

const unescape = (target) => target.replace(/&amp;/g, '&').replace(/\\([!-/:-@[-`{-~])/g, '$1');

function decode(address) {
  try {
    return decodeURIComponent(address);
  } catch {
    return address;
  }
}

/** Returns the end of a link such as `guide.md#install`, or null if it cannot name a heading. */
function toAnchor(target) {
  const anchor = decode(unescape(target).match(/#(.+)$/)?.[1] ?? '');
  // Lines (`#L10`), the state of a page (`#tab=api`, `#/guide`), and the top of the page.
  return /^L\d+|[/=~{}<>]|^top$/.test(anchor) || !/[\p{L}\p{N}]/u.test(anchor) ? null : anchor;
}

/** Strict on purpose: needs a slash and an extension, and no special characters. */
function looksLikePath(code) {
  return /^(\.{1,2}\/)*[\w.-]+(\/[\w.-]+)*\.[a-z][a-z\d]{0,9}$/i.test(code)
    && code.includes('/')
    && !/\d(\.x)+$/i.test(code) // a version, such as api/v1.x.x
    && !/^(www\.|[\w-]+(\.[\w-]+)*\.(com|org|net|io|dev|fr|app|ai|co)\/)/i.test(code);
}
