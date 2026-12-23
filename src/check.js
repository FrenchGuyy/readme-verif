// Compares what the documentation says with what the project contains.
import { extract } from './markdown.js';
import { GENERATED_FOLDERS, resolve } from './paths.js';
import { tools } from './tools/index.js';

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
    const message = item.type === 'command'
      ? tools[item.tool].check(item, folder, project)
      : checkPath(item, document, folder, project, generated);
    if (message) problems.set(`${item.line} ${message}`, { line: item.line, message });
  }
  return [...problems.values()].sort((a, b) => a.line - b.line);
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
