// Compares what the documentation says with what the project contains.
import { inSubmodule, isIgnored } from './git.js';
import { extract } from './markdown.js';
import { GENERATED_FOLDERS, resolve, startsElsewhere } from './paths.js';
import { pathFrom, suggest } from './suggest.js';
import { tools } from './tools/index.js';

// Names to replace, such as vX.Y.Z.md, RFC-NNNN.md, YYYY-MM-DD.md, 1.MINOR.md, PLUGIN_NAME.js,
// your-app/, my-app/, foo.js, a/.../b or src/...js.
const PLACEHOLDER = /(^|[^A-Za-z])v?(X\.Y|(?<=v)N|N{3,}|X{3,}|YYYY|MAJOR|MINOR)(?![A-Za-z])|[A-Z]_NAME(?![A-Za-z])|(^|\/)(your[-_]|\.\.\.|(my[-_](app|project|plugin|package|component|feature|skill)|[Ff]oo|bar|baz)(?![\w-]))/;

// Changesets describe the next release, which deletes them.
const CHANGESET = /(^|\/)\.changeset\/(?!readme)[\w-]+\.md$/i;

// Links that a site generator replaces: `{{ url }}`, `{% url %}` or Docusaurus's `@site/`.
const SITE_SYNTAX = /\{[{%]|^@site\//;

// The settings at the top of a page of a site.
const PAGE = /^\uFEFF?---\r?\n(?:.*\r?\n){0,20}?(?:id|title|sidebar\w*):/;

// Docusaurus keeps the docs of older versions, which mention what these versions had.
const OLD_VERSION = /(^|\/)\w*versioned_docs\/version-/;

// OpenAPI Generator links each page to its own README, which many projects leave out.
const OPENAPI_README = /\]\(([\w./-]{0,100}README\.md)#documentation-for-(?:api-endpoints|models)\)/;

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

  const text = project.read(document);
  const isOld = OLD_VERSION.test(document);
  const openApiReadme = text.match(OPENAPI_README)?.[1];
  for (const item of extract(text)) {
    if (ignored.has(toName(item.name ?? item.path)) || (isOld && item.type !== 'link')) continue;
    if (item.type === 'link' && item.path === openApiReadme) continue;
    const message = item.type === 'command'
      ? checkCommand(item, folder, project)
      : checkPath({ ...item, isPage: PAGE.test(text) }, document, folder, project);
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

function checkPath({ type, path, section, isPage }, document, folder, project) {
  if (PLACEHOLDER.test(path) || GITHUB_PAGE.test(path) || CHANGESET.test(path)) return null;
  if (type === 'link' && (SITE_SYNTAX.test(path) || isSiteLabel(path, document, folder, project)
    || isNextPage(path, document, folder, project)
    || (isPage && isRoute(path, document, folder, project)))) return null;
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
    if (type === 'link' && (isSitePage(candidate, project) || isStatic(candidate, project))) return null;
    if (candidate.split('/').some((part) => GENERATED_FOLDERS.includes(part))) return null;
    if (isIgnored(candidate, project) || inSubmodule(candidate, project)) return null;
  }
  if (type === 'code' && startsElsewhere(path, folder, section, project)) return null;
  const found = suggest(path, candidates, folder, project);
  if (!found || found === document) return `file "${path}" not found`;
  let better = found;
  if (type === 'link') better = absolute ? `/${found}` : pathFrom(folder, found);
  // `src/run.js` is short for a file next to the document.
  else if (folder && found.startsWith(`${folder}/`) && !project.type(path.split('/')[0])) better = found.slice(folder.length + 1);
  return `file "${path}" not found (did you mean "${better}"?)`;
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

/**
 * In the pages of a site, `../examples/basic` may be the address of another page. When the
 * folder `../examples` exists, it is more likely to be a path.
 */
function isRoute(path, document, folder, project) {
  if (!folder || isReadme(document) || /\.[^/]*$/.test(path.replace(/^(\.{1,2}\/)+/, ''))) return false;
  const parent = resolve(folder, `${path}/..`);
  return parent !== null && !project.type(parent);
}

/**
 * Many sites publish docs/setup.md as docs/setup/, where `../install/` leads to
 * docs/install.md.
 */
function isNextPage(path, document, folder, project) {
  if (!folder || isReadme(document) || !path.startsWith('../') || /\.[^/]*$/.test(path.replace(/^(\.{1,2}\/)+/, ''))) return false;
  const page = resolve(document.replace(/\.\w+$/, ''), path);
  return Boolean(page) && (project.type(page) === 'folder' || isSitePage(page, project));
}

/** `internal/alerts.Notify` is a name exported by the folder `internal/alerts`, as in Go. */
function isSymbol(path, folder, project) {
  const owner = path.match(/^(.*\/[^/.]+)\.[A-Z]/)?.[1];
  return owner !== undefined && [folder, ''].some((f) => project.type(resolve(f, owner) ?? '') === 'folder');
}

/** Documentation sites write `guide` or `guide.html` for guide.md. */
function isSitePage(path, project) {
  const page = path.replace(/\.html$/, '');
  return ['.md', '.mdx', '.ipynb'].some((ext) => project.type(page + ext));
}

/** Hugo publishes static/posts/a.png next to content/posts/. */
function isStatic(path, project) {
  const moved = path.replace(/(^|\/)content\//, '$1static/');
  return moved !== path && project.type(moved) !== null;
}
