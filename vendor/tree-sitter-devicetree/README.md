# Vendored: tree-sitter-devicetree 0.15.0

- Source: https://github.com/joelspadin/tree-sitter-devicetree, release `v0.15.0`
- License: MIT, see `LICENSE`
- `tree-sitter-devicetree.wasm` SHA-256:
  `22bc4094fb07314e1fdcf8e2d2cc24814ff874b47f6fdd3f7702b56de5e65ad8`
  (identical in the GitHub release and the npm package)

The file is vendored because installing the npm package also pulls in native
Node bindings (node-gyp, a `tree-sitter` peer dependency) that this app never uses.

When updating, check that the grammar's ABI version lies within the range that
the pinned `web-tree-sitter` supports; `test/wasm.test.ts` does this.
