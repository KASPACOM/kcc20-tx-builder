# DEV protocol recipient candidate

Source contracts: https://github.com/KASPACOM/kaspa-covenants/pull/904.

New token deployments reject a protocol fee recipient other than
`ce2100e68197c8e695bd781d07e2bd5de7ed77f5a97668884190531bdc632c01`.
Protocol escrow claims pay that key's P2PK destination, independently of the
authorized account signer. Creator claims retain their destination. Fee amounts,
FeeTicket rules and account authorization are unchanged.

The artifact sync command now includes fee role programs, policy manifest and
canonical JSON pins, alongside the existing native token and snapshot artifacts.

## Release status

This is not a published package or a deployment-ready update.

- General builder tests, artifact pin verification and signed claim/sweep
  construction are covered by the normal package suite.
- Contract consensus execution and mass proof are tracked in contract PR #904.
- Existing KCOM activation fails with the replacement native token artifact:
  `Canonical token template does not match activation covenant`.
- Existing token, wrapper, ticket and receipt inputs still require their
  original immutable scripts. Retaining those artifacts before rollout requires
  agreement on the compatibility scope.
- Funded DEV proof, final review, publication and consumer rollout remain open.

Reproduce the observed regression without broadcasting:

```bash
npm run build
SNAPSHOT_TEST_WASM=examples/vendor/kaspa node test/kcom-claim-activation.mjs
```

Do not bypass its template check or replace the KCOM contract pin to make the
test pass. It protects the actual on-chain campaign's token binding.
