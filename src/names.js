// Names that stand for others, in examples.
import { resolve } from './paths.js';

// Names to replace, such as vX.Y.Z.md, X-Y.md, xx.json, path/name.php, RFC-NNNN.md, YYYY-MM-DD.md,
// 1.MINOR.md, PLUGIN_NAME.js, your-app/, my-app/, foo.js, a/.../b or src/...js.
export const PLACEHOLDER = /(^|[^A-Za-z])v?(X[.-]Y|(?<=v)N|N{3,}|X{3,}|YYYY|MAJOR|MINOR)(?![A-Za-z])|[A-Z]_(?:NAME|TYPE|URL)(?![A-Za-z])|(?:^|\/)(?:x{2,}|path\/name)\.[a-z]+$|^(?:[a-z_]+_)?url$|^\[[A-Z][A-Z_]*\]$|(^|\/)(your[-_]|\.\.\.|(my[-_](app|project|plugin|package|component|feature|skill)|[Ff]oo|[Bb]ar|[Bb]az)(?![\w-]))/;

// In a text, also example.md, my_plugin.py, X.glsl or x.md. A link usually leads to a real file.
export const EXAMPLE_FILE = /(^|\/)(?:(?:example|you|X)\.|x\.(?!(?:svg|png)$)|my[-_][\w-]+\.(?!md$))\w+$/;

// And stt/myprovider.py, Sources/MyAppKit/a.swift or lib/LANG/a.md, unless this folder exists.
const SAMPLE = /\/(?:(?:my(?:app|plugin|provider|project|package|component|feature|skill|module|service|tool|extension)(?![a-z])|My(?:App|Plugin|Provider|Project|Package|Component|Feature|Skill|Module|Service|Tool|Extension)(?![a-z]))[^/]*|(?:NAME|APP|TASK|SLUG|ID|KEY|LANG|MODULE|PACKAGE|PLUGIN)(?=\/))|\/(?:NAME|KEY|ID)\.\w+(?:\.\w+)?$|[-_]N\.\w+$/;

/** Tells if a part of a path is an example name, which is not the name of a folder of the project. */
export function isSample(path, folder, project) {
  const match = path.match(SAMPLE);
  if (!match) return false;
  const start = path.slice(0, match.index + match[0].length);
  return ![folder, ''].some((f) => project.type(resolve(f, start)));
}
