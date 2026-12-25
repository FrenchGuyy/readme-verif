#!/usr/bin/env node
import { report, run } from '../src/run.js';

const HELP = `Usage: readme-verif [files...] [--ignore name]

Run it from the root of your project. Checks README.md when no file is given.
To check many files, use a pattern in quotes: "docs/**/*.md"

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
      files.push(arg);
    }
  }

  const problems = run(process.cwd(), files, ignore);
  console.log(report(problems));
  return problems.length ? 1 : 0;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exitCode = 2;
}
