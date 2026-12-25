# Test fixtures

`zmk/` holds every `.keymap` file found under `app/boards` in the ZMK firmware
repository (https://github.com/zmkfirmware/zmk) at commit
`603bc3c75759ae59ead26d7e772f91157833a2e8`, unmodified. They are
Copyright (c) The ZMK Contributors and MIT licensed; see `zmk/LICENSE`.

`own/` holds fixtures written for this project.

Do not reformat these files: the tests compare them byte for byte.
