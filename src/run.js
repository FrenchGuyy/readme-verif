// Checks a list of documents. Shared by the command line and the GitHub Action.
import { check } from './check.js';
import { openProject } from './project.js';

/** Returns a list of { file, line, message }. Checks the README when `files` is empty. */
export function run(root, files, ignore) {
  const project = openProject(root);
  // Some projects spell it Readme.md or readme.md.
  const documents = files.length
    ? files.map((file) => file.replaceAll('\\', '/').replace(/^(\.\/)+/, ''))
    : [project.list().find((name) => /^readme\.md$/i.test(name)) ?? 'README.md'];

  return documents.flatMap((file) => {
    if (/^(\/|[a-z]:)|(^|\/)\.\.(\/|$)/i.test(file)) {
      throw new Error(`${file}: the path must be inside the project`);
    }
    if (project.type(file) !== 'file') throw new Error(`file not found: ${file}`);
    return check(file, project, { ignore }).map((problem) => ({ file, ...problem }));
  });
}

export function summary(count) {
  return count ? `${count} problem${count > 1 ? 's' : ''} found` : 'No problems found';
}
