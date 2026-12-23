# readme-verif

[English](README.md)

Vérifie que les commandes et les fichiers cités dans votre README existent encore.

```text
README.md
  line 9: command "npm run start" does not exist (available: dev, build)
  line 16: file "docs/guide.md" not found

2 problems found
```

L'outil affiche ses messages en anglais. Il lit seulement les fichiers : il n'exécute jamais les commandes du README.

## Essayer

Il faut [Node.js](https://nodejs.org) 18 ou plus récent. Il n'y a aucune dépendance à installer.

```bash
npm run demo
```

Cette commande vérifie le faux projet du dossier [example](example), dont le README contient deux erreurs volontaires. L'outil signale alors un échec : c'est normal.

## Vérifier un autre projet

Depuis la racine de ce projet, en adaptant le chemin :

```bash
node /chemin/vers/readme-verif/bin/cli.js
node /chemin/vers/readme-verif/bin/cli.js README.md docs/guide.md
```

Pour ne pas signaler un élément, ajoutez `--ignore` suivi de son nom, par exemple `--ignore start`.

## L'utiliser sur GitHub

Pour vérifier votre README à chaque modification, créez `.github/workflows/readme.yml` dans votre dépôt :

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
      - uses: FrenchGuyy/readme-verif@v0.2.0
```

Les erreurs s'affichent sur les lignes du README à corriger. Toutes les options sont facultatives, avec un élément par ligne :

```yaml
      - uses: FrenchGuyy/readme-verif@v0.2.0
        with:
          files: |
            README.md
            docs/guide.md
          ignore: |
            start
```

Si votre projet n'est pas à la racine du dépôt, ajoutez `working-directory` avec son dossier.

## Ce qui est vérifié

- **Les commandes** `npm run`, `pnpm run` et `yarn run`, dans les blocs de terminal et le code entre accents graves, comparées au `package.json` le plus proche et à celui de la racine.
- **Leurs formes courtes** avec pnpm et yarn, seulement pour les noms habituels (`start`, `dev`, `build`, `test`…) ou qui contiennent « : ». Les autres noms peuvent désigner un programme installé et ne sont pas signalés.
- **Les fichiers** visés par les liens et les images, et les chemins entre accents graves qui commencent par un dossier du projet et finissent par une extension. Les majuscules comptent, comme sur GitHub.

Ne sont pas vérifiés : les adresses web, les ancres (`#section`), les formes courtes de npm (`npm test`, `npm start`), les autres outils comme bun, les commandes visant un autre dossier par une option (`--prefix`, `--workspace`, `--filter`), et les dossiers générés ou ignorés par Git.

L'outil est surtout fait pour le README. Dans un tutoriel, il peut signaler à tort des commandes ou des fichiers qui concernent le projet du lecteur : utilisez alors `--ignore`.

## Développer

```bash
npm test
```

La lecture du Markdown est dans `src/markdown.js`, les vérifications dans `src/check.js`.

## Licence

[MIT](LICENSE)
