# ZMK keymap editor

A keymap editor for [ZMK](https://zmk.dev) that runs entirely in the browser: no
server, no accounts, no analytics. It can be run locally or hosted as static
files, for example on GitHub Pages.

You can open a keymap (file, pasted text or a demo), edit keys, encoders, combos,
conditional layers, macros and behaviors, manage layers, and save or export the
result. It can also commit to your ZMK config repository on GitHub and fetch the
firmware built there.

## Using it

- **Sources.** Chrome and Edge can save straight back to the opened file. Other
  browsers download the result. A file that another program changed in the
  meantime is not overwritten.
- **Layouts.** If the file is named after a keyboard in ZMK (`corne.keymap`), its
  physical layout is used. Otherwise keys are arranged like the keymap's text;
  choose another layout or load one from an `info.json`, or from a devicetree file
  with a `zmk,physical-layout` or `zmk,matrix-transform`.
- **Layers.** Moving or deleting a layer renumbers every reference to it in the
  file (keys, combos, conditional layers, macros and `#define`s). If that cannot
  be done reliably, the operation is refused with a reason.
- **Combos and conditional layers** that are defined twice, inside `#if` blocks or
  by macros such as `ZMK_COMBO` are read-only or not listed.
- **Macros.** Steps are actions, typed text or controls such as "press and keep
  holding". A value in a step can come from the key that uses the macro (parameter 1
  or 2). Text assumes a US keyboard layout on the computer.
- **Behaviors.** Create hold-taps, mod-morphs, tap dances, sticky keys and others, or
  change the settings of ZMK's own, such as `&mt`. Renaming one updates every use;
  one that is in use cannot be deleted.
- Macros and behaviors defined with `ZMK_MACRO` and similar helpers, inside `#if`
  blocks, or of a type from a ZMK module are read-only or not listed.
- **Encoders.** Only the last one can be added or removed, because their order is
  that of the keyboard's encoders.
- **Quick assign** sets key after key from your keyboard or a palette. **Replace keys**
  swaps all `&trans` and `&none` of a layer, or fills in unfinished `&kp`.
- **Settings** (colors, modifier names, symbols) only change how the editor looks.
- **Offline.** After the first visit, the built app also opens without a connection.
- **Generate files** shows exactly what saving would write, without writing it.

### GitHub

