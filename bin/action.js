// Entry point of the GitHub Action (see action.yml).
import { join, posix } from 'node:path';
import { run, summary } from '../src/run.js';

const input = (name) => (process.env[`INPUT_${name.toUpperCase()}`] ?? '').trim();
/** One item per line, so that names may contain spaces. */
const list = (name) => input(name).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

// GitHub reads these commands from the output, so special characters must be escaped.
const escape = (text) => String(text).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escapeProperty = (text) => escape(text).replace(/:/g, '%3A').replace(/,/g, '%2C');

try {
  const folder = input('working-directory') || '.';
  const root = join(process.env.GITHUB_WORKSPACE ?? process.cwd(), folder);
  const problems = run(root, list('files'), list('ignore'));
  for (const { file, line, message } of problems) {
    // The path must start at the repository root for GitHub to show the error on the line.
    const path = posix.join(folder, file);
    console.log(`::error file=${escapeProperty(path)},line=${line}::${escape(message)}`);
  }
  console.log(summary(problems.length));
  process.exitCode = problems.length ? 1 : 0;
} catch (error) {
  console.log(`::error::${escape(error.message)}`);
  process.exitCode = 2;
}
