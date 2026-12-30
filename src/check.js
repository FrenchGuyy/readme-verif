// Compares what the documentation says with what the project contains.
import { inSubmodule, isIgnored } from './git.js';
import { findAnchors } from './headings.js';
import { extract } from './markdown.js';
import { GENERATED_FOLDERS, FOLDER_OF_MAKEFILE, isTemplate, resolve, startsElsewhere } from './paths.js';
import { filesByName, pathFrom, suggest } from './suggest.js';
import { tools } from './tools/index.js';

// Names to replace, such as vX.Y.Z.md, X-Y.md, xx.json, path/name.php, RFC-NNNN.md, YYYY-MM-DD.md,
// 1.MINOR.md, PLUGIN_NAME.js, your-app/, my-app/, foo.js, a/.../b or src/...js.
const PLACEHOLDER = /(^|[^A-Za-z])v?(X[.-]Y|(?<=v)N|N{3,}|X{3,}|YYYY|MAJOR|MINOR)(?![A-Za-z])|[A-Z]_(?:NAME|TYPE|URL)(?![A-Za-z])|(?:^|\/)(?:x{2,}|path\/name)\.[a-z]+$|^(?:[a-z_]+_)?url$|^\[[A-Z][A-Z_]*\]$|(^|\/)(your[-_]|\.\.\.|(my[-_](app|project|plugin|package|component|feature|skill)|[Ff]oo|[Bb]ar|[Bb]az)(?![\w-]))/;

// In a text, also example.md, my_plugin.py, X.glsl or x.md. A link usually leads to a real file.
const EXAMPLE_FILE = /(^|\/)(?:(?:example|you|X)\.|x\.(?!(?:svg|png)$)|my[-_][\w-]+\.(?!md$))\w+$/;

// And stt/myprovider.py, Sources/MyAppKit/a.swift or lib/LANG/a.md, unless this folder exists.
const SAMPLE = /\/(?:(?:my(?:app|plugin|provider|project|package|component|feature|skill|module|service|tool|extension)(?![a-z])|My(?:App|Plugin|Provider|Project|Package|Component|Feature|Skill|Module|Service|Tool|Extension)(?![a-z]))[^/]*|(?:NAME|APP|TASK|SLUG|ID|KEY|LANG|MODULE|PACKAGE|PLUGIN)(?=\/))|\/(?:NAME|KEY|ID)\.\w+(?:\.\w+)?$|[-_]N\.\w+$/;

// These documents name the files of other projects, whose code is used here, next to an address
// or a commit. They also say where this code is now, in a folder that exists.
const ABOUT_OTHERS = /(^|\/)(?:notices?|[^/]*third[-_ ]?party[^/]*)\.md$/i;
const ORIGIN = /github\.com\/|\b[\da-f]{7,40}\b/;

// The addresses of the pages that Rust makes: `vulkan/struct.Api.html`.
const RUST_PAGE = /(^|\/)(?:struct|enum|trait|fn|macro|type|union|constant)\.\w+\.html$/;

// Files that a compiler makes, which are rarely in the repository.
const COMPILED = /\.(?:so|dll|dylib|exe|o|a|class|pyc|pdb)$/i;

// Changesets describe the next release, which deletes them.
const CHANGESET = /(^|\/)\.changeset\/(?!readme)[\w-]+\.md$/i;

