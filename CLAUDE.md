# Working on readme-verif

The README explains what the tool does and where the code is. These are the rules to follow when changing it.

- **Never run what the tool reads.** It only reads files: the commands found in a document must never be executed.
- **No dependencies.** Use only what Node.js 18 and later provide.
- **When in doubt, report nothing.** A false alarm is worse than a missed mistake. Add a test for each false alarm that gets fixed.
- **But do not go blind.** A new exception must not hide real mistakes. Before each version, measure it on real projects: hide files and scripts that their docs mention, and compare how many are noticed with the previous version.
- **English only.** Everything in the repository is written in English, in a simple tone.
- **Before finishing**, run `npm test`, then `node bin/cli.js README.md CLAUDE.md`. Both must pass.
- **Versions go up by one**: 0.2.2, then 0.2.3, without skipping a number. The version is in `package.json` and in the examples of the README.
- **Use a branch and a pull request.** Never push to `main`. Only the owner merges.
- **Ask first.** Show the changes and wait for the owner's approval before any commit, push or release.
