# treasury-factory-v5-client

Generated TypeScript client for the **Eunomia Treasury Factory v5** contract
(`contracts/treasury_factory_v5`) — produced by `stellar contract bindings typescript` from
the factory wasm. **Do not edit `src/index.ts` by hand**; it is generator output.

`create(Setup)` deploys a v5 treasury and sets it up in one owner signature: approved payees
and their caps, a budget per agent, when the owner wants to be asked, a second approver, the
first deposit. `treasury_address(owner, salt)` says where that treasury will be before it
exists.

The v4.1 factory's client stays where it is: that factory keeps making v4 treasuries.

## Regenerating (after any change to the factory)

```bash
# from the repository root
stellar contract build --package treasury_factory_v5
stellar contract bindings typescript \
  --wasm target/wasm32v1-none/release/treasury_factory_v5.wasm \
  --output-dir <a scratch folder> --overwrite
cp <the scratch folder>/src/index.ts packages/treasury-factory-v5-client/src/index.ts
```

A program that vendors this file (the app does, like the treasury's) copies it byte for byte
and checks the copy in CI with `cmp`.
