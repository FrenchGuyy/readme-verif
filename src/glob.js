// Finds the Markdown files that a pattern such as docs/**/*.md stands for.
import { inSubmodule, isIgnored, matchName, matchParts, parseName } from './git.js';
import { resolve } from './paths.js';

// These tell what the project used to have, so what they mention is often gone. A page
// such as commands/changelog.md is about something else.
const HISTORY = /^(?:CHANGELOG\b|(?:Changelog|CHANGES|Changes|HISTORY|History)\.|[Rr](?:elease|ELEASE)[-_]?[Nn](?:otes|OTES)\b)/;

export const isPattern = (path) => /[*?]/.test(path);

/**
 * Returns the paths of these files, from `folder`. As in most shells, hidden names must be
 * written: `.github/*.md`. Links are left out, since they lead to files found elsewhere.
 * Changelogs are too, unless the pattern names them: `CHANGELOG*.md`.
 */
export function findFiles(pattern, folder, project) {
  // Next.js has folders such as [id], so brackets have no special meaning here.
  const parts = pattern.split('/').map((name) => parseName(name.replace(/\[/g, '\\[')));
  const names = pattern.split('/');
  const fixed = names.slice(0, names.findIndex(isPattern));
  const depth = parts.includes('**') ? Infinity : parts.length;
  const hidden = parts.filter((part) => part[0] === '.');
  const wantsHistory = HISTORY.test(names.at(-1));
  const isLeftOut = (name, path) => name === 'node_modules' || name === '.git'
    || (name.startsWith('.') && !hidden.some((part) => matchName(part, name)))
    || isIgnored(path, project) || inSubmodule(path, project);

  const found = [];
  const visit = (place) => {
    const { files, folders } = project.entries(resolve(folder, place.join('/')));
    const keep = (name) => !isLeftOut(name, resolve(folder, [...place, name].join('/')));
    for (const name of files) {
      if (/\.(md|mdx|markdown)$/i.test(name) && (wantsHistory || !HISTORY.test(name)) && matchParts(parts, [...place, name]) && keep(name)) found.push([...place, name].join('/'));
    }
    if (place.length + 1 < depth) folders.filter(keep).forEach((name) => visit([...place, name]));
  };
  if (project.type(resolve(folder, fixed.join('/'))) === 'folder') visit(fixed);
  return found.sort();
}
