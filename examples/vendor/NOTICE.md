# Bundled WASM runtime

`kaspa/` contains the unmodified `kaspa-wasm` 2.1.0 JavaScript, declarations,
and WASM bundle from `KASPACOM/kcc20-frontend` commit
`b2bf058d6b8418a1acc8d69aa54a6abbeeff4969`, path
`public/kaspa-wasm`. Copyright Kaspa developers; ISC license
retained in `kaspa/LICENSE`.

Upstream project: https://github.com/kaspanet/rusty-kaspa.
The exact upstream source/build commit is not recorded in the supplied bundle.
See `docs/COMPATIBILITY.json` for file hashes; these pin the tested distribution,
not a claim that an upstream release builds the identical binary.

The TX Builder and example application code use the package's Apache-2.0 license.
Vendored runtime code retains its own license.
