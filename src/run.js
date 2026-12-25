// Checks a list of documents. Shared by the command line and the GitHub Action.
import { existsSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve as absolute } from 'node:path';
import { check } from './check.js';
import { isIgnored } from './git.js';
import { findFiles, isPattern } from './glob.js';
import { resolve } from './paths.js';
import { openProject } from './project.js';

/**
 * Returns a list of { file, line, message }. Checks the README when `files` is empty.
 * `files` may hold patterns, such as docs/**\/*.md.
 */
export function run(root, files, ignore) {
  if (!statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`folder not found: ${root}`);
  // In a subfolder, the docs may still mention scripts and files of the whole repository.
  const top = repositoryOf(root);
  let project = openProject(top);
  let folder = relative(top, absolute(root)).replaceAll('\\', '/');
  if (folder && isIgnored(folder, project)) {
    // A separate project, that only happens to be inside another repository.
    project = openProject(root);
    folder = '';
  }

  const expand = (file) => {
    if (!isPattern(file) || project.type(resolve(folder, file)) === 'file') return [file];
    const found = findFiles(file, folder, project);
    if (!found.length) throw new Error(`no Markdown file matches: ${file}`);
    return found;
  };
  // A file listed twice must not be reported twice.
  const documents = files.length ? [...new Set(files.map(toPath).flatMap(expand))] : [findReadme(folder, project)];

  return documents.flatMap((file) => {
    const document = resolve(folder, file);
    if (project.type(document) !== 'file') throw new Error(`file not found: ${file}`);
    return check(document, project, { ignore }).map((problem) => ({ file, ...problem }));
  });
}

/** The nearest folder above that Git manages, or the folder itself. */
function repositoryOf(root) {
  for (let folder = absolute(root); ; folder = dirname(folder)) {
    if (existsSync(join(folder, '.git'))) return folder;
    if (folder === dirname(folder)) return absolute(root);
  }
}

function toPath(file) {
  const path = file.replaceAll('\\', '/');
  if (/^(\/|[a-z]:)|(^|\/)\.\.(\/|$)/i.test(path)) throw new Error(`${path}: the path must be inside the project`);
  return resolve('', path);
}

/** GitHub also shows a README found in `.github` or `docs`. Some are spelled Readme.md or readme.md. */
function findReadme(folder, project) {
  for (const place of ['', '.github', 'docs']) {
    const name = project.list(resolve(folder, place)).find((n) => /^readme\.md$/i.test(n));
    if (name && project.type(resolve(folder, `${place}/${name}`)) === 'file') return resolve(place, name);
  }
  throw new Error('no README.md in this folder. Go to the root of your project, or name the files to check.');
}

/** Lists the problems under the name of their file. */
export function report(problems) {
  const lines = [];
  let current;
  for (const { file, line, message } of problems) {
    if (file !== current) lines.push(...(lines.length ? ['', file] : [file]));
    current = file;
    lines.push(`  line ${line}: ${message}`);
  }
  if (lines.length) lines.push('');
  const count = problems.length;
  lines.push(count ? `${count} problem${count > 1 ? 's' : ''} found` : 'No problems found');
  return lines.join('\n');
}
