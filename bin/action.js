// Entry point of the GitHub Action (see action.yml).
import { appendFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { report, run } from '../src/run.js';

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
/** One item per line, so that names may contain spaces. */
const list = (name) => input(name).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

// GitHub reads these commands from the output, so special characters must be escaped.
const escape = (text) => String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (text) => escape(text).replace(/:/g, '%3A').replace(/,/g, '%2C');

/** Shows some text on the page of the run. */
function writeSummary(text) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  // Four spaces make a code block, whatever the text contains.
  if (file) appendFileSync(file, `### readme-verif\n\n${text.replace(/^(?=.)/gm, '    ')}\n`);
}

try {
  const workspace = process.env.GITHUB_WORKSPACE ?? process.cwd();
  const root = resolve(workspace, input('working-directory').replaceAll('\\', '/'));
  // Paths must start at the repository root for GitHub to show the errors on their lines.
  const problems = run(root, list('files'), list('ignore'))
    .map((problem) => ({ ...problem, file: relative(workspace, resolve(root, problem.file)).replaceAll('\\', '/') }));
  for (const { file, line, message } of problems) {
    console.log(`::error file=${escapeProperty(file)},line=${line}::${escape(message)}`);
  }
  // GitHub only shows the first errors of a step on their lines, so also list them all.
  const text = report(problems);
  console.log(text);
  if (problems.length) writeSummary(text);
  process.exitCode = problems.length ? 1 : 0;
} catch (error) {
  console.log(`::error::${escape(error.message)}`);
  process.exitCode = 2;
}
