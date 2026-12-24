<p align="center"><img src="assets/banner.svg" alt="readme-verif dans une fenêtre Windows 98 rose : il signale une commande npm et un fichier qui n'existent plus, 2 problèmes trouvés" width="100%"></p>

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

## L'utiliser sur votre ordinateur

Il faut [Node.js](https://nodejs.org) 18 ou plus récent et Git. Dans un terminal, allez à la racine de votre projet (le dossier qui contient son README), puis lancez :

```bash
npx --allow-git=all github:FrenchGuyy/readme-verif#v0.2.4
```

La première fois, npx demande s'il peut télécharger l'outil : répondez `y`. L'option `--allow-git=all` permet à npm 12 et aux versions suivantes de lancer un outil depuis GitHub. Elle ne vaut que pour cette commande et ne change pas vos réglages npm.

Cette commande vérifie le README. Pour vérifier d'autres fichiers, indiquez-les, en remplaçant `docs/guide.md` par les vôtres. Indiquez seulement des fichiers présents : s'il en manque un, l'outil s'arrête avec une erreur `file not found`.

```bash
npx --allow-git=all github:FrenchGuyy/readme-verif#v0.2.4 README.md docs/guide.md
```

L'outil marche aussi avec les fichiers d'instructions pour agents IA, comme `CLAUDE.md` ou `AGENTS.md`. Quand ils ne sont plus à jour, ils induisent l'agent en erreur :

```bash
npx --allow-git=all github:FrenchGuyy/readme-verif#v0.2.4 README.md CLAUDE.md
```

Pour ne pas signaler un élément, ajoutez `--ignore` suivi de son nom, sans `npm run` ni `make`. Répétez l'option pour chaque élément :

```bash
npx --allow-git=all github:FrenchGuyy/readme-verif#v0.2.4 --ignore start --ignore docs/guide.md
```

Le code de sortie est 0 si tout va bien, 1 si des problèmes ont été trouvés, et 2 si l'outil n'a pas pu travailler, par exemple à cause d'un fichier absent.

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
      - uses: FrenchGuyy/readme-verif@v0.2.4
```

Les erreurs s'affichent sur les lignes du README à corriger.

Pour choisir les fichiers ou ignorer des éléments, remplacez la dernière ligne par ce bloc. Toutes les options sont facultatives, avec un élément par ligne :

```yaml
      - uses: FrenchGuyy/readme-verif@v0.2.4
        with:
          files: |
            README.md
            docs/guide.md
            CLAUDE.md
          ignore: |
            start
```

Ici aussi, indiquez seulement des fichiers présents dans votre dépôt, sinon la vérification échoue.

Si votre projet n'est pas à la racine du dépôt, ajoutez `working-directory` avec son dossier.

## Ce qui est vérifié

- **Les commandes JavaScript** `npm run`, `pnpm run` et `yarn run`, dans les blocs de terminal et le code entre accents graves, comparées au `package.json` le plus proche et à celui de la racine.
- **Leurs formes courtes** avec pnpm et yarn, seulement pour les noms habituels (`start`, `dev`, `build`, `test`…) ou qui contiennent « : ». Les autres noms peuvent désigner un programme installé et ne sont pas signalés.
- **Les cibles make**, aux mêmes endroits, comparées au `Makefile`. Quand une cible peut venir de règles générées ou d'un fichier absent du dépôt, rien n'est signalé.
- **Les fichiers** visés par les liens et les images, et les chemins entre accents graves qui commencent par un dossier du projet et finissent par une extension. Les majuscules comptent, comme sur GitHub.

Ne sont pas vérifiés : les adresses web, les ancres (`#section`), les formes courtes de npm (`npm test`, `npm start`), les autres outils comme bun, les commandes visant un autre dossier par une option (`--prefix`, `--workspace`, `--filter`), les dossiers générés, et les fichiers que Git ignore ou garde dans un sous-module.

L'outil laisse aussi de côté ce que le texte dit lui-même absent (« `old.js` was removed ») et les commandes qu'il dit de ne pas lancer. Il ne reconnaît ces phrases qu'en anglais.

L'outil est surtout fait pour le README et les fichiers d'instructions pour agents IA. Dans un tutoriel, il peut signaler à tort des commandes ou des fichiers qui concernent le projet du lecteur : utilisez alors `--ignore`.

## Développer

Il n'y a aucune dépendance à installer. Lancez les tests :

```bash
npm test
```

Essayez l'outil sur le faux projet du dossier [example](example) :

```bash
npm run demo
```

Son README contient deux erreurs volontaires : cette commande se termine donc par une erreur.

La lecture du Markdown est dans `src/markdown.js`, la vérification des fichiers dans `src/check.js`. Chaque outil a son propre fichier dans `src/tools` : pour en ajouter un, commencez par `src/tools/index.js`.

## Licence

[MIT](LICENSE)