// Links that a site generator or a script completes: `{{ url }}`, `{% url %}`, `{root}a.md` or Docusaurus's `@site/`.
// Also a formula, such as `[f](x_{a-b})`.
const SITE_SYNTAX = /\{[{%]|\{\w+\}|^@site\/|[_^]\{/;

// The settings at the top of a page of a site.
const PAGE = /^\uFEFF?---\r?\n(?:.*\r?\n){0,20}?(?:id|title|sidebar\w*):/;

// Docusaurus keeps the docs of older versions, which mention what these versions had.
const OLD_VERSION = /(^|\/)\w*versioned_docs\/version-/;

// Plans, decisions, release notes and dated notes describe the project at another time.
const OTHER_TIME = /(^|\/)(?:plans?|brainstorms?|proposals?|rfcs?|adrs?|decisions|(?:[\w-]+[-_])?archived?|backlog|completed|done|hand-?offs|openspec|specs\/\d{3,}-[^/]+|tickets|research|investigations?|\.planning|\.superpowers)\/|(^|\/)designs\/[a-z]+-\d+-[^/]+\.md$|[-_](?:plan|archive)\.md$|(?:release[-_]?notes|changelog)(?:\/|[^/]*\.md$)|(^|\/)(?:roadmap|plan|backlog|hand-?off)s?(?![a-z])[^/]*\.md$|(^|\/)releases\/(?:.*\/)?v?\d+\.\d[^/]*\.md$|(^|[^\d])20\d\d(?<mark>[-_.]?)[01]\d\k<mark>[0-3]\d(?!\d)/i;

// So do the reports at the root or in the docs, but not the feature of a program named "reports",
// nor a README, which says how to make them.
const REPORT = /^(?:docs?\/(?:.*\/)?)?reports\/(?!(?:.*\/)?readme\.md$)/i;

// The Markdown files of a test folder are often data, except those written for people,
// such as README.md or TESTING.md.
const TEST_DATA = /(^|\/)(?:tests?|__tests__)\/(?:.*\/)?(?!(?:readme|agents|claude|gemini|contributing|testing)\b)(?![A-Z][A-Z_-]+\.md$)[^/]+$/;

// OpenAPI Generator links each page to its own README, which many projects leave out.
const OPENAPI_README = /\]\(([\w./-]{0,100}README\.md)#documentation-for-(?:api-endpoints|models)\)/;

// The settings of a site generator, such as MkDocs, Docusaurus, VitePress, Sphinx or Hugo.
const SITE_SETTINGS = /^(?:(?:mkdocs|properdocs|antora|_config)\.ya?ml|(?:docusaurus|astro)\.config\.\w+|\.(?:vitepress|vuepress)|\.dumirc\.\w+|conf\.py|(?:book|hugo|zensical)\.toml|(?:docs|mint)\.json|sidebars?\.\w+|_sidebar\.md|SUMMARY\.md)$/;

// Files that coding assistants read in any project, so a document about an assistant names them.
const FOR_ASSISTANTS = /^(?:\.\/)?(?:\.github\/(?:copilot-instructions\.md$|mcp\.json$|instructions\/|prompts\/)|\.(?:claude|gemini)\/settings\.json$|\.(?:cursor|vscode)\/mcp\.json$|\.codex\/config\.toml$)/;

// A model such as README_TEMPLATE.md, which a script turns into a README in another folder.
const README_MODEL = /(^|\/)(?:readme[-_.](?:template|tmpl|tpl)|(?:template|tmpl|tpl)[-_.]readme)\.md$/i;

// A skill made to be installed elsewhere explains the usual commands of another project.
const SKILL_NOTES = /^(?:[^./][^/]*\/)*skills\/(?:.*\/)?references\//;
const USUAL_SCRIPT = /^(?:build|deploy|dev|export|lint|preview|serve|start|test)$/;

// What a program writes when it runs, such as `data/app.db`, just after the name of the setting
// that chooses the place: "| `DB_PATH` | `data/app.db` |".
const MADE_BY_PROGRAM = /\.(?:db|sqlite3?|log|pid|sock)$/i;

// Many sites make a version of their pages for assistants.
const LLMS_FILE = /(^|\/)llms(?:-\w+)?\.txt$/;

const MAX_PATH = 500;

const LANGUAGES = ['js', 'ts', 'python', 'java', 'csharp', 'go', 'rust', 'ruby', 'php', 'kotlin', 'swift'];

// Pages of the repository on GitHub, such as ../blob/main/README.md.
const GITHUB_PAGE = /^(\.\.\/)+(blob|tree)\//;

// From the first folder, `../main/README.md` leads to another branch on GitHub.
const BRANCH = /^(?:main|master|trunk|dev(?:elop(?:ment)?)?|next|stable|latest|canary|beta|gh-pages|release(?!s$).*|v?\d.*)$/i;

/**
 * Checks one document. `project` gives access to the files (see project.js).
 * Returns a list of { line, message }.
 */
export function check(document, project, { ignore = [] } = {}) {
  if (TEST_DATA.test(document)) return [];
  const folder = resolve(document, '..') ?? '';
  const problems = new Map();

  const ignored = new Set(ignore.map(toName));

  const text = project.read(document);
  const onlyLinks = [OLD_VERSION, OTHER_TIME, REPORT].some((kind) => kind.test(document));
  const addresses = [...new Set([...text.matchAll(FOLDER_OF_MAKEFILE)].map((m) => m[1] ?? m[2]))];
  const isForProject = FOR_PROJECT.test(document);
  const openApiReadme = text.match(OPENAPI_README)?.[1];
  const items = extract(text);
  const lines = ABOUT_OTHERS.test(document) ? text.split(/\r?\n/) : [];
  const owners = new Map(); // name => whether it is another project
  const isOther = (owner) => {
    if (!owners.has(owner)) owners.set(owner, isOwnedByOther(owner, project));
    return owners.get(owner);
  };
  const examples = new Set(items.filter((item) => item.isArgument).map((item) => item.name));
  for (const item of items) {
    if (ignored.has(toName(item.name ?? item.path)) || (onlyLinks && (item.type === 'command' || item.type === 'code'))) continue;
    if (item.type === 'heading' && ignored.has(toName(`${item.path}#${item.anchor}`))) continue;
    if (item.type === 'link' && item.path === openApiReadme) continue;
    if (item.type === 'command' && !isForProject && ((SKILL_NOTES.test(document) && USUAL_SCRIPT.test(item.name)) || addsScript(text, item.name))) continue;
    if (item.type !== 'link' && (isOther(item.owner) || (item.target && project.type(item.target) === null))) continue;
    if (item.type === 'code' && ORIGIN.test(lines[item.line - 1] ?? '') && ![folder, ''].some((f) => project.type(resolve(f, `${item.path}/..`) ?? ''))) continue;
    if (item.type === 'code' && FOR_ASSISTANTS.test(item.path) && !isForProject) continue;
    const message = item.type === 'command' ? checkCommand({ ...item, text, addresses, document, isExample: examples.has(item.name), isGuide: !isReadme(document) && !isForProject }, folder, project)
      : item.type === 'heading' ? checkHeading(item, document, folder, project)
      : checkPath({ ...item, isPage: PAGE.test(text) }, document, folder, project);
    if (message) problems.set(`${item.line} ${message}`, { line: item.line, message });
  }
  return [...problems.values()].sort((a, b) => a.line - b.line);
}

/** `npm run build` and `build`, or `./docs/a.md` and `docs/a.md`, are the same item to ignore. */
const toName = (text) => text.replace(/^(?:(?:npm|pnpm|yarn)\s+(?:run\s+)?|make\s+)/, '').replace(/^(\.\/)+/, '');

// These documents show the scripts of the project itself.
const FOR_PROJECT = /(^|\/)(?:agents|claude|gemini|contributing|development|building)\b[^/]*\.md$/i;

/** Tells if a document asks the reader to add this script to package.json. */
const addsScript = (text, name) => text.includes(`npm pkg set scripts.${name}=`)
  || (text.includes('"scripts"') && text.includes(`"${name}": "`));

function checkCommand(item, folder, project) {
  const { check: checkWith } = tools[item.tool];
  const message = checkWith(item, folder, project);
  if (!message) return null;
  // The reader may be back in the first folder, or may have gone to a folder that we do
  // not know, so the command must be wrong everywhere.
  const places = [item.cds, item.newCds ?? item.cds].flatMap((cds) => [{ cds }, { cds, home: folder }]);
  if (isOtherProject(item.sentence.match(/\b(?:in|from|inside)\s+`(\.\.\/[^`\s]+)`/i)?.[1], folder, project)) return null;
  return places.every((place) => checkWith({ ...item, ...place, isSecondLook: true }, folder, project)) ? message : null;
}

/** Tells if a part of a path is an example name, which is not the name of a folder of the project. */
function isSample(path, folder, project) {
  const match = path.match(SAMPLE);
  if (!match) return false;
  const start = path.slice(0, match.index + match[0].length);
  return ![folder, ''].some((f) => project.type(resolve(f, start)));
}

/**
 * Tells if a name such as `vite-task`, in "vite-task's `x`", is another project: neither a folder
 * of this one, nor its own name, in package.json or in the title of its README.
 */
function isOwnedByOther(owner, project) {
  if (!owner) return false;
  const name = owner.toLowerCase();
  if (project.folders().some((f) => f.split('/').pop().toLowerCase() === name)) return false;
  const read = (file, pattern) => (project.type(file) === 'file' && project.read(file).match(pattern)?.[0].toLowerCase()) || '';
  return ![read('README.md', /^\s{0,3}(?:#\s|.*<h1\b).*$/im), read('package.json', /"name"\s*:.*/)].some((title) => title.replaceAll(' ', '-').includes(name));
}

/** Tells if a text such as "`x` in `../other`" or "`x` in `owner/other`" names another project. */
function isOtherProject(place, folder, project) {
  if (!place) return false;
  if (place.startsWith('../')) return resolve(folder, place) === null;
  return /^[\w.-]+\/[\w-][\w.-]*$/.test(place) && !/\.[a-z]+$/.test(place)
    && ![folder, ''].some((start) => project.type(resolve(start, place.split('/')[0])));
}

function checkPath({ type, path, section, isPage, setting, isPrivate, place }, document, folder, project) {
  // Longer than a real path, and slow to look for.
  if (path.length > MAX_PATH) return null;
  if (PLACEHOLDER.test(path) || GITHUB_PAGE.test(path) || CHANGESET.test(path)) return null;
  // A target without any letter, such as `_`, or a formula, such as `\phi`, is not a path.
  if (type === 'link' && (!/[\p{L}\p{N}]/u.test(path) || /^\\[a-z]/i.test(path) || SITE_SYNTAX.test(path) || isForLanguage(path, folder, project) || isSiteLabel(path, document, folder, project)
    || isNextPage(path, document, folder, project) || isPageElsewhere(path, document, project) || isElixirPage(path, document, folder, project)
    || (isPage && isRoute(path, document, folder, project)))) return null;
  if (type === 'link' && RUST_PAGE.test(path)) return null;
  if (type === 'link' && LLMS_FILE.test(path) && !isOnGitHub(document)) return null;
  if (type === 'code' && ((setting && MADE_BY_PROGRAM.test(path)) || COMPILED.test(path) || isOtherProject(place, folder, project))) return null;
  if (type === 'code' && (/^\.git(?:hub\/aw)?\//.test(path) || EXAMPLE_FILE.test(path) || isSample(path, folder, project) || isSymbol(path, folder, project))) return null;

  const absolute = path.startsWith('/');
  // `/page` starts at the repository root on GitHub, but at the site root in published
  // docs. Only judge it in files that people read on GitHub.
  if (absolute && folder && !isReadme(document)) return null;

  const candidates = [resolve(absolute ? '' : folder, path)];
  // `/guide.html` in docs/README.md: the site may start at docs/.
  for (let above = folder; type === 'link' && absolute && path.endsWith('.html') && above; above = resolve(above, '..')) candidates.push(resolve(above, path));
  if (type === 'link' && README_MODEL.test(document)) {
    for (let above = folder; above; above = resolve(above, '..')) candidates.push(resolve(above, `../${path}`));
  }
  if (type === 'code') {
    if (section.outputs?.some((made) => `${path.replace(/^(\.\/)+/, '')}/`.startsWith(`${made}/`))) return null;
    // The path may start from any folder above the document.
    for (let above = folder; above; above = resolve(above, '..')) candidates.push(resolve(above, `../${path}`));
    // If even the first folder is unknown, this is probably an example about
    // the reader's project rather than this one.
    const first = path.split('/').find((part) => !/^\.{0,2}$/.test(part));
    if (![folder, ''].some((f) => project.type(resolve(f, first)))) return null;
  }

  const outside = type === 'link' && leavesRepository(path, document, folder, project);
  if (outside) {
    const hint = project.type(outside) ? ` (did you mean "${pathFrom(folder, outside)}"?)` : '';
    return `file "${path}" is outside the repository, so this link does not work on GitHub${hint}`;
  }
  for (const candidate of candidates) {
    // null: outside the project, like `../../issues`, which is a GitHub page.
    if (candidate === null || project.type(candidate)) return null;
    if (type === 'link' && (isSitePage(candidate, project) || isStatic(candidate, project) || isCollection(candidate, project))) return null;
    if (isGenerated(candidate, type, document, project)) return null;
    if (inSubmodule(candidate, project)) return null;
    if (isIgnored(candidate, project)) return type === 'link' && !isPrivate && isPrivatePage(candidate, document, project) ? `file "${path}" not found (Git ignores it)` : null;
  }
  if (type === 'code' && startsElsewhere(path, folder, section, project)) return null;
  const found = suggest(path, candidates, folder, project);
  if (!found || found === document) return `file "${path}" not found`;
  let better = found;
  // Nobody knows which folder the README of a model goes to.
  if (type === 'link' && !README_MODEL.test(document)) better = absolute ? `/${found}` : pathFrom(folder, found);
  // `src/run.js` is short for a file next to the document.
  else if (folder && found.startsWith(`${folder}/`) && !project.type(path.split('/')[0])) better = found.slice(folder.length + 1);
  return `file "${path}" not found (did you mean "${better}"?)`;
}

/**
 * Tells if a path goes through a folder that a program makes, such as dist/ or build/. When
 * this folder is part of the repository, a link to one of its files should work. But a document
 * in dist/ is often a copy, whose links work in the original.
 */
function isGenerated(path, type, document, project) {
  const parts = path.split('/');
  const first = parts.findIndex((part) => GENERATED_FOLDERS.includes(part));
  if (first === -1) return false;
  const folder = parts.slice(0, first + 1).join('/');
  return type !== 'link' || parts[first] === 'node_modules' || /(^|\/)dist\//.test(document) || !project.type('.git')
    || project.type(folder) !== 'folder' || isIgnored(folder, project);
}

/**
 * Finds the links that go to the folder next to the repository, which only exists on the
 * computer of its author. On GitHub, `../../issues` and `../../../other-project` work.
 * Returns the path without the `..` that goes too far, or null.
 */
function leavesRepository(path, document, folder, project) {
  if (!project.type('.git') || !isOnGitHub(document) || isTemplate(folder) || isPublished(document, project)) return null;
  if (resolve(folder, path) !== null) return null;
  // One folder above the first one, and no more.
  const outside = resolve(resolve('x', folder), path);
  return outside && !BRANCH.test(outside.split('/')[0]) ? outside : null;
}

/**
 * Tells if Git ignores a page that people would read on GitHub, such as CLAUDE.md or
 * .claude/plan.md. A whole folder is different: its pages are often generated.
 */
function isPrivatePage(path, document, project) {
  if (!isOnGitHub(document) || !/\.md$/i.test(path)) return false;
  const folder = resolve(path, '..');
  return !isIgnored(folder, project) || /(^|\/)\.[a-z]/i.test(folder);
}

// Names that GitHub adds to its pages.
const GITHUB_ANCHOR = /^(?:readme|readme-ov-file|start-of-content|fn(?:ref)?-.*)$/;

function checkHeading({ path, anchor, isBroken }, document, folder, project) {
  // `[site](#https://x.y)`
  if (isBroken && /^https?:/.test(anchor)) return `heading "#${anchor}" not found (did you mean "${anchor}"?)`;
  if (PLACEHOLDER.test(path) || SITE_SYNTAX.test(path)) return null;
  const absolute = path.startsWith('/');
  if (absolute && folder && !isReadme(document)) return null;
  const target = path ? resolve(absolute ? '' : folder, path) : document;
  if (!target || !/\.(?:md|mdx|markdown)$/i.test(target) || project.type(target) !== 'file') return null;

  const { ids, isPartial } = anchorsOf(target, project);
  const wanted = anchor.toLowerCase().replace(/^user-content-/, '');
  if (ids.has(wanted) || GITHUB_ANCHOR.test(wanted)) return null;
  // Without any name, this is probably a part of another page.
  if (!ids.size || (isPartial && !isOnGitHub(target))) return null;
  if (isPublished(target, project) || (path && isPublished(document, project))) return null;
  const close = [...ids].filter((id) => simplify(id) === simplify(wanted));
  // `[a](#some words)` is not a link for GitHub, so it may be a text about something else.
  if (isBroken && close.length !== 1) return null;
  if (close.length && !isOnGitHub(target)) return null;
  const hint = close.length === 1 ? ` (did you mean "${path}#${close[0]}"?)` : '';
  return `heading "${path}#${anchor}" not found${hint}`;
}

/** Tells if people mostly read a document on GitHub: a README, or a file such as CONTRIBUTING.md. */
const isOnGitHub = (document) => isReadme(document) || !document.includes('/') || document.startsWith('.github/');

/**
 * Tells if a document seems to be a page of a site. Site generators have their own way to
 * name headings, and add some. A README is also read on GitHub, so the site has to be
 * closer to it than the root of the project.
 */
function isPublished(document, project) {
  if (PAGE.test(project.read(document))) return true;
  for (let above = resolve(document, '..'); above !== null; above = above ? resolve(above, '..') : null) {
    if (!above && isOnGitHub(document)) return false;
    if (project.list(above).some((name) => SITE_SETTINGS.test(name))) return true;
  }
  return false;
}

const simplify = (id) => id.normalize('NFKD').replace(/[^\p{L}\p{N}]/gu, '');

const anchors = new WeakMap(); // project => Map of document => anchors

function anchorsOf(document, project) {
  if (!anchors.has(project)) anchors.set(project, new Map());
  const known = anchors.get(project);
  if (!known.has(document)) known.set(document, findAnchors(project.read(document)));
  return known.get(document);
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

/** Links such as `../harmonic-series/` are often addresses, when a page has this name in another folder. */
function isPageElsewhere(path, document, project) {
  if (isReadme(document) || !/^(?:\.{0,2}\/)+(?:[\w-]+\/)*[a-z\d_-]+\/?$/.test(path)) return false;
  return filesByName(project).has(`${path.match(/([^/]+)\/?$/)[1]}.md`);
}

/** The site of an Elixir project has a page for each guide and module, such as `Phoenix.Router.html`. */
function isElixirPage(path, document, folder, project) {
  return Boolean(folder) && !isReadme(document) && /^[\w.-]+\.html$/.test(path)
    && [folder, ''].some((start) => {
      for (let above = start; ; above = resolve(above, '..')) {
        if (project.type(resolve(above, 'mix.exs'))) return true;
        if (!above) return false;
      }
    });
}

/** In docs written for each programming language, a link to `setup.md` may lead to setup-js.md. */
function isForLanguage(path, folder, project) {
  const page = resolve(folder, path.replace(/\.mdx?$/, ''));
  return Boolean(page) && LANGUAGES.some((language) => project.type(`${page}-${language}.md`) === 'file');
}

/** Jekyll publishes the pages of _guides/ in guides/. */
function isCollection(path, project) {
  return project.type(path.replace(/([^/]+)$/, '_$1')) === 'folder';
}

/** Documentation sites write `guide` or `guide.html` for guide.md, and `index.html` for README.md. */
function isSitePage(path, project) {
  if (/(^|\/)index\.html$/.test(path) && project.type(path.replace(/index\.html$/, 'README.md'))) return true;
  const page = path.replace(/\.html$/, '');
  return ['.md', '.mdx', '.ipynb'].some((ext) => project.type(page + ext));
}

/** Hugo publishes static/posts/a.png next to content/posts/. */
function isStatic(path, project) {
  const moved = path.replace(/(^|\/)content\//, '$1static/');
  return moved !== path && project.type(moved) !== null;
}
