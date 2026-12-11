# treasury-v5-client

Generated TypeScript client for the **Eunomia Treasury v5** contract
(`contracts/treasury_v5`) — produced by `stellar contract bindings typescript` from the
treasury wasm. **Do not edit `src/index.ts` by hand**; it is generator output.

The v4 client (`packages/treasury-client`) stays: v4 treasuries are live and keep their
interface. A program that talks to both asks a treasury for its `version()` first.

## Regenerating (after any contract change)

```bash
# from the repository root
stellar contract build --package treasury_v5
# from packages/treasury-v5-client — renders the bindings and syncs eunomia-mcp's copy
npm run generate
```

- `sync:mcp` copies `src/index.ts` → `packages/mcp/src/bindings/treasuryV5.ts` (the package is
  published on its own and vendors its bindings).
- `check:sync` (`cmp`) is what CI runs — the two copies must stay byte-identical.