Create a [fine-grained token](https://github.com/settings/personal-access-tokens/new)
for your config repository only, with **Contents: read and write** and **Actions:
read-only** (**read and write** to use Rebuild).

- **Queue change** stores a change with a message. **Commit** puts everything queued
  into one commit, after showing the message, which can be edited, and the files.
- A keymap that changed on GitHub since it was opened is not overwritten. Changes to
  other files in the repository do not get in the way.
- **Download firmware** saves `YYYY-MM-DD-firmware-<commit>.zip`, with the day the
  build finished and the commit it was made from.
- The token is sent only to GitHub. It is forgotten when the tab closes, unless you
  let the browser remember it. The queue is kept in the browser's local storage. On
  GitHub Pages, all sites under the same `<user>.github.io` share that storage, so
  only let a browser remember the token if you trust all of them.

For GitHub Enterprise Server, set `VITE_GITHUB_API` to its API address when building.

## Commands

Requires Node 22.12 or later.

| Command             | Purpose                                                      |
| ------------------- | ------------------------------------------------------------ |
| `npm ci`            | Install dependencies                                         |
| `npm run dev`       | Development server                                           |
| `npm run build`     | Type-check and build static files into `dist/`               |
| `npm run preview`   | Serve `dist/` locally                                        |
| `npm test`          | All tests (the corpus takes most of the time)                |
| `npm run test:browser` | Test the build in a browser (run `npm run build` first; uses the installed Chrome) |
| `npm run corpus`    | Print how many of ZMK's own keymaps are editable, and why not |
| `npm run lint`      | Lint                                                         |
| `npm run typecheck` | Type-check                                                   |
| `npm run generate -- <zmk>` | Rebuild `src/data/zmk-data.json` from a ZMK checkout |
| `npm run issues:export` | Write the [bd](https://github.com/gastownhall/beads) issues to `.beads/issues.jsonl`, without private email addresses. Commit the file afterwards; `bd import` restores it |

The build uses relative URLs, so `dist/` works under any path. Set `BASE_PATH`
to force an absolute one. It must be served over HTTP; opening `index.html`
from disk does not work.

To run the corpus tests on more files, list them separated by colons:
`EXTRA_KEYMAPS=/path/to/my.keymap npm test`.

## GitHub Pages

`.github/workflows/pages.yml` tests (also in a browser), builds and deploys on every push to `main`.
In the repository settings, set Pages > Source to "GitHub Actions" once.

## Compared with the original editor

This editor was written to match <https://nickcoutsos.github.io/keymap-editor/>, last
compared in December 2026. What it does differently, or not at all:

- **GitHub** needs a token that you create, instead of a GitHub App, as there is no server.
- **Send string** is not offered. The original has it as an experimental option for a
  [change to ZMK](https://github.com/zmkfirmware/zmk/pull/1893) that was closed without
  being merged. Existing ones are kept. "Add text" in a macro does much the same.
- **Key names from included files**, such as those of `zmk-locale-generator`, cannot be
  picked from the list, only written with "Edit as text".
- **Turning keys into an empty `&kp`** is not offered, because the firmware would not
  build. Quick assign works on `&trans` and `&none` directly.
- **Formatting** is kept as it is. The original rewrites the layout of the whole file.

It adds undo, a review before saving, the commit queue, firmware downloads, direct file
saving, offline use, and the generated files view.

## Code outside the core

- **`src/data`**: keycodes, behaviors and layouts generated from ZMK, and the
  commands of behaviors such as `&bt`.
- **`src/editor`**: key labels, file access, diff and zip. `generate.ts` is the one
  place that decides which files are written.
- **`src/ui`**: React components.
- **`src/service-worker.js`** keeps the built files for offline use. `vite.config.ts` fills
  in their names. It never touches requests to GitHub.
- **`test/browser`**: Playwright tests of the build, also run before each deployment.
- **`help.html`**: the guide linked from the main page and the editor. Update it with the
  UI; a test checks that the buttons it names (in `<b>`) exist.

## Core module (`src/core`)

The core has no UI or browser dependencies. Import from `src/core/index.ts`.

```ts
const parser = await createKeymapParser({ runtime, grammar }); // wasm locations
const document = parser.parse(source); // never throws on bad input
document.layers[0].bindings.items[3].text; // "&kp LC(LS(A))"

const result = replaceBinding(parser, document, { layer: 0, binding: 3 }, '&kp B');
if (result.ok) save(result.document.source);
else show(result.error.message); // `document` is unchanged
```

- **`preprocess.ts`** records what the C preprocessor would consume (comments,
  directives, inactive `#if` branches, statement-level macro calls) and blanks it
  in a copy of the same length. `defines.ts` and `condition.ts` work out what
  macros and conditions mean, as far as this file alone can tell.
- **`model.ts`, `bindings.ts`** parse that copy with tree-sitter-devicetree and
  build the layers. As no character moved, all ranges are valid in the original.
- **`edit.ts`** applies edits to the original text, parses the result again and
  rejects it unless everything outside the edited ranges reads as before.

- **`behaviors.ts`** works out what each parameter of a behavior means, including
  custom ones. **`layer-references.ts`** finds every use of a layer number, which
  **`layers.ts`** needs to move and delete layers. **`layout.ts`** reads layouts.
- **`entries.ts`** reads and edits combos, conditional layers and the number of
  encoder bindings.
- **`custom.ts`** does the same for behaviors, macros and `&mt { ... }` blocks, using
  the types described in `behavior-types.ts`. **`macros.ts`** works on macro steps: ZMK
  applies `&macro_param_1to1` and the like to the next action, even past other
  controls, so moving a step takes its parameters along.

`src/github` holds everything about GitHub: requests and commits (`api.ts`), builds
and firmware (`builds.ts`), opening files (`open.ts`), and the queue. Tests use the
in-memory `test/fake-github.ts`. `vite.config.ts` adds a content security policy that
only lets the built page contact GitHub and its storage for build results.

Some rules to know:

- All offsets are UTF-16 indices, usable with `String.prototype.slice`.
- Read files with `decodeKeymap`, not `file.text()`, which drops a byte order
  mark. A `<textarea>` converts CRLF to LF.
- Bindings start at `&` or at a simple alias (`#define ___ &trans`). Parameter
  counts are only used to detect that something does not add up.
- If macros, conditionals or errors make bindings or a layer's number uncertain,
  the layer is read-only and says why in `readOnlyReasons`.
- `#include`d files are not read. An unknown word after a behavior is taken to be
  its parameter unless that gives a known behavior too many of them.
- `replaceBinding` with `keepColumns` pads the binding so the next one stays in its
  column. If the new binding does not fit, the rest of the line shifts.

## Licenses

`src/data/zmk-data.json` is derived from ZMK (MIT). Third-party notices are in `public/THIRD_PARTY_LICENSES.txt`. The keymaps in
`test/fixtures/zmk` come from ZMK (MIT); see `test/fixtures/README.md`.
