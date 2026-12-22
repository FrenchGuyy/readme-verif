// Reads Markdown text and extracts the commands and paths it mentions.

const SHELL_LANGUAGES = new Set([
  '', 'sh', 'bash', 'zsh', 'shell', 'console', 'shell-session', 'terminal', 'powershell', 'cmd', 'bat',
]);

/**
 * Returns the list of items to check:
 *   { type: 'script', tool, short, name, cds, line }   a command such as `npm run name`
 *   { type: 'link', path, line }                       the target of a link or image
 *   { type: 'code', path, line }                       a path written in backticks
 * `cds` holds the `cd folder` commands that come earlier in the same block.
 */
export function extract(text) {
  const items = [];
  let block = null; // current code block: { fence, shell, cds }

  // Blank out HTML comments, keeping line breaks so line numbers stay right.
  const withoutComments = text.replace(/<!--[\s\S]*?-->/g, (c) => c.replace(/[^\n]/g, ' '));

  withoutComments.split(/\r?\n/).forEach((content, index) => {
    const line = index + 1;
    const fence = content.match(/^[\s>]*(?:(?:[-*+]|\d+[.)])\s+)?(`{3,}|~{3,})\s*([^`]*)$/);

    if (block) {
      const closes = fence && fence[2].trim() === ''
        && fence[1][0] === block.fence[0] && fence[1].length >= block.fence.length;
      if (closes) block = null;
      else if (block.shell) items.push(...findCommands(content, block.cds, line));
      return;
    }
    if (fence) {
      const language = fence[2].trim().split(/[\s{]/)[0].toLowerCase();
      block = { fence: fence[1], shell: SHELL_LANGUAGES.has(language), cds: [] };
      return;
    }

    // Take inline code out before looking for links.
    const rest = content.replace(/(`+)(.+?)\1(?!`)/g, (_, __, code) => {
      items.push(...findCommands(code, [], line));
      if (looksLikePath(code.trim())) {
        items.push({ type: 'code', path: code.trim(), line });
      }
      return ' ';
    });
    for (const target of findTargets(rest)) {
      const path = toLocalPath(target);
      if (path) items.push({ type: 'link', path, line });
    }
  });
  return items;
}

/** Finds the npm, pnpm and yarn commands in some text, and records each `cd` in `cds`. */
function findCommands(text, cds, line) {
  const found = [];
  for (const part of text.split(/&&|\|\||[;|]/)) {
    const cd = part.match(/^\s*(?:[$>%]\s+)?cd\s+["']?([^\s"']+)/);
    if (cd) {
      cds.push(cd[1]);
      continue;
    }
    for (const m of part.matchAll(/(?<![\w.@\/-])(npm|pnpm|yarn)\s+([^#]*?)(?=\s(?:npm|pnpm|yarn)\s|#|$)/g)) {
      const script = parseScript(m[1], m[2].trim().split(/\s+/));
      if (script) found.push({ type: 'script', ...script, cds: [...cds], line });
    }
  }
  return found;
}

/**
 * Recognizes `npm run x`, `pnpm run x`, `yarn run x` and the short forms
 * `pnpm x` and `yarn x`. Returns { tool, short, name }, or null.
 */
function parseScript(tool, words) {
  // Options before the name. With pnpm and yarn they often select another package
  // (--filter, -r, --cwd...), so --silent is the only one we can safely skip over.
  let short = true;
  let i = 0;
  for (; i < words.length; i++) {
    if (short && /^(run|run-script)$/.test(words[i])) short = false;
    else if (!words[i].startsWith('-')) break;
    else if (tool !== 'npm' && !/^(--silent|-s)$/.test(words[i])) return null;
  }
  if (tool === 'npm') {
    if (short) return null;
    // npm also accepts its own options after the name, up to `--`.
    const end = words.includes('--') ? words.indexOf('--') : words.length;
    if (words.slice(0, end).some((o) => /^(-w|-ws|-C|--(workspaces?|prefix|if-present)(=.*)?)$/.test(o))) return null;
  }
  const name = (words[i] ?? '').replace(/^["'`]+|["'`.,:!?)\]]+$/g, '');
  // Any other character means a placeholder, such as <script>.
  return /^[\w:.@\/-]+$/.test(name) ? { tool, short, name } : null;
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
    && !/^(www\.|[\w-]+(\.[\w-]+)*\.(com|org|net|io|dev|fr|app|ai|co)\/)/i.test(code);
}
