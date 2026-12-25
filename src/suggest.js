// Finds where a missing file may have gone.
import { inSubmodule, isIgnored } from './git.js';
import { resolve } from './paths.js';

// Names that many folders have, so finding one elsewhere means little.
const COMMON_NAME = /^(?:index|main|mod|lib|page|readme|license|package|config|types|utils|setup|agents|claude|skill|__init__)\.[^.]+$|^[^.]+$/;
const COMMON_FOLDER = /^(?:src|lib|docs?|tests?|app|core|scripts)$/;

// Folders with copies of files, which are not the ones that the docs mean.
const COPIES = /(^|\/)(?:fixtures?|__fixtures__|testdata|examples?|templates?|vendor|third_party)\//;

// Extensions that often replace one another.
const KINDS = [/^[cm]?[jt]sx?$/, /^(?:png|jpe?g|svg|gif|webp|avif)$/, /^(?:ya?ml|jsonc?|json5|toml)$/, /^(?:mdx?|rst|txt|adoc|)$/];

const nameOf = (path) => path.slice(path.lastIndexOf('/') + 1);
const folderOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
const extensionOf = (name) => name.match(/.\.([^.]+)$/)?.[1] ?? '';
const withoutExtension = (name) => name.replace(/(.)\.[^.]+$/, '$1');

/**
 * Returns the path of the only good match for a missing file, from the project root, or
 * null. `path` is what the document says, `wanted` holds the places where the file could
 * have been, and `folder` is the folder of the document.
 */
export function suggest(path, wanted, folder, project) {
  const found = fromRoot(path, project) ?? otherExtension(wanted, project) ?? otherFolder(wanted, folder, project);
  return found && !isIgnored(found, project) && !inSubmodule(found, project) ? found : null;
}

/** A link in docs/ to `src/run.js` was probably written as if from the root. */
function fromRoot(path, project) {
  const full = path.replace(/^(?:\.{0,2}\/)+/, '');
  return full.includes('/') && project.type(full) ? resolve('', full) : null;
}

/** `src/run.js` may have become `src/run.ts`. */
function otherExtension(wanted, project) {
  const found = new Set();
  for (const path of wanted) {
    const name = nameOf(path);
    const kind = KINDS.find((k) => k.test(extensionOf(name)));
    if (!kind) continue;
    for (const other of project.list(folderOf(path))) {
      if (other === name || withoutExtension(other) !== withoutExtension(name) || !kind.test(extensionOf(other))) continue;
      const full = resolve(folderOf(path), other);
      if (project.type(full) === 'file') found.add(full);
    }
  }
  return found.size === 1 ? [...found][0] : null;
}

/** Looks for the same name in the other folders, and keeps the path that looks the most like the old one. */
function otherFolder(wanted, folder, project) {
  const name = nameOf(wanted[0]).toLowerCase();
  let best = [];
  let most = 1;
  const canCopy = wanted.some((path) => COPIES.test(path)) || COPIES.test(`${folder}/`);
  for (const path of filesByName(project).get(name) ?? []) {
    if (!canCopy && COPIES.test(path)) continue;
    const score = Math.max(...wanted.map((w) => commonEnd(w, path)));
    if (COMMON_NAME.test(name) && path.split('/').slice(-score, -1).every((part) => COMMON_FOLDER.test(part))) continue;
    if (score > most) best = [];
    if (score >= most) {
      best.push(path);
      most = score;
    }
  }
  // A document is more often about the files next to it.
  if (best.length > 1 && folder) best = best.filter((path) => path.startsWith(`${folder}/`));
  return best.length === 1 ? best[0] : null;
}

/** Number of names that two paths share, from the end. */
function commonEnd(a, b) {
  const [x, y] = [a, b].map((path) => path.toLowerCase().split('/').reverse());
  let count = 0;
  while (count < x.length && x[count] === y[count]) count++;
  return count;
}

const indexes = new WeakMap(); // project => Map of lowercase name => paths

/** Paths of the files and folders of a project, by lowercase name. */
export function filesByName(project) {
  if (!indexes.has(project)) {
    const index = new Map();
    for (const folder of ['', ...project.folders()]) {
      for (const name of project.list(folder)) {
        const key = name.toLowerCase();
        if (!index.has(key)) index.set(key, []);
        index.get(key).push(resolve(folder, name));
      }
    }
    indexes.set(project, index);
  }
  return indexes.get(project);
}

/** Writes a path the way a link in `folder` would: `../src/run.js`. */
export function pathFrom(folder, path) {
  const from = folder ? folder.split('/') : [];
  const to = path.split('/');
  while (from.length && to.length > 1 && from[0] === to[0]) {
    from.shift();
    to.shift();
  }
  return [...from.map(() => '..'), ...to].join('/');
}
