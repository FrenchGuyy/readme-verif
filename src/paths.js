// Path helpers. Every path is relative to the project root, which is ''.
import { inSubmodule } from './git.js';

// Usually generated, so missing from the repository without that being a mistake.
export const GENERATED_FOLDERS = ['node_modules', 'dist', 'build', 'coverage'];

/** Joins two paths. Returns null when the result is outside the project. */
export function resolve(base, next) {
  const parts = base ? base.split('/') : [];
  for (const part of next.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') parts.push(part);
    else if (parts.length) parts.pop();
    else return null;
  }
  return parts.join('/');
}

/**
 * Follows a list of `cd` commands from a folder. Returns null when they lead
 * to a folder whose files are not part of the repository.
 */
export function followCds(folder, cds, project) {
  let current = folder;
  for (const { path, created } of cds) {
    const known = [resolve(current, path), resolve('', path)]
      .find((f) => f !== null && project.type(f) === 'folder');
    if (known === undefined) {
      const name = path.split('/').filter(Boolean).pop();
      if (created || GENERATED_FOLDERS.includes(name) || /^\/(usr|opt|tmp|var|etc)\//.test(path)) return null;
    }
    // Unknown folder: usually `cd my-project` after a git clone, so the root.
    current = known ?? '';
    if (inSubmodule(current, project)) return null;
  }
  return current;
}

/** Folders named in the same section as a command: "run `make html` in `docs`". */
export function mentionedFolders({ mentions = [] }, folder, project) {
  return [...mentions]
    .flatMap((name) => [resolve(folder, name), resolve('', name)])
    .filter((f) => f && project.type(f) === 'folder');
}

/** Lists names for a message, without flooding the terminal. */
export function listNames(names, max = 15) {
  if (!names.length) return 'none';
  return names.slice(0, max).join(', ') + (names.length > max ? ', ...' : '');
}
