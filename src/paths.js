// Path helpers. Every path is relative to the project root, which is ''.
import { inSubmodule } from './git.js';

// Usually generated, so missing from the repository without that being a mistake.
export const GENERATED_FOLDERS = ['node_modules', 'dist', 'build', 'coverage'];

const TEMPLATE = /template/i;

// A folder to choose, as in `cd examples/<name>` or `cd packages/your-package`.
const TO_CHOOSE = /[<>{}*]|(^|\/)(path-to|your|my|some)[-_]|NAME/;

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

/** Where a path may start from: a folder, the project root, or a folder in between. */
export function placesOf(path, folder) {
  const places = [resolve(folder, path), resolve('', path)];
  for (let above = folder && resolve(folder, '..'); above; above = resolve(above, '..')) places.push(resolve(above, path));
  return places;
}

/**
 * Follows a list of `cd` commands from a folder. Returns null when they lead
 * to a folder whose files are not part of the repository. `home` is where an
 * unknown folder leads.
 */
export function followCds(folder, { cds, home = '' }, project) {
  let current = folder;
  for (const { path, created, cloned } of cds) {
    const outside = /^(\.\.\/)+[\w.-]/.test(path) && resolve(current, path) === null;
    // After an unknown folder, `cd ../web` may still be about web/.
    // Just after `git clone`, `cd name` leads to the project itself, and `cd name/web` to web/.
    const places = cloned ? [path, path.replace(/^(?:\.\/)*[^/]+\/(?=[^/])/, '')].flatMap((p) => [resolve(current, p), resolve('', p)]) : placesOf(path, current);
    const known = [...places, outside ? resolve('', path.replace(/^(\.\.\/)+/, '')) : null]
      .find((f) => f !== null && project.type(f) === 'folder');
    if (known === undefined) {
      const name = path.split('/').filter(Boolean).pop();
      if (created || GENERATED_FOLDERS.includes(name) || /^\/(usr|opt|tmp|var|etc)\//.test(path)) return null;
      // Another project, next to this one.
      if (outside) return null;
      const first = path.match(/^(?:\.\/)*([\w-][^/]*)\/./)?.[1];
      if (first && TO_CHOOSE.test(path) && [current, ''].some((f) => project.type(resolve(f, first)) === 'folder')) return null;
    }
    // Unknown folder: usually `cd my-project` after a git clone, so the root.
    current = known ?? home;
    if (inSubmodule(current, project)) return null;
  }
  return current;
}

// "Use the Makefile [here](https://github.com/owner/project/tree/main/docs/examples)", or `docs/Makefile`.
export const FOLDER_OF_MAKEFILE = /\bmakefile\b[^\n]{0,80}https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/tree\/[\w.-]+\/([\w./-]+)|(?<![\w./-])([\w.-]+(?:\/[\w.-]+)*)\/makefile\b/gi;

/**
 * Folders named in the same section as a command: "run `make html` in `docs`". `addresses` holds
 * the folders of a Makefile whose full address is anywhere in the document.
 */
export function mentionedFolders({ mentions = [], addresses = [] }, folder, project) {
  return [...[...mentions].flatMap((name) => placesOf(name, folder)), ...addresses.map((path) => resolve('', path))]
    .filter((f) => f && project.type(f) === 'folder');
}

/**
 * Tells if `path` probably starts from a folder that the document is not in: one that
 * the section names ("the editor-ui package reads `src/routes.ts`"), or a template,
 * whose files end up in the reader's project.
 */
export function startsElsewhere(path, folder, section, project) {
  const holders = project.folders().filter((f) => project.type(resolve(f, path)));
  return isNamed(holders, section.text) || (holders.length <= MANY && !isTemplate(folder) && holders.some(isTemplate));
}

export const isTemplate = (folder) => TEMPLATE.test(folder);

// What is found in more folders than this, such as src/index.ts, says nothing about
// which one is meant.
export const MANY = 3;

/** Tells if some text names one of these folders. */
export function isNamed(folders, text) {
  if (!folders.length || folders.length > MANY) return false;
  const words = new Set(text.toLowerCase().split(/[^\w.-]+/).map((word) => word.replace(/^\.+|\.+$/g, '')));
  return folders.some((f) => words.has(f.slice(f.lastIndexOf('/') + 1).toLowerCase()));
}

/** Lists names for a message, without flooding the terminal. */
export function listNames(names, max = 15) {
  if (!names.length) return 'none';
  return names.slice(0, max).join(', ') + (names.length > max ? ', ...' : '');
}
