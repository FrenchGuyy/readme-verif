// Compares what the documentation says with what the project contains.
import { extract } from './markdown.js';

// Usually generated, so missing from the repository without that being a mistake.
const GENERATED_FOLDERS = ['node_modules', 'dist', 'build', 'coverage'];

// `yarn x` runs either a script or an installed program, and we cannot always tell
// which. So this form is only reported for names that are usually scripts.
const COMMON_SCRIPTS = new Set([
  'start', 'dev', 'develop', 'build', 'test', 'lint', 'format', 'fix', 'check',
  'typecheck', 'type-check', 'watch', 'serve', 'preview', 'clean', 'docs', 'coverage', 'e2e',
]);

/**
 * Checks one document. `project` gives access to the files (see project.js).
 * Returns a list of { line, message }.
 */
export function check(document, project, { ignore = [] } = {}) {
  const folder = resolve(document, '..') ?? '';
  const generated = new Set([...GENERATED_FOLDERS, ...gitignoredNames(project)]);
  const problems = new Map();

  for (const item of extract(project.read(document))) {
    if (ignore.includes(item.name ?? item.path)) continue;
    const message = item.type === 'script'
      ? checkScript(item, folder, project)
      : checkPath(item, document, folder, project, generated);
    if (message) problems.set(`${item.line} ${message}`, { line: item.line, message });
  }
  return [...problems.values()].sort((a, b) => a.line - b.line);
}

function checkScript({ tool, short, name, cds }, folder, project) {
  if (short && !COMMON_SCRIPTS.has(name) && !name.includes(':')) return null;
  const command = `${tool} ${short ? '' : 'run '}${name}`;

  let current = folder;
  for (const cd of cds) {
    // Unknown folder: usually `cd my-project` after a git clone, so the root.
    current = [resolve(current, cd), resolve('', cd)]
      .find((f) => f !== null && project.type(f) === 'folder') ?? '';
  }
  // Like npm, walk up to the nearest package.json.
  while (current && !project.type(resolve(current, 'package.json'))) current = resolve(current, '..');
  const file = resolve(current, 'package.json');
  if (!project.type(file)) return `command "${command}" is mentioned, but there is no package.json`;

  const manifest = readManifest(file, project);
  const scripts = manifest.scripts ?? {};
  if (Object.hasOwn(scripts, name) || name === 'env' || name === 'restart') return null;
  // npm provides a default `start` script when server.js exists.
  if (name === 'start' && project.type(resolve(current, 'server.js'))) return null;

  const root = project.type('package.json') ? readManifest('package.json', project) : {};
  // Docs in a subfolder often mention scripts meant to be run from the root.
  if (!cds.length && Object.hasOwn(root.scripts ?? {}, name)) return null;

  if (tool === 'yarn' || short) {
    // yarn and the short form also run programs that come from dependencies.
    if ([manifest, root].some((m) => Object.hasOwn({ ...m.dependencies, ...m.devDependencies }, name))) return null;
    // yarn finds a script whose name contains a colon in any workspace.
    if (tool === 'yarn' && name.includes(':') && root.workspaces) return null;
  }

  const available = Object.keys(scripts).join(', ') || 'none';
  return `command "${command}" does not exist (available: ${available})`;
}

function readManifest(file, project) {
  try {
    return JSON.parse(project.read(file));
  } catch {
    throw new Error(`${file} is not valid JSON`);
  }
}

function checkPath({ type, path }, document, folder, project, generated) {
  const absolute = path.startsWith('/');
  // `/page` starts at the repository root on GitHub, but at the site root in published
  // docs. Only judge it in files that people read on GitHub.
  if (absolute && folder && !/(^|\/)readme\.md$/i.test(document)) return null;

  const candidates = [resolve(absolute ? '' : folder, path)];
  if (type === 'code') {
    candidates.push(resolve('', path));
    // If even the first folder is unknown, this is probably an example about
    // the reader's project rather than this one.
    const first = path.split('/').find((part) => !/^\.{0,2}$/.test(part));
    if (![folder, ''].some((f) => project.type(resolve(f, first)))) return null;
  }

  for (const candidate of candidates) {
    // null: outside the project, like `../../issues`, which is a GitHub page.
    if (candidate === null || project.type(candidate)) return null;
    if (type === 'link' && isSitePage(candidate, project)) return null;
    if (candidate.split('/').some((part) => generated.has(part))) return null;
  }
  return `file "${path}" not found`;
}

/** Documentation sites write `guide` or `guide.html` for guide.md. */
function isSitePage(path, project) {
  const page = path.replace(/\.html$/, '');
  return ['.md', '.mdx'].some((ext) => project.type(page + ext));
}

/** Plain names from .gitignore (`dist/`, `.env`). Patterns are left out. */
function gitignoredNames(project) {
  if (project.type('.gitignore') !== 'file') return [];
  return project.read('.gitignore').split(/\r?\n/)
    .map((l) => l.trim().replace(/^\/|\/$/g, ''))
    .filter((l) => /^[\w.-]+$/.test(l));
}

/** Joins two paths relative to the project root. Returns null when leaving it. */
function resolve(base, next) {
  const parts = base ? base.split('/') : [];
  for (const part of next.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.length) parts.pop();
    else return null;
  }
  return parts.join('/');
}
