# ZMK keymap editor

A keymap editor for [ZMK](https://zmk.dev) that runs entirely in the browser: no
server, no accounts, no analytics. It can be run locally or hosted as static
files, for example on GitHub Pages.

**Current state: foundation only.** The parser and the code that saves minimal
edits exist. The page is a bare test page (paste a keymap, inspect it, change
one binding), not yet an editor.

## Commands

Requires Node 22.12 or later.

| Command             | Purpose                                                      |
| ------------------- | ------------------------------------------------------------ |
| `npm ci`            | Install dependencies                                         |
| `npm run dev`       | Development server                                           |
| `npm run build`     | Type-check and build static files into `dist/`               |
| `npm run preview`   | Serve `dist/` locally                                        |
| `npm test`          | All tests (the corpus takes most of the time)                |
| `npm run corpus`    | Print how many of ZMK's own keymaps are editable, and why not |
| `npm run lint`      | Lint                                                         |
| `npm run typecheck` | Type-check                                                   |

The build uses relative URLs, so `dist/` works under any path. Set `BASE_PATH`
to force an absolute one. It must be served over HTTP; opening `index.html`
from disk does not work.

To run the corpus tests on more files, list them separated by colons:
`EXTRA_KEYMAPS=/path/to/my.keymap npm test`.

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
- Replacing a binding does not realign the columns around it.

## Licenses

Third-party notices are in `public/THIRD_PARTY_LICENSES.txt`. The keymaps in
`test/fixtures/zmk` come from ZMK (MIT); see `test/fixtures/README.md`.
