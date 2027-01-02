// npm, pnpm and yarn: scripts from package.json.
import { inSubmodule, isIgnored, submodules } from '../git.js';
import { followCds, GENERATED_FOLDERS, isNamed, isTemplate, listNames, mentionedFolders, placesOf, resolve } from '../paths.js';

// `yarn x` runs either a script or an installed program, and we cannot always tell
// which. So this form is only reported for names that are usually scripts.
const COMMON_SCRIPTS = new Set([
  'start', 'dev', 'develop', 'build', 'test', 'lint', 'format', 'fix', 'check',
  'typecheck', 'type-check', 'watch', 'serve', 'preview', 'clean', 'docs', 'coverage', 'e2e',
]);

// The text may also mean a folder without naming it: "change into its directory and run ...".
const UNNAMED_FOLDER = /\b(?:in|into|inside|from)\s+(?:the|its|each|their|any|that)\s+(?:(?:package|example|app|module|workspace|plugin)(?:['’]s)?\s+)?(?:folder|directory)\b/i;

// "These commands work once the first branch is merged".
const LATER = /\bcommands?\s+(?:will\s+)?(?:only\s+)?(?:work|exist|be\s+available)s?\s+(?:once|after|when)\b/i;

export function parse(text) {
  const commands = /(?<![\w.@\/-])(npm|pnpm|yarn)\s+([^#]*?)(?=\s(?:npm|pnpm|yarn)\s|#|$)/g;
  return [...text.matchAll(commands)]
    .map((m) => ({ ...parseScript(m[1], m[2].trim().split(/\s+/)), ...findProgram(text.slice(0, m.index)) }))
    // In `sandbox run -- npm test`, this is only an example of a command.
    .filter(({ name, noRun, isAfterDashes }) => name && !(noRun && isAfterDashes));
}

/** Tells if a command is given to another program: `watchexec -e js npm run build`. */
function findProgram(before) {
  const [program = '', ...words] = before.replace(/^\s*[$>%]\s+/, '').trim().split(/\s+/);
  return {
    isAfterDashes: /\s--\s+$/.test(before),
    isArgument: /^[a-z][\w-]*$/.test(program) && !/^(?:sudo|doas|time|env|nice|npx|dotenv)$/.test(program) && words.some((word) => /^--?[a-z]/.test(word)),
  };
}

// The scripts that npm runs without the word "run".
const WITHOUT_RUN = /^(?:test|start)$/;

/**
 * Recognizes `npm run x`, `pnpm run x`, `yarn run x` and the short forms
 * `pnpm x` and `yarn x`. Returns { program, short, name }, or null. With
 * `npm --prefix site run x`, there is also a `directory`. `npm test` and `npm start`
 * only run scripts, never an installed program, so `short` is false and `noRun` is true.
 */
function parseScript(program, allWords) {
  const { words, directory } = program === 'npm' ? takePrefix(allWords) : { words: allWords };
  // Options before the name. With pnpm and yarn they often select another package
  // (--filter, -r, --cwd...), so --silent is the only one we can safely skip over.
  let short = true;
  let i = 0;
  for (; i < words.length; i++) {
    if (short && /^(run|run-script)$/.test(words[i])) short = false;
    else if (!words[i].startsWith('-')) break;
    else if (program !== 'npm' && !/^(--silent|-s)$/.test(words[i])) return null;
  }
  if (program === 'npm') {
    if (short && !WITHOUT_RUN.test(words[i] ?? '')) return null;
    // npm also accepts its own options after the name, up to `--`.
    const end = words.includes('--') ? words.indexOf('--') : words.length;
    if (words.slice(0, end).some((o) => /^(-w|-ws|--(workspaces?|if-present)(=.*)?)$/.test(o))) return null;
  }
  const noRun = program === 'npm' && short;
  if (noRun) short = false;
  const name = (words[i] ?? '').replace(/^["'`]+|["'`.,:!?)\]]+$/g, '');
  // yarn starts what it prints with its version: `yarn run v1.22.19`.
  if (/^v\d+\.\d+\.\d+$/.test(name)) return null;
  // An address: "# pnpm https://pnpm.io" is a sentence.
  if (name.includes('://')) return null;
  // Any other character means a placeholder, such as <script>.
  if (!/^[\w:.@\/-]+$/.test(name)) return null;
  // So do capital letters, such as NAME or YOUR_SCRIPT.
  if (/^[A-Z][A-Z_-]*$/.test(name)) return null;
  // `--prefix .` is the folder where the reader is, as without this option.
  if (directory === undefined || /^\.\/*$/.test(directory)) return { program, short, noRun, name };
  // The same goes for the folder, such as <folder> or $DIR.
  return /^[\w.@\/-]+$/.test(directory) ? { program, short, noRun, name, directory } : null;
}

/** Takes `--prefix site`, `--prefix=site` or `-C site` out of the words, up to `--`. */
function takePrefix(allWords) {
  const words = [];
  let directory;
  for (let i = 0; i < allWords.length; i++) {
    if (allWords[i] === '--') return { words: [...words, ...allWords.slice(i)], directory };
    const option = allWords[i].match(/^(?:--prefix|-C)(?:=(.*))?$/);
    if (option) directory = (option[1] ?? allWords[++i] ?? '').replace(/^(["'])(.*)\1$/, '$2');
    else words.push(allWords[i]);
  }
  return { words, directory };
}

export function check(item, folder, project) {
  if (item.directory !== undefined) return checkPrefix(item, folder, project);
  const { program, short, noRun, name, cds, sentence, isSecondLook } = item;
  // An older command of yarn itself.
  if (program === 'yarn' && short && name === 'check') return null;
  if (short && !COMMON_SCRIPTS.has(name) && !name.includes(':')) return null;
  if (noRun && isAnyProject(item, folder, project)) return null;
  const command = `${program} ${short || noRun ? '' : 'run '}${name}`;

  let current = followCds(folder, item, project);
  if (current === null) return null;
  for (const mentioned of cds.length ? [] : mentionedFolders(item, folder, project)) {
    if (hasScript(mentioned, name, project)) return null;
  }
  // Like npm, walk up to the nearest package.json.
  while (current && !project.type(resolve(current, 'package.json'))) current = resolve(current, '..');
  const file = resolve(current, 'package.json');
  // The docs of a template are about the project that it creates.
  if (isTemplate(folder) && !isTemplate(current)) return null;
  if (!project.type(file)) {
    // The project may use another language. But after `cd site`, the root is only a second place to look.
    if (noRun && !isSecondLook) return null;
    // Without a package.json above it, a page in a subfolder is often about another project.
    if (folder) return null;
    // The script may come from a submodule.
    if (submodules(project).length) return null;
    // Or from a folder that the text does not name, such as website/.
    if (project.folders().some((other) => hasScript(other, name, project))) return null;
    if (LATER.test(item.section.text) || item.isExample) return null;
    return `command "${command}" is mentioned, but there is no package.json`;
  }

  const manifest = readManifest(file, project);
  const scripts = manifest.scripts ?? {};
  if (accepts(scripts, name, current, project)) return null;

  const root = project.type('package.json') ? readManifest('package.json', project) : {};
  // A project without any script, such as a set of agents, explains the commands of other projects.
  if (item.isGuide && COMMON_SCRIPTS.has(name) && !manifest.scripts && !root.scripts) return null;
  // Docs in a subfolder often mention scripts meant to be run from the root.
  if (!cds.length && Object.hasOwn(root.scripts ?? {}, name)) return null;

  // The README of a library tells how to add it to an application, which then starts. But
  // after `git clone`, the reader is in the library itself.
  if (noRun && name === 'start' && !cds.some((cd) => cd.cloned) && isInstalled(manifest.name, item.text)) return null;

  // Another folder may be the one that starts, or has the tests. A package only means another
  // folder if the text has its name: "start the server with `npm start`".
  const words = new Set(noRun && current ? sentence.toLowerCase().match(/[\w-]+/g) : []);
  if (noRun && project.folders().some((f) => (!current || words.has(f.split('/').pop().toLowerCase())) && hasScript(f, name, project))) return null;

  if (program === 'yarn' || short) {
    // yarn and the short form also run programs that come from dependencies.
    if ([manifest, root].some((m) => Object.hasOwn({ ...m.dependencies, ...m.devDependencies }, name))) return null;
    // yarn finds a script whose name contains a colon in any workspace.
    if (program === 'yarn' && name.includes(':') && root.workspaces) return null;
  }
  // The text may say which folder has the script: "in the website folder, run ...".
  const places = [...item.sentence.matchAll(/\b(?:in|inside|under|from)\s+(?:the\s+)?["'`*]*([\w@./-]+)/gi)].map((m) => m[1]);
  if (!cds.length && places.length
    && isNamed(project.folders().filter((f) => hasScript(f, name, project)), places.join(' '))) return null;
  // But in a package with its own docs, it is the folder of these docs.
  if (!cds.length && !current && UNNAMED_FOLDER.test(item.sentence) && project.folders().some((f) => hasScript(f, name, project))) return null;
  return `command "${command}" does not exist (available: ${listNames(Object.keys(scripts))})`;
}

/**
 * Checks `npm --prefix site run x`. Here npm only reads site/package.json, without walking up.
 * An unknown folder may belong to the reader's project, so it is only reported when its name
 * differs from a real one by letter case.
 */
function checkPrefix(item, folder, project) {
  const { name, directory, noRun } = item;
  const current = followCds(folder, item, project);
  if (current === null || isTemplate(folder)) return null;
  // The command may start from the folder of the document, from the root, or from a folder
  // that the text names.
  const starts = [current, folder, ...mentionedFolders(item, folder, project)];
  const places = [...new Set(starts.flatMap((start) => placesOf(directory, start)))].filter((place) => place !== null);
  const targets = places.filter((place) => project.type(resolve(place, 'package.json')) === 'file');
  if (!targets.length) return checkCase(item, places, project);

  let available;
  for (const target of targets) {
    if (isUnsure(target, project)) return null;
    let scripts;
    try {
      scripts = readManifest(resolve(target, 'package.json'), project).scripts ?? {};
    } catch {
      return null; // a folder that is only named may hold a template
    }
    if (accepts(scripts, name, target, project)) return null;
    available ??= Object.keys(scripts);
  }
  return `command "npm --prefix ${directory} ${noRun ? '' : 'run '}${name}" does not exist (available: ${listNames(available)})`;
}

// The same command for other languages: "run `npm test`, `cargo test` or `pytest`".
const OTHER_TESTS = /\bpytest\b|\b(?:cargo|go|mvn|gradle|gradlew|dotnet|mix|rspec|swift|flutter)\s+test\b/;

// "Go to `examples/basic`", or `cd path/to/project`.
const EXAMPLE_FOLDER = /(?:^|\/)(?:examples?|demos?|samples?|path\/to)\//;

// These documents are about the project itself, also in another language: README.zh-CN.md.
const ABOUT_PROJECT = /(^|\/)(readme|agents|claude|gemini|contributing|development|building|testing)(?:[._-][a-z]{2}(?:[-_][a-z]{2,4})?)?\.md$/i;

/**
 * `npm test` and `npm start` are the same in most projects, so many documents give them as an
 * example. Only a README, or a document about the work on the project, is about its own scripts.
 */
function isAnyProject({ name, document, cds, mentions, sentence, around = sentence }, folder, project) {
  const [, , kind] = document.match(ABOUT_PROJECT) ?? [];
  return !kind || [...mentions].some((name) => EXAMPLE_FOLDER.test(name)) || OTHER_TESTS.test(around) || sentence.toLowerCase().includes(`no \`${name}\``) || /(^|\/)create-[^/]+$/.test(folder)
    || (folder !== '' && /readme/i.test(kind) && !cds.length && !project.type(resolve(folder, 'package.json')));
}

const INSTALL = /\b(?:npm\s+(?:i|install|add)|pnpm\s+(?:i|install|add)|yarn\s+add)\s([^\n`;&|#]*)/g;

/**
 * Tells if a text installs this package in the project of the reader: `npm install my-library`.
 * With `-g`, it is a program, and the project of the reader does not change.
 */
function isInstalled(name, text) {
  return typeof name === 'string' && [...text.matchAll(INSTALL)].map((m) => m[1].split(/\s+/))
    .some((words) => !words.some((word) => /^(?:-g|--global)$/.test(word)) && words.some((word) => word.replace(/(.)@.*$/, '$1') === name));
}

/** Tells if the package.json of a folder may be missing, or different, for the reader. */
function isUnsure(folder, project) {
  return isTemplate(folder) || inSubmodule(folder, project) || (folder !== '' && isIgnored(folder, project))
    || folder.split('/').some((part) => GENERATED_FOLDERS.includes(part));
}

// Commands that make a folder, whose name the reader may choose. `npx` runs any program, so
// the folder must be one of its words, and not the value of `--prefix`.
const MAKES_FOLDER = /\b(?:git\s+clone|mkdir|degit|npx|bunx|(?:npm|yarn|pnpm|bun)\s+(?:create|init|dlx)|(?:ng|nest|vue)\s+(?:new|create))\s[^\n`]*/g;
const FOLDER_OPTION = /\s(?:--(?:prefix|dir|cwd)|-C)[\s=]+\S+/g;

/** Reports `npm --prefix apps/Web` when only apps/web exists: it fails on Linux. */
function checkCase({ directory, text }, places, project) {
  if (places.some((place) => project.type(place))) return null;
  const written = directory.replace(/\/+$/, '').split('/');
  const hints = new Set();
  for (const place of places) {
    const real = findOtherCase(place, project);
    if (!real || project.type(resolve(real, 'package.json')) !== 'file') continue;
    if (isUnsure(place, project) || isUnsure(real, project)) return null;
    // Only the names change, not what comes before: `../Web` leads to `../web`.
    const names = real.split('/').slice(-written.length);
    const start = written.length - names.length;
    hints.add(written.map((part, i) => (names[i - start]?.toLowerCase() === part.toLowerCase() ? names[i - start] : part)).join('/'));
  }
  if (hints.size !== 1) return null;
  const [hint] = hints;

  const wrong = written.filter((part, i) => part !== hint.split('/')[i]);
  // APP may stand for a name to choose.
  if (!wrong.length || wrong.some((part) => !/[a-z]/.test(part))) return null;
  const made = (text.match(MAKES_FOLDER) ?? []).join('\n').replace(FOLDER_OPTION, ' ')
    .split(/[\s/"'&|;(){},]+/).map((word) => word.replace(/\.git$/, ''));
  if (wrong.some((part) => made.includes(part))) return null;
  return `folder "${directory}" not found (did you mean "${hint}"?)`;
}

/** Finds the only folder whose path is the same except for letter case, or returns null. */
function findOtherCase(path, project) {
  let current = '';
  for (const part of path.split('/')) {
    const exact = resolve(current, part);
    if (project.type(exact) === 'folder') {
      current = exact;
      continue;
    }
    const close = project.list(current)
      .filter((name) => name.toLowerCase() === part.toLowerCase())
      .map((name) => resolve(current, name))
      .filter((folder) => project.type(folder) === 'folder');
    if (close.length !== 1) return null;
    [current] = close;
  }
  return current;
}

/** Tells if npm can run this name with the scripts of a folder. */
function accepts(scripts, name, folder, project) {
  if (Object.hasOwn(scripts, name) || name === 'env' || name === 'restart') return true;
  // `npm run lint/test` is short for two scripts.
  if (name.split('/').some((part) => Object.hasOwn(scripts, part))) return true;
  // npm provides a default `start` script when server.js exists.
  return name === 'start' && Boolean(project.type(resolve(folder, 'server.js')));
}

function hasScript(folder, name, project) {
  const file = resolve(folder, 'package.json');
  if (!project.type(file)) return false;
  try {
    return Object.hasOwn(readManifest(file, project).scripts ?? {}, name);
  } catch {
    return false; // a folder that is only named may hold a template
  }
}

const manifests = new WeakMap(); // project => { file: content }

function readManifest(file, project) {
  if (!manifests.has(project)) manifests.set(project, new Map());
  const known = manifests.get(project);
  if (!known.has(file)) {
    try {
      // Some editors add an invisible mark at the start of the file.
      known.set(file, JSON.parse(project.read(file).replace(/^\uFEFF/, '')) ?? {});
    } catch {
      throw new Error(`${file} is not valid JSON`);
    }
  }
  return known.get(file);
}
