// npm, pnpm and yarn: scripts from package.json.
import { submodules } from '../git.js';
import { followCds, isNamed, isTemplate, listNames, mentionedFolders, resolve } from '../paths.js';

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
    .map((m) => parseScript(m[1], m[2].trim().split(/\s+/)))
    .filter(Boolean);
}

/**
 * Recognizes `npm run x`, `pnpm run x`, `yarn run x` and the short forms
 * `pnpm x` and `yarn x`. Returns { program, short, name }, or null.
 */
function parseScript(program, words) {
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
    if (short) return null;
    // npm also accepts its own options after the name, up to `--`.
    const end = words.includes('--') ? words.indexOf('--') : words.length;
    if (words.slice(0, end).some((o) => /^(-w|-ws|-C|--(workspaces?|prefix|if-present)(=.*)?)$/.test(o))) return null;
  }
  const name = (words[i] ?? '').replace(/^["'`]+|["'`.,:!?)\]]+$/g, '');
  // yarn starts what it prints with its version: `yarn run v1.22.19`.
  if (/^v\d+\.\d+\.\d+$/.test(name)) return null;
  // An address: "# pnpm https://pnpm.io" is a sentence.
  if (name.includes('://')) return null;
  // Any other character means a placeholder, such as <script>.
  return /^[\w:.@\/-]+$/.test(name) ? { program, short, name } : null;
}

export function check(item, folder, project) {
  const { program, short, name, cds } = item;
  // An older command of yarn itself.
  if (program === 'yarn' && short && name === 'check') return null;
  if (short && !COMMON_SCRIPTS.has(name) && !name.includes(':')) return null;
  const command = `${program} ${short ? '' : 'run '}${name}`;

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
    // Without a package.json above it, a page in a subfolder is often about another project.
    if (folder) return null;
    // The script may come from a submodule.
    if (submodules(project).length) return null;
    // Or from a folder that the text does not name, such as website/.
    if (project.folders().some((other) => hasScript(other, name, project))) return null;
    if (LATER.test(item.section.text)) return null;
    return `command "${command}" is mentioned, but there is no package.json`;
  }

  const manifest = readManifest(file, project);
  const scripts = manifest.scripts ?? {};
  if (Object.hasOwn(scripts, name) || name === 'env' || name === 'restart') return null;
  // `npm run lint/test` is short for two scripts.
  if (name.split('/').some((part) => Object.hasOwn(scripts, part))) return null;
  // npm provides a default `start` script when server.js exists.
  if (name === 'start' && project.type(resolve(current, 'server.js'))) return null;

  const root = project.type('package.json') ? readManifest('package.json', project) : {};
  // Docs in a subfolder often mention scripts meant to be run from the root.
  if (!cds.length && Object.hasOwn(root.scripts ?? {}, name)) return null;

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
