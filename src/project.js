// Read-only access to the project's files. Paths are relative to its root.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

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

  return {
    read: (path) => readFileSync(join(root, path), 'utf8'),

    /** Names found at the project root. */
    list: () => [...namesIn(root)],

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
