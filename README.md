<p align="center"><img src="assets/banner.svg" alt="readme-verif in a pink Windows 98 window: it reports a missing npm command and a missing file, 2 problems found" width="100%"></p>

# readme-verif

Checks that the commands and files mentioned in your README still exist.

```text
README.md
  line 9: command "npm run start" does not exist (available: dev, build)
  line 16: file "docs/guide.md" not found

2 problems found
```

It only reads files: it never runs the commands in your README.

## Use it on your computer

You need [Node.js](https://nodejs.org) 18 or later and Git. In a terminal, go to the root of your project (the folder that contains its README), then run:

```bash
npx readme-verif
```

The first time, npx asks if it can download the tool: answer `y`.

This checks the README. To check other files, list them, replacing `docs/guide.md` with your own. List only files that exist: if one is missing, the tool stops with a `file not found` error.

```bash
npx readme-verif README.md docs/guide.md
```

To check a whole folder, use a pattern. `*` stands for any name, and `**` for any number of folders. Keep the quotes, or your terminal may replace the pattern itself and miss some files:

```bash
npx readme-verif README.md "docs/**/*.md"
```

A pattern only finds Markdown files. It leaves out `node_modules`, files that Git ignores, symbolic links, submodules and hidden folders, unless you name the hidden folder: `.github/*.md`. It also leaves out changelogs, because they often mention files that are gone.

It also works on instruction files for AI agents, such as `CLAUDE.md` or `AGENTS.md`. When they are out of date, they mislead the agent:

```bash
npx readme-verif README.md CLAUDE.md
```

To stop reporting an item, add `--ignore` followed by its name, without `npm`, `run` or `make`. Repeat the option for each item:

```bash
npx readme-verif --ignore start --ignore docs/guide.md
```

The exit code is 0 if all is well, 1 if problems were found, and 2 if the tool could not run, for example because of a missing file.

## Use it on GitHub

To check your README on every change, create `.github/workflows/readme.yml` in your repository:

```yaml
name: README

on: [push, pull_request]

permissions:
  contents: read

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
      - uses: FrenchGuyy/readme-verif@v0.2.11
```

Mistakes are shown on the lines of the README that need fixing. GitHub only shows the first ones this way, so the page of the run lists them all.

To choose the files or ignore some items, replace the last line with this block. Every option is optional, with one item per line:

```yaml
      - uses: FrenchGuyy/readme-verif@v0.2.11
        with:
          files: |
            README.md
            CLAUDE.md
            docs/**/*.md
          ignore: |
            start
```

Here too, list only files that exist in your repository, or the check fails. Patterns need no quotes here, and must find at least one file.

If your project is not at the root of the repository, add `working-directory` with its folder.

## What it checks

- **JavaScript commands**: `npm run`, `pnpm run` and `yarn run`, in shell blocks and in backticks, or in `<pre>` and `<code>`, compared with the nearest `package.json` and the one at the root. With `npm --prefix site run build`, the `package.json` of `site` is used, and nothing is reported if it does not exist, unless only the letter case is wrong (`Site` instead of `site`).
- **npm without `run`**, for the scripts `test` and `start`, only in a README or in a document about the work on the project, such as `CONTRIBUTING.md`. Other documents often give these commands as an example.
- **Short forms** with pnpm and yarn, only for common names (`start`, `dev`, `build`, `test`...) or names that contain a colon. Other names may refer to an installed program, so they are not reported.
- **make targets**, in the same places, compared with the `Makefile`. When a target could come from generated rules or from a file that is not in the repository, nothing is reported.
- **Files that a command runs**, such as `python scripts/build.py`, `node tools/check.mjs` or `./scripts/install.sh`, in the same places. A file is only reported when its path starts with a folder of the project and no other file of the project has this name. After a `cd` to an unknown folder, or in a skill made for other projects, it may belong to someone else, so nothing is reported.
- **Files** that links and images point to, and paths in backticks or in `<code>` that start with a folder of the project and end with an extension, even with a line number, such as `src/run.js:12`. Letter case matters, as it does on GitHub. When a missing file seems to have moved, the message suggests its new path, but only if there is one good match. Links to a folder next to the repository, such as `../other-project/README.md`, are reported too, because they do not work on GitHub.
- **Headings** that links point to, such as `#install` or `guide.md#install`, with the names that GitHub gives them. The pages of a documentation site are left out, because each site generator names headings in its own way.

It does not check web addresses, other tools such as bun, commands aimed at another folder with an option (such as `--workspace` or `--filter`, but `npm --prefix` is checked), generated folders, or files that Git ignores or keeps in a submodule. There are two exceptions, because these links do not work on GitHub: a link to an ignored Markdown file in a README, and a link to a missing file in a generated folder that is part of the repository.

It also leaves out files that the text itself says are missing ("`old.js` was removed") or made by a program ("it writes `data.json`"), and commands that it says not to run, or whose result it gives ("`npm run lint`: passed"). It only recognizes these sentences in English.

In plans, numbered specs, decisions, reports, release notes, handoffs and dated notes, such as `docs/plans/`, `docs/reports/`, `ROADMAP.md` or `2026-02-14-notes.md`, it only checks links. These documents describe the project at another time.

It checks nothing in the Markdown files of a `test` or `tests` folder, which are often data for the tests, except those written for people, such as `README.md`.

It is mainly meant for READMEs and instruction files for AI agents. In a tutorial, it may wrongly report commands or files that belong to the reader's project: use `--ignore` for those.

## Development

There are no dependencies to install. Run the tests:

```bash
npm test
```

Try the tool on the sample project in the [example](example) folder:

```bash
npm run demo
```

Its README contains two mistakes on purpose, so this command ends with an error.

Markdown parsing is in `src/markdown.js`, code written in HTML is in `src/html.js`, the names of headings are in `src/headings.js`, and file checks are in `src/check.js`. Each tool has its own file in `src/tools`: to add another one, start with `src/tools/index.js`.

## License

[MIT](LICENSE)
