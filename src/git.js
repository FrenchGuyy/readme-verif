// What Git leaves out of the repository: ignored files and submodules.
import { resolve } from './paths.js';

const caches = new WeakMap(); // project => { rules, ignored, submodules }

function cacheOf(project) {
  if (!caches.has(project)) caches.set(project, { rules: new Map(), ignored: new Map() });
  return caches.get(project);
}

/** Tells if a missing path is covered by a .gitignore, so probably absent on purpose. */
export function isIgnored(path, project) {
  const { ignored } = cacheOf(project);
  const parts = path.split('/');
  // A path is ignored when one of its folders is, so start from the top.
  for (let end = 1; end <= parts.length; end++) {
    const current = parts.slice(0, end).join('/');
    const isFile = end === parts.length && looksLikeFile(current, project);
    const key = isFile ? current : `${current}/`;
    if (!ignored.has(key)) ignored.set(key, matchesRules(parts.slice(0, end), isFile, project));
    if (ignored.get(key)) return true;
  }
  return false;
}

/** A missing path could be a file or a folder: an extension means a file. */
function looksLikeFile(path, project) {
  const type = project.type(path);
  return type ? type === 'file' : /[^/]\.[a-z][a-z\d]{0,9}$/i.test(path);
}

/** The last rule that fits wins, and the deepest .gitignore is read last. */
function matchesRules(parts, isFile, project) {
  let ignored = false;
  for (let start = 0; start < parts.length; start++) {
    const inside = parts.slice(start);
    for (const rule of readRules(parts.slice(0, start).join('/'), project)) {
      if (rule.negated === ignored && !(isFile && rule.folderOnly) && matchParts(rule.parts, inside)) ignored = !ignored;
    }
  }
  return ignored;
}

/** Tells if a path belongs to a submodule, whose files live in another repository. */
export function inSubmodule(path, project) {
  return submodules(project).some((folder) => path === folder || path.startsWith(`${folder}/`));
}

export function submodules(project) {
  const cache = cacheOf(project);
  if (!cache.submodules) {
    const text = project.type('.gitmodules') === 'file' ? project.read('.gitmodules') : '';
    cache.submodules = [...text.matchAll(/^\s*path\s*=\s*(.+?)\s*$/gm)].map((m) => resolve('', m[1]));
  }
  return cache.submodules;
}

function readRules(folder, project) {
  const cache = cacheOf(project).rules;
  if (!cache.has(folder)) {
    const file = resolve(folder, '.gitignore');
    const lines = project.type(file) === 'file' ? project.read(file).split(/\r?\n/) : [];
    cache.set(folder, lines.map((line) => parseRule(line, folder)).filter(Boolean));
  }
  return cache.get(folder);
}

function parseRule(line, folder) {
  let text = line.trim();
  if (!text || text.startsWith('#')) return null;
  const negated = text.startsWith('!');
  if (negated) text = text.slice(1);
  const folderOnly = text.endsWith('/');
  text = text.replace(/\/+$/, '');
  if (!text) return null;
  // At the root, `*` ignores everything, to then list what to keep. It would hide
  // every mistake.
  if (!folder && !negated && /^[*/]+$/.test(text)) return null;
  // Without a slash, a rule applies at any depth.
  const parts = text.includes('/') ? text.replace(/^\//, '').split('/') : ['**', text];
  return { negated, folderOnly, parts: parts.map(parseName) };
}

/** Splits a name that holds special characters into a list. Others stay as text. */
export function parseName(name) {
  return name !== '**' && /[*?[\\]/.test(name) ? name.match(/\[[^\]]+\]|\\?./gsu) : name;
}

export const matchParts = (pattern, parts) => wildcard(pattern, parts, '**', matchName);

export function matchName(pattern, name) {
  if (typeof pattern === 'string') return pattern === name;
  return wildcard(pattern, [...name], '*', matchCharacter);
}

function matchCharacter(pattern, character) {
  if (pattern === '?') return true;
  if (pattern.length > 2 && pattern.startsWith('[')) {
    const [, not, list] = pattern.match(/^\[([!^]?)(.*)\]$/s);
    let found = false;
    for (let i = 0; i < list.length; i++) {
      if (list[i + 1] === '-' && i + 2 < list.length) {
        found ||= list[i] <= character && character <= list[i + 2];
        i += 2;
      } else found ||= list[i] === character;
    }
    return found !== Boolean(not);
  }
  return pattern.replace(/^\\(?=.)/s, '') === character;
}

/**
 * Compares two lists, where `star` stands for any number of items. This avoids a
 * regular expression, which some patterns could slow down until it freezes.
 */
function wildcard(pattern, items, star, same) {
  let p = 0;
  let i = 0;
  let lastStar = -1;
  let retry = 0;
  while (i < items.length) {
    if (pattern[p] === star) {
      lastStar = p++;
      retry = i;
    } else if (p < pattern.length && same(pattern[p], items[i])) {
      p++;
      i++;
    } else if (lastStar !== -1) {
      p = lastStar + 1;
      i = ++retry;
    } else return false;
  }
  while (pattern[p] === star) p++;
  return p === pattern.length;
}
