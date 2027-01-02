// Files given to a program, or run directly: `python scripts/build.py`, `./scripts/install.sh`.
import { inSubmodule, isIgnored } from '../git.js';
import { EXAMPLE_FILE, isSample, PLACEHOLDER } from '../names.js';
import { followCds, GENERATED_FOLDERS, isTemplate, mentionedFolders, placesOf, resolve } from '../paths.js';
import { filesByName } from '../suggest.js';

// What may come before a command: `$`, `sudo` or `NAME=value`.
const START = String.raw`^(?:[$>%]\s+)?(?:\(\s*)?(?:(?:sudo|time|env|exec|[A-Z_][A-Z\d_]*=\S*)\s+)*`;
const PROGRAM = String.raw`(?:(?:(?:uv|poetry|pipenv|pdm)\s+run\s+)?python3?(?:\.\d+)?|uv\s+run|node|bun(?:\s+run)?|deno\s+run|(?:npx\s+)?(?:tsx|ts-node)|bash|sh|zsh|source|ruby|php|perl|pwsh)`;
const GIVEN = new RegExp(`${START}${PROGRAM}\\s+(?:--?[A-Za-z][\\w-]*\\s+)*(\\S+)`);
const DIRECT = new RegExp(`${START}(\\.{1,2}\\/\\S+)`);

// A file to run, in a folder. `/opt/x.sh` is not in the project.
const FILE = /^(?!\/)[\w@./+-]*[\w@+-]\/[\w@.+-]+\.(?:py|[cm]?[jt]s|tsx|sh|bash|zsh|rb|php|pl|ps1)$/;
const MAX_PATH = 500;

// Names of examples: `scripts/tool.sh`, `tests/my_algo/run.sh`.
const EXAMPLE = /(?:^|\/)(?:tool|specific)(?:\.\w+)+$|(?:^|[/_-])(?:my|your)[_-]|(?:model|script|file)_name/;

// The guides of a skill made to be installed elsewhere are often about another project.
const SKILLS = /^(?:[^./][^/]*\/)*[\w-]*skills[\w-]*\//;

export function parse(text) {
  const command = text.trim();
  const word = (command.match(GIVEN) ?? command.match(DIRECT))?.[1] ?? '';
  if (word.length > MAX_PATH) return [];
  const name = word.replace(/^["']|["')&]+$/g, '');
  return FILE.test(name) ? [{ name }] : [];
}

/**
 * Only reports a file whose folder is known, and whose name is nowhere in the project: it may
 * also belong to the reader, to another project, or to a folder that the text does not name.
 */
export function check(item, folder, project) {
  const { name, text } = item;
  if (PLACEHOLDER.test(name) || EXAMPLE_FILE.test(name) || EXAMPLE.test(name) || isSample(name, folder, project)) return null;
  if (isTemplate(folder) || item.cds.some((cd) => isUnknown(cd, project))) return null;
  const current = followCds(folder, item, project);
  if (current === null) return null;
  const starts = [current, folder, ...mentionedFolders(item, folder, project)];
  const places = [...new Set(starts.flatMap((start) => placesOf(name, start)))];
  // null: outside the project.
  if (places.some((place) => place === null || project.type(place) || isIgnored(place, project) || inSubmodule(place, project))) return null;
  if (name.split('/').some((part) => GENERATED_FOLDERS.includes(part))) return null;
  const first = name.split('/').find((part) => !/^\.{1,2}$/.test(part));
  // For a skill, only a folder of the skill itself is certain.
  const skills = item.document.match(SKILLS)?.[0] ?? '';
  if (!starts.some((start) => placesOf(first, start).some((place) => place?.startsWith(skills) && project.type(place) === 'folder'))) return null;
  if (filesByName(project).has(name.slice(name.lastIndexOf('/') + 1).toLowerCase()) || madeFiles(text).has(resolve('', name))) return null;
  return `file "${name}" not found`;
}

/** Tells if `cd ../other-project` or `cd "$DIR"` leads to a folder that is not in the project. */
function isUnknown({ path }, project) {
  if (path.includes('$')) return true;
  const name = path.match(/^(?:\.\.\/)+(?:.*\/)?([\w.-]+)$/)?.[1];
  return name !== undefined && !project.folders().some((folder) => folder === name || folder.endsWith(`/${name}`));
}

// A command that makes a file: `curl -o x`, `cat > x`, `touch x` or `cp a x`.
const MAKES = /(?:>|\s(?:-o|-O|--output)\s|\b(?:touch|tee|nano|vim?|code)\s|\b(?:cp|mv)\s+[^\s`]{1,200}\s)\s*["']?([\w@.+/-]{1,200})/g;

let last = {}; // the files that the commands of the last document make

function madeFiles(text) {
  if (last.text !== text) last = { text, files: new Set([...text.matchAll(MAKES)].map((m) => resolve('', m[1]))) };
  return last.files;
}
