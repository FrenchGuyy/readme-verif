// Compares what the documentation says with what the project contains.
import { inSubmodule, isIgnored } from './git.js';
import { extract } from './markdown.js';
import { GENERATED_FOLDERS, resolve, startsElsewhere } from './paths.js';
import { tools } from './tools/index.js';

// Names to replace, such as vX.Y.Z.md, RFC-NNNN.md, YYYY-MM-DD.md, 1.MINOR.md, PLUGIN_NAME.js,
// your-app/, a/.../b or src/...js.
const PLACEHOLDER = /(^|[^A-Za-z])v?(X\.Y|N{3,}|X{3,}|YYYY|MAJOR|MINOR)(?![A-Za-z])|[A-Z]_NAME(?![A-Za-z])|(^|\/)(your[-_]|\.\.\.)/;

// Links that a site generator replaces: `{{ url }}`, `{% url %}` or Docusaurus's `@site/`.
const SITE_SYNTAX = /\{[{%]|^@site\//;

// Pages of the repository on GitHub, such as ../blob/main/README.md.
const GITHUB_PAGE = /^(\.\.\/)+(blob|tree)\//;

/**
 * Checks one document. `project` gives access to the files (see project.js).
 * Returns a list of { line, message }.
 */
export function check(document, project, { ignore = [] } = {}) {
  const folder = resolve(document, '..') ?? '';
  const problems = new Map();

  const ignored = new Set(ignore.map(toName));

  for (const item of extract(project.read(document))) {
    if (ignored.has(toName(item.name ?? item.path))) continue;
    const message = item.type === 'command'
      ? checkCommand(item, folder, project)
      : checkPath(item, document, folder, project);
    if (message) problems.set(`${item.line} ${message}`, { line: item.line, message });
  }
  return [...problems.values()].sort((a, b) => a.line - b.line);
}

/** `npm run build` and `build`, or `./docs/a.md` and `docs/a.md`, are the same item to ignore. */
const toName = (text) => text.replace(/^(?:(?:npm|pnpm|yarn)\s+(?:run\s+)?|make\s+)/, '').replace(/^(\.\/)+/, '');

function checkCommand(item, folder, project) {
  const { check: checkWith } = tools[item.tool];
  const message = checkWith(item, folder, project);
  if (!message) return null;
  // The reader may be back in the first folder, or may have gone to a folder that we do
  // not know, so the command must be wrong everywhere.
  const places = [item.cds, item.newCds ?? item.cds].flatMap((cds) => [{ cds }, { cds, home: folder }]);
  return places.every((place) => checkWith({ ...item, ...place }, folder, project)) ? message : null;
}

function checkPath({ type, path, section }, document, folder, project) {
  if (PLACEHOLDER.test(path) || GITHUB_PAGE.test(path)) return null;
  if (type === 'link' && (SITE_SYNTAX.test(path) || isSiteLabel(path, document, folder, project))) return null;
  if (type === 'code' && (path.startsWith('.git/') || isSymbol(path, folder, project))) return null;

  const absolute = path.startsWith('/');
  // `/page` starts at the repository root on GitHub, but at the site root in published
  // docs. Only judge it in files that people read on GitHub.
  if (absolute && folder && !isReadme(document)) return null;

  const candidates = [resolve(absolute ? '' : folder, path)];
  if (type === 'code') {
    // The path may start from any folder above the document.
    for (let above = folder; above; above = resolve(above, '..')) candidates.push(resolve(above, `../${path}`));
    // If even the first folder is unknown, this is probably an example about
    // the reader's project rather than this one.
    const first = path.split('/').find((part) => !/^\.{0,2}$/.test(part));
    if (![folder, ''].some((f) => project.type(resolve(f, first)))) return null;
  }

  for (const candidate of candidates) {
    // null: outside the project, like `../../issues`, which is a GitHub page.
    if (candidate === null || project.type(candidate)) return null;
    if (type === 'link' && isSitePage(candidate, project)) return null;
    if (candidate.split('/').some((part) => GENERATED_FOLDERS.includes(part))) return null;
    if (isIgnored(candidate, project) || inSubmodule(candidate, project)) return null;
  }
  if (type === 'code' && startsElsewhere(path, folder, section, project)) return null;
  return `file "${path}" not found`;
}

const isReadme = (document) => /(^|\/)readme\.md$/i.test(document);

/**
 * In documentation sites, `[text](some-label)` points to a page or to a label rather than
 * to a file. Sphinx also has labels with capital letters.
 */
function isSiteLabel(path, document, folder, project) {
  if (/[./]/.test(path)) return false;
  if (folder && !isReadme(document) && /^[a-z][\w-]*$/.test(path)) return true;
  for (let above = folder; above !== null; above = above ? resolve(above, '..') : null) {
    if (project.type(resolve(above, 'conf.py'))) return true;
  }
  return false;
}

/** `internal/alerts.Notify` is a name exported by the folder `internal/alerts`, as in Go. */
function isSymbol(path, folder, project) {
  const owner = path.match(/^(.*\/[^/.]+)\.[A-Z]/)?.[1];
  return owner !== undefined && [folder, ''].some((f) => project.type(resolve(f, owner) ?? '') === 'folder');
}

/** Documentation sites write `guide` or `guide.html` for guide.md. */
function isSitePage(path, project) {
  const page = path.replace(/\.html$/, '');
  return ['.md', '.mdx'].some((ext) => project.type(page + ext));
}
