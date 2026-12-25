// Read-only access to the project's files. Paths are relative to its root.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { GENERATED_FOLDERS } from './paths.js';

export function openProject(root) {
  const cache = new Map();
  const namesIn = (folder) => {
    if (!cache.has(folder)) {
      try {
        cache.set(folder, new Set(readdirSync(folder)));
      } catch {
        cache.set(folder, new Set());
      }
    }
    return cache.get(folder);
  };
  let folders;

  return {
    read: (path) => readFileSync(join(root, path), 'utf8'),

    /** Names found in a folder, by default the project root. */
    list: (folder = '') => [...namesIn(join(root, folder))],

    /** Names of the files and folders found in a folder, without links, which could loop. */
    entries(folder) {
      try {
        const entries = readdirSync(join(root, folder), { withFileTypes: true });
        const names = (list) => list.map((entry) => entry.name);
        return { files: names(entries.filter((e) => e.isFile())), folders: names(entries.filter((e) => e.isDirectory())) };
      } catch {
        return { files: [], folders: [] };
      }
    },

    /** Folders of the project, except generated ones, starting with the ones nearest to the root. */
    folders() {
      if (!folders) {
        folders = [''];
        // The list grows during the loop. A limit keeps huge projects fast.
        for (const folder of folders) {
          for (const name of subfolders(join(root, folder), cache)) folders.push(folder ? `${folder}/${name}` : name);
          if (folders.length > 10_000) break;
        }
        folders.shift();
      }
      return folders;
    },

    /** 'file', 'folder', or null if the path does not exist. */
    type(path) {
      let current = root;
      // Compare names one by one: macOS and Windows treat Guide.md and guide.md
      // as the same file, but GitHub does not, so the link would be broken there.
      for (const part of path.split('/').filter(Boolean)) {
        if (!namesIn(current).has(part)) return null;
        current = join(current, part);
      }
      try {
        return statSync(current).isDirectory() ? 'folder' : 'file';
      } catch {
        return null;
      }
    },
  };
}

/** Also fills the cache of names. Links to folders are left out, since they could loop. */
function subfolders(folder, cache) {
  try {
    const entries = readdirSync(folder, { withFileTypes: true });
    cache.set(folder, new Set(entries.map((entry) => entry.name)));
    return entries
      .filter((entry) => entry.isDirectory() && !GENERATED_FOLDERS.includes(entry.name) && entry.name !== '.git')
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}
