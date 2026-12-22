#!/usr/bin/env node
import { check } from '../src/check.js';
import { openProject } from '../src/project.js';

const HELP = `Usage: readme-verif [files...] [--ignore name]

Run it from the root of your project. Checks README.md when no file is given.

  --ignore name   do not report this script or file (can be repeated)
  -h, --help      show this help

Exit code: 0 if all is well, 1 if problems were found, 2 on error.`;

function main(args) {
  const files = [];
  const ignore = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help' || arg === '-h') {
      console.log(HELP);
      return 0;
    }
    if (arg === '--ignore') {
      if (args[i + 1] === undefined) throw new Error('--ignore needs a name');
      ignore.push(args[++i]);
    } else if (arg.startsWith('-')) {
      throw new Error(`unknown option: ${arg}`);
    } else {
      files.push(arg.replaceAll('\\', '/').replace(/^(\.\/)+/, ''));
    }
  }

  const project = openProject(process.cwd());
  // Some projects spell it Readme.md or readme.md.
  if (!files.length) files.push(project.list().find((name) => /^readme\.md$/i.test(name)) ?? 'README.md');

  let total = 0;
  for (const file of files) {
    if (/^(\/|[a-z]:)|(^|\/)\.\.(\/|$)/i.test(file)) {
      throw new Error(`${file}: the path must be inside the project`);
    }
    if (project.type(file) !== 'file') throw new Error(`file not found: ${file}`);
    const problems = check(file, project, { ignore });
    if (problems.length) console.log(file);
    for (const { line, message } of problems) console.log(`  line ${line}: ${message}`);
    if (problems.length) console.log('');
    total += problems.length;
  }
  console.log(total ? `${total} problem${total > 1 ? 's' : ''} found` : 'No problems found');
  return total ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 2;
}
