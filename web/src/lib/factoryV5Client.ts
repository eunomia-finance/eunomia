import { Buffer } from "buffer";
import { Address } from "@stellar/stellar-sdk";
import {
  AssembledTransaction,
  Client as ContractClient,
  ClientOptions as ContractClientOptions,
  MethodOptions,
  Result,
  Spec as ContractSpec,
} from "@stellar/stellar-sdk/contract";
import type {
  u32,
  i32,
  u64,
  i64,
  u128,
  i128,
  u256,
  i256,
  Option,
  Timepoint,
  Duration,
} from "@stellar/stellar-sdk/contract";
export * from "@stellar/stellar-sdk";
export * as contract from "@stellar/stellar-sdk/contract";
export * as rpc from "@stellar/stellar-sdk/rpc";

if (typeof window !== "undefined") {
  //@ts-ignore Buffer exists
  window.Buffer = window.Buffer || Buffer;
}





/**
 * Everything a treasury needs to be useful on the first ledger it exists in.
 */
export interface Setup {
  /**
 * A second approver: empty = none, one entry = that address.
 * (A `Vec` rather than an `Option`, like every optional part of this struct.)
 */
approver: Array<string>;
  ask_above: i128;
  /**
 * Hold a payment above `ask_above` for the owner's approval…
 */
ask_enabled: boolean;
  /**
 * …and/or a payment to an address the owner has not approved.
 */
ask_new_payee: boolean;
  /**
 * A budget for each agent key that starts with the treasury (may be empty; the treasury
 * bounds how many it keeps).
 */
budgets: Array<AgentBudget>;
  daily_limit: i128;
  /**
 * Amount of `token` deposited from the owner into the treasury (0 = unfunded). Refused
 * as a whole if it exceeds the token's deposit cap.
 */
fund: i128;
  /**
 * Most the agents may move per UTC calendar month (0 = no monthly limit).
 */
monthly_limit: i128;
  /**
 * Owner of the funds: becomes the treasury's admin, the one key that spends without a
 * budget.
 */
owner: string;
  /**
 * Monthly caps on individual payees (may be empty). A cap does not approve its payee.
 */
payee_caps: Array<PayeeCap>;
  /**
 * Payees approved from the start (may be empty).
 */
payees: Array<string>;
  per_task_limit: i128;
  /**
 * Record the treasury under the owner in the registry (cross-device recovery).
 */
register: boolean;
  /**
 * Caller-chosen; the treasury address is derived from the factory, the owner and this.
 */
salt: Buffer;
  /**
 * SEP-41 / SAC token the treasury holds and spends.
 */
token: string;
}


/**
 * A monthly ceiling on what one payee may receive.
 */
export interface PayeeCap {
  cap: i128;
  payee: string;
}


/**
 * A token the factory accepts and the deposit cap its treasuries are born with
 * (0 = uncapped), in the token's own units.
 */
export interface TokenCap {
  cap: i128;
  token: string;
}


/**
 * A time-bound, spend-capped credential for one agent key, optionally narrowed to payees.
 */
export interface AgentBudget {
  agent: string;
  limit: i128;
  /**
 * Empty = any payee the treasury accepts.
 */
payees: Array<string>;
  valid_until: u64;
}

