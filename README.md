# Genko

> [!IMPORTANT]
> **Genko is not maintained.** No further development, fixes or support are planned, and the repository is kept for reference. You are welcome to fork it under the [MIT License](LICENSE).

[![CI](https://github.com/corrupt952/obsidian-genko/actions/workflows/ci.yaml/badge.svg)](https://github.com/corrupt952/obsidian-genko/actions/workflows/ci.yaml)

A vertical writing editor for Japanese manuscripts in Obsidian. Genko opens plain `.txt` files in the [Aozora Bunko](https://www.aozora.gr.jp/) notation, shows ruby, tate-chu-yoko, emphasis marks and headings as typeset text, and keeps the file as you wrote it.

## Why Genko?

A manuscript outlives the editor it was written in, so Genko treats the text file as the thing to protect:

- **The file stays plain text.** Ruby and headings are stored in the Aozora notation, not in a format of Genko's own. Line endings (LF, CRLF or CR) and notation Genko does not display are kept exactly as written.
- **You edit the typeset text directly.** Notation becomes typeset as soon as it is complete, and turns back into its source while the caret is inside it.
- **Long manuscripts stay responsive.** Only the paragraphs around the visible part are rendered, and typing and scrolling do not scan the whole manuscript.
- **Changes from elsewhere are taken in.** When another editor or sync changes the file, the vertical view follows. Genko's own saves are told apart from them.

## Installation

Genko needs Obsidian 1.13.0 or later on desktop.

Build it from source:

```sh
git clone https://github.com/corrupt952/obsidian-genko.git
cd obsidian-genko
mise install   # node and pnpm
pnpm install
pnpm run build
mkdir -p {YOUR_VAULT_PATH}/.obsidian/plugins/genko
cp main.js manifest.json styles.css {YOUR_VAULT_PATH}/.obsidian/plugins/genko/
```

Then enable **Genko** under **Settings → Community plugins**.

## Quick Start

1. Choose **New manuscript** in a folder's context menu. Genko creates `Untitled.txt` and opens it vertically.
2. Type `｜東京《とうきょう》`. It becomes ruby when you type the closing `》`.
3. Put the caret on a line and run **Toggle large heading** from the command palette.
4. Run **Open outline** to list the headings in the right sidebar.

A `.txt` file opens in the vertical view wherever you open it: the file explorer, the quick switcher, links. Notes (`.md`) open in the Markdown view as usual. The vertical tab remembers its file across restarts, and the caret position of each manuscript is restored when it is opened again.

## Commands

| Command | Description |
| --- | --- |
| `Open in vertical view` | Open the active manuscript in the vertical tab, creating the tab if there is none |
| `Find` | Open the search panel |
| `Find and replace` | Open the search panel with the replace row |
| `Add ruby` | Put ruby on the selection and leave the caret in the reading |
| `Set as tate-chu-yoko` | Make the selection tate-chu-yoko |
| `Add emphasis marks` | Put emphasis marks on the selection |
| `Toggle large heading` | Make the caret's line a large heading, or a plain line again |
| `Toggle mid heading` | Make the caret's line a mid heading, or a plain line again |
| `Toggle small heading` | Make the caret's line a small heading, or a plain line again |
| `Remove notation` | Remove the ruby, tate-chu-yoko and emphasis marks the selection touches (or the one at the caret), leaving their text |
| `Open outline` | Open the outline in the right sidebar |

The notation commands are also in the right-click menu of the vertical view. Ruby, tate-chu-yoko and emphasis marks need a selection inside one paragraph that does not already contain notation; otherwise a notice explains why nothing happened. After **Add ruby**, type the reading and press Enter or move away; leaving without a reading withdraws the ruby.

## Aozora notation

| Notation | Shown as |
| --- | --- |
| `｜東京《とうきょう》`, or `東京《とうきょう》` after a run of kanji | Ruby (furigana) |
| `２０２５［＃「２０２５」は縦中横］` | Tate-chu-yoko (set upright) |
| `春［＃「春」に傍点］` | Emphasis marks (sesame dots) |
| `序章［＃「序章」は大見出し］` | Large heading: 1.5×, 3 characters down, 4 lines |
| `第一節［＃「第一節」は中見出し］` | Mid heading: 1.3×, 5 characters down, 3 lines |
| `はじめに［＃「はじめに」は小見出し］` | Small heading: 1.1×, 7 characters down, 2 lines |

The heading sizes are the defaults; they can be changed in the settings. A heading is a whole line: the text before the annotation must be exactly the annotated text. Closing a ruby with an empty reading (`｜漢字《》`) leaves the caret between `《` and `》` for the reading.

Notation Genko does not read is shown as typed and kept in the file:

- **References across ruby.** A forward reference to text with ruby (`東京《とうきょう》［＃「東京」に傍点］`) is not read.
- **Other annotations.** Block annotations (`［＃ここから２字下げ］`, `［＃改ページ］`), gaiji, run-in headings and window headings are not read.

## Search and replace

Matches are found in the displayed text of the whole manuscript, also outside the visible part, and highlighted as you type.

- Enter moves to the next match, Shift+Enter to the previous one.
- In the replace field, Enter replaces the current match. **Replace all** replaces every match.
- Esc closes the panel. The caret stays at the last match you moved to, or where it was when the panel opened.

A replacement that covers only part of a ruby, tate-chu-yoko or emphasis mark removes that notation and keeps the uncovered characters as text. A heading line keeps its level.

## Settings

| Group | Setting | Default |
| --- | --- | --- |
| Typesetting | Font family (CSS `font-family`) | Hiragino Mincho ProN, Yu Mincho, Noto Serif JP, Noto Serif CJK JP, serif |
| Typesetting | Font size (px) | 20 |
| Typesetting | Paper: plain, or manuscript paper with 20 lines of 20 characters to a sheet | Plain |
| Typesetting | Line breaking (CSS `line-break`: strict, normal, loose, anywhere) | Strict |
| Headings | Font of large, mid and small headings (CSS `font-family`; empty uses the font of the text) | Empty |
| Headings | Size of large, mid and small headings, as a multiple of the font size (1 to 3) | 1.5, 1.3, 1.1 |
| Typing helpers | Type full-width spaces: a typed half-width space becomes a full-width space | On |
| Typing helpers | Indent new paragraphs: the first character of a paragraph is indented by one full-width space | On |
| Typing helpers | Carry the indent over: a paragraph started with Enter begins with the previous one's leading spaces | On |
| Typing helpers | Unindent opening brackets: an opening bracket typed after only leading spaces removes one space | On |
| Editing notation in place | Ruby, Tate-chu-yoko, Emphasis marks: shown as source while the caret is inside | On |
| Storage | Remembered caret positions: how many manuscripts keep theirs, oldest dropped first (0 keeps none) | 500 |

The typing helpers write real full-width spaces (U+3000) into the file. Heading lines are never indented automatically.

## How saving works

Genko writes the manuscript to the vault itself, in the file's own line endings. An edit is saved when you press Enter, paste, undo or leave the view, and 500 ms after you stop typing; a save that changes nothing is skipped. When you switch files, close the tab or quit Obsidian, Genko writes what is pending and the caret position first.

Obsidian does not index `.txt` files for search, backlinks or tags.

## Development

```sh
pnpm run dev    # watch and rebuild main.js
pnpm test       # vitest
pnpm run bench  # vitest bench
pnpm run lint   # oxlint
pnpm run fmt    # oxfmt
pnpm run build  # type check and production build of main.js
```

[mise](https://mise.jdx.dev) provides node and pnpm. [`.github/workflows/ci.yaml`](.github/workflows/ci.yaml) runs the checks on every push and pull request to `main`. `main.js` is build output and is not committed.

Releases are cut by pushing a tag that equals `version` in `manifest.json`, with no `v` prefix; [`.github/workflows/release.yaml`](.github/workflows/release.yaml) tests, builds and publishes the files. When `minAppVersion` changes, add the version to `versions.json`.

## Acknowledgments

Genko was inspired by [obsidian-tate](https://github.com/nekoe/obsidian-tate), a vertical writing plugin for Obsidian. Thanks to its author for showing what vertical writing in Obsidian can be.

## License

MIT License - see [LICENSE](LICENSE) for details.