export interface Client {
  /**
   * Construct and simulate a create transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Deploy a treasury and set it up — one owner signature for the whole thing.
   * 
   * Any refusal (an incoherent policy in the constructor, an invalid budget, an unfunded
   * owner, a fund above the cap) aborts the entire transaction: no half-configured
   * treasury can exist.
   */
  create: ({s}: {s: Setup}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a tokens transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The tokens a treasury from this factory may hold.
   */
  tokens: (options?: MethodOptions) => Promise<AssembledTransaction<Array<string>>>

  /**
   * Construct and simulate a registry transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  registry: (options?: MethodOptions) => Promise<AssembledTransaction<string>>

  /**
   * Construct and simulate a deposit_cap transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * The deposit cap a treasury of `token` is born with (0 = uncapped), or `None` for a
   * token this factory does not accept.
   */
  deposit_cap: ({token}: {token: string}, options?: MethodOptions) => Promise<AssembledTransaction<Option<i128>>>

  /**
   * Construct and simulate a treasury_wasm transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   */
  treasury_wasm: (options?: MethodOptions) => Promise<AssembledTransaction<Buffer>>

  /**
   * Construct and simulate a treasury_address transaction. Returns an `AssembledTransaction` object which will have a `result` field containing the result of the simulation. If this transaction changes contract state, you will need to call `signAndSend()` on the returned object.
   * Where `owner`'s treasury for `salt` is, or will be: the address `create` deploys to.
   * It depends on the owner, so nobody else's `create` can land on it.
   */
  treasury_address: ({owner, salt}: {owner: string, salt: Buffer}, options?: MethodOptions) => Promise<AssembledTransaction<string>>

}
export class Client extends ContractClient {
  static async deploy<T = Client>(
        /** Constructor/Initialization Args for the contract's `__constructor` method */
        {treasury_wasm, registry, caps}: {treasury_wasm: Buffer, registry: string, caps: Array<TokenCap>},
    /** Options for initializing a Client as well as for calling a method, with extras specific to deploying. */
    options: MethodOptions &
      Omit<ContractClientOptions, "contractId"> & {
        /** The hash of the Wasm blob, which must already be installed on-chain. */
        wasmHash: Buffer | string;
        /** Salt used to generate the contract's ID. Passed through to {@link Operation.createCustomContract}. Default: random. */
        salt?: Buffer | Uint8Array;
        /** The format used to decode `wasmHash`, if it's provided as a string. */
        format?: "hex" | "base64";
      }
  ): Promise<AssembledTransaction<T>> {
    return ContractClient.deploy({treasury_wasm, registry, caps}, options)
  }
  constructor(public readonly options: ContractClientOptions) {
    super(
      new ContractSpec([ "AAAAAQAAAEpFdmVyeXRoaW5nIGEgdHJlYXN1cnkgbmVlZHMgdG8gYmUgdXNlZnVsIG9uIHRoZSBmaXJzdCBsZWRnZXIgaXQgZXhpc3RzIGluLgAAAAAAAAAAAAVTZXR1cAAAAAAAAA8AAACGQSBzZWNvbmQgYXBwcm92ZXI6IGVtcHR5ID0gbm9uZSwgb25lIGVudHJ5ID0gdGhhdCBhZGRyZXNzLgooQSBgVmVjYCByYXRoZXIgdGhhbiBhbiBgT3B0aW9uYCwgbGlrZSBldmVyeSBvcHRpb25hbCBwYXJ0IG9mIHRoaXMgc3RydWN0LikAAAAAAAhhcHByb3ZlcgAAA+oAAAATAAAAAAAAAAlhc2tfYWJvdmUAAAAAAAALAAAAPEhvbGQgYSBwYXltZW50IGFib3ZlIGBhc2tfYWJvdmVgIGZvciB0aGUgb3duZXIncyBhcHByb3ZhbOKApgAAAAthc2tfZW5hYmxlZAAAAAABAAAAPeKApmFuZC9vciBhIHBheW1lbnQgdG8gYW4gYWRkcmVzcyB0aGUgb3duZXIgaGFzIG5vdCBhcHByb3ZlZC4AAAAAAAANYXNrX25ld19wYXllZQAAAAAAAAEAAABwQSBidWRnZXQgZm9yIGVhY2ggYWdlbnQga2V5IHRoYXQgc3RhcnRzIHdpdGggdGhlIHRyZWFzdXJ5IChtYXkgYmUgZW1wdHk7IHRoZSB0cmVhc3VyeQpib3VuZHMgaG93IG1hbnkgaXQga2VlcHMpLgAAAAdidWRnZXRzAAAAA+oAAAfQAAAAC0FnZW50QnVkZ2V0AAAAAAAAAAALZGFpbHlfbGltaXQAAAAACwAAAIZBbW91bnQgb2YgYHRva2VuYCBkZXBvc2l0ZWQgZnJvbSB0aGUgb3duZXIgaW50byB0aGUgdHJlYXN1cnkgKDAgPSB1bmZ1bmRlZCkuIFJlZnVzZWQKYXMgYSB3aG9sZSBpZiBpdCBleGNlZWRzIHRoZSB0b2tlbidzIGRlcG9zaXQgY2FwLgAAAAAABGZ1bmQAAAALAAAAR01vc3QgdGhlIGFnZW50cyBtYXkgbW92ZSBwZXIgVVRDIGNhbGVuZGFyIG1vbnRoICgwID0gbm8gbW9udGhseSBsaW1pdCkuAAAAAA1tb250aGx5X2xpbWl0AAAAAAAACwAAAFtPd25lciBvZiB0aGUgZnVuZHM6IGJlY29tZXMgdGhlIHRyZWFzdXJ5J3MgYWRtaW4sIHRoZSBvbmUga2V5IHRoYXQgc3BlbmRzIHdpdGhvdXQgYQpidWRnZXQuAAAAAAVvd25lcgAAAAAAABMAAABTTW9udGhseSBjYXBzIG9uIGluZGl2aWR1YWwgcGF5ZWVzIChtYXkgYmUgZW1wdHkpLiBBIGNhcCBkb2VzIG5vdCBhcHByb3ZlIGl0cyBwYXllZS4AAAAACnBheWVlX2NhcHMAAAAAA+oAAAfQAAAACFBheWVlQ2FwAAAALlBheWVlcyBhcHByb3ZlZCBmcm9tIHRoZSBzdGFydCAobWF5IGJlIGVtcHR5KS4AAAAAAAZwYXllZXMAAAAAA+oAAAATAAAAAAAAAA5wZXJfdGFza19saW1pdAAAAAAACwAAAExSZWNvcmQgdGhlIHRyZWFzdXJ5IHVuZGVyIHRoZSBvd25lciBpbiB0aGUgcmVnaXN0cnkgKGNyb3NzLWRldmljZSByZWNvdmVyeSkuAAAACHJlZ2lzdGVyAAAAAQAAAFRDYWxsZXItY2hvc2VuOyB0aGUgdHJlYXN1cnkgYWRkcmVzcyBpcyBkZXJpdmVkIGZyb20gdGhlIGZhY3RvcnksIHRoZSBvd25lciBhbmQgdGhpcy4AAAAEc2FsdAAAA+4AAAAgAAAAMVNFUC00MSAvIFNBQyB0b2tlbiB0aGUgdHJlYXN1cnkgaG9sZHMgYW5kIHNwZW5kcy4AAAAAAAAFdG9rZW4AAAAAAAAT",
        "AAAAAQAAADBBIG1vbnRobHkgY2VpbGluZyBvbiB3aGF0IG9uZSBwYXllZSBtYXkgcmVjZWl2ZS4AAAAAAAAACFBheWVlQ2FwAAAAAgAAAAAAAAADY2FwAAAAAAsAAAAAAAAABXBheWVlAAAAAAAAEw==",
        "AAAAAQAAAHZBIHRva2VuIHRoZSBmYWN0b3J5IGFjY2VwdHMgYW5kIHRoZSBkZXBvc2l0IGNhcCBpdHMgdHJlYXN1cmllcyBhcmUgYm9ybiB3aXRoCigwID0gdW5jYXBwZWQpLCBpbiB0aGUgdG9rZW4ncyBvd24gdW5pdHMuAAAAAAAAAAAACFRva2VuQ2FwAAAAAgAAAAAAAAADY2FwAAAAAAsAAAAAAAAABXRva2VuAAAAAAAAEw==",
        "AAAAAQAAAFdBIHRpbWUtYm91bmQsIHNwZW5kLWNhcHBlZCBjcmVkZW50aWFsIGZvciBvbmUgYWdlbnQga2V5LCBvcHRpb25hbGx5IG5hcnJvd2VkIHRvIHBheWVlcy4AAAAAAAAAAAtBZ2VudEJ1ZGdldAAAAAAEAAAAAAAAAAVhZ2VudAAAAAAAABMAAAAAAAAABWxpbWl0AAAAAAAACwAAACdFbXB0eSA9IGFueSBwYXllZSB0aGUgdHJlYXN1cnkgYWNjZXB0cy4AAAAABnBheWVlcwAAAAAD6gAAABMAAAAAAAAAC3ZhbGlkX3VudGlsAAAAAAY=",
        "AAAAAAAAAQVEZXBsb3kgYSB0cmVhc3VyeSBhbmQgc2V0IGl0IHVwIOKAlCBvbmUgb3duZXIgc2lnbmF0dXJlIGZvciB0aGUgd2hvbGUgdGhpbmcuCgpBbnkgcmVmdXNhbCAoYW4gaW5jb2hlcmVudCBwb2xpY3kgaW4gdGhlIGNvbnN0cnVjdG9yLCBhbiBpbnZhbGlkIGJ1ZGdldCwgYW4gdW5mdW5kZWQKb3duZXIsIGEgZnVuZCBhYm92ZSB0aGUgY2FwKSBhYm9ydHMgdGhlIGVudGlyZSB0cmFuc2FjdGlvbjogbm8gaGFsZi1jb25maWd1cmVkCnRyZWFzdXJ5IGNhbiBleGlzdC4AAAAAAAAGY3JlYXRlAAAAAAABAAAAAAAAAAFzAAAAAAAH0AAAAAVTZXR1cAAAAAAAAAEAAAAT",
        "AAAAAAAAADFUaGUgdG9rZW5zIGEgdHJlYXN1cnkgZnJvbSB0aGlzIGZhY3RvcnkgbWF5IGhvbGQuAAAAAAAABnRva2VucwAAAAAAAAAAAAEAAAPqAAAAEw==",
        "AAAAAAAAAAAAAAAIcmVnaXN0cnkAAAAAAAAAAQAAABM=",
        "AAAAAAAAAHZUaGUgZGVwb3NpdCBjYXAgYSB0cmVhc3VyeSBvZiBgdG9rZW5gIGlzIGJvcm4gd2l0aCAoMCA9IHVuY2FwcGVkKSwgb3IgYE5vbmVgIGZvciBhCnRva2VuIHRoaXMgZmFjdG9yeSBkb2VzIG5vdCBhY2NlcHQuAAAAAAALZGVwb3NpdF9jYXAAAAAAAQAAAAAAAAAFdG9rZW4AAAAAAAATAAAAAQAAA+gAAAAL",
        "AAAAAAAAARdQaW5zIHRoZSB0cmVhc3VyeSBjb2RlLCB0aGUgcmVnaXN0cnkgYW5kIHRoZSBhY2NlcHRlZCB0b2tlbnMgd2l0aCB0aGVpciBkZXBvc2l0IGNhcHMuCkltbXV0YWJsZSBhZnRlciBkZXBsb3kgKG5vIHNldHRlcnMpOiBhIGZhY3RvcnkgdGhhdCBjb3VsZCBiZSByZS1wb2ludGVkIHdvdWxkIGJlIGEgd2F5CnRvIGhhbmQgdXNlcnMgZGlmZmVyZW50IGNvZGUsIGFuZCBvbmUgd2hvc2UgY2FwcyBjb3VsZCBiZSByYWlzZWQgd291bGQgbWFrZSB0aGUgYmV0YQpib3VuZCBhIHByb21pc2Ugb25seS4AAAAADV9fY29uc3RydWN0b3IAAAAAAAADAAAAAAAAAA10cmVhc3VyeV93YXNtAAAAAAAD7gAAACAAAAAAAAAACHJlZ2lzdHJ5AAAAEwAAAAAAAAAEY2FwcwAAA+oAAAfQAAAACFRva2VuQ2FwAAAAAA==",
        "AAAAAAAAAAAAAAANdHJlYXN1cnlfd2FzbQAAAAAAAAAAAAABAAAD7gAAACA=",
        "AAAAAAAAAJdXaGVyZSBgb3duZXJgJ3MgdHJlYXN1cnkgZm9yIGBzYWx0YCBpcywgb3Igd2lsbCBiZTogdGhlIGFkZHJlc3MgYGNyZWF0ZWAgZGVwbG95cyB0by4KSXQgZGVwZW5kcyBvbiB0aGUgb3duZXIsIHNvIG5vYm9keSBlbHNlJ3MgYGNyZWF0ZWAgY2FuIGxhbmQgb24gaXQuAAAAABB0cmVhc3VyeV9hZGRyZXNzAAAAAgAAAAAAAAAFb3duZXIAAAAAAAATAAAAAAAAAARzYWx0AAAD7gAAACAAAAABAAAAEw==" ]),
      options
    )
  }
  public readonly fromJSON = {
    create: this.txFromJSON<string>,
        tokens: this.txFromJSON<Array<string>>,
        registry: this.txFromJSON<string>,
        deposit_cap: this.txFromJSON<Option<i128>>,
        treasury_wasm: this.txFromJSON<Buffer>,
        treasury_address: this.txFromJSON<string>
  }
}