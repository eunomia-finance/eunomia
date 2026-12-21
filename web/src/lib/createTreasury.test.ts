import { describe, expect, it } from "vitest";
import {
  factorySetupArgs,
  factorySetupArgsV5,
  firstDepositWithinCap,
  freshSalt,
  predictTreasuryId,
  predictTreasuryIdV5,
  setupV5Problem,
} from "./createTreasury";
import { XLM_SAC } from "./userTreasury";

describe("predictTreasuryId", () => {
  it("names the address the factory really deployed to", () => {
    // Real pairs observed on chain, before the app moved to mainnet: the factory was called
    // with this salt and answered with this treasury. The derivation is the same on every
    // network once its passphrase is given. If the prediction ever drifts, an agent connected
    // during setup gets a key for a treasury that does not exist.
    const observedOn = "Test SDF Network ; September 2015";
    const salt = Buffer.from("6bf1c83c814accb8517f129469bdc6ebaf4878d978cf8d484b6f3a832398014f", "hex");
    expect(predictTreasuryId(salt, "CAWLFTQ4V3ZPUWRVL5RGXBBA7FMJ26EXW37GGKCGKOXO4TKABEHF2OMS", observedOn)).toBe(
      "CBALSDCSLU5VAWG4ZD5EXDUAYXDFTC3ADNXRBJOAQFVC77PW3H6J5XZZ",
    );
    // …and a v4 factory (2026-10-19, tx 538d80f2…95ad).
    const v4 = Buffer.from("a4e1b0c7d2f3e4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f809", "hex");
    expect(predictTreasuryId(v4, "CAP7SNLZZT6VGC7ULSBTGPIGTC5EBAFSDMA37YFYTIROJUTIYXTMANFK", observedOn)).toBe(
      "CAJHWB3E64NEFLADW6AUR46UA4RYQSRS33KL2YQHJGBZ2C6BZIJ24B25",
    );
  });

  it("depends on the salt, the factory and the network — and on nothing else", () => {
    const salt = freshSalt();
    const here = predictTreasuryId(salt);
    expect(predictTreasuryId(salt)).toBe(here);
    expect(predictTreasuryId(freshSalt())).not.toBe(here);
    expect(predictTreasuryId(salt, "CBEPVXK6BN2FZ3IYHV5KQUGROFHNBWBYHKHRZ5U3O7UWGIOPFOFE4ZE7")).not.toBe(here);
    expect(predictTreasuryId(salt, undefined, "Test SDF Network ; September 2015")).not.toBe(here);
  });
});

const OWNER = "CAZTJX3ZOVELKZQKUN75G6TIKEOY7YCOQMXTPJZBMAIKWNG2XO47QTKD";
const PAYEE = "GDOMW4C36BUBBFJW3V4L22LUICOUKFVTPGOYU6UMZZ6D3ENEOCH4QCRT";
const AGENT = "GB4GJNEZ6KLZNU3TE2CHQFNPOEQL5SHPQ246OMRZRLKVVQNLZCDX2QXZ";
const salt = Buffer.alloc(32, 7);

describe("factorySetupArgs", () => {
  it("maps XLM amounts to stroops and the Leash to a one-entry list with an absolute expiry", () => {
    const s = factorySetupArgs(
      OWNER,
      { dailyXlm: 100, perTaskXlm: 10, payees: [PAYEE], leash: { agent: AGENT, capXlm: 30, hours: 24 }, fundXlm: 20, register: true },
      1_800_000_000,
      salt,
    );
    expect(s.owner).toBe(OWNER);
    expect(s.token).toBe(XLM_SAC);
    expect(s.daily_limit).toBe(1_000_000_000n);
    expect(s.per_task_limit).toBe(100_000_000n);
    expect(s.payees).toEqual([PAYEE]);
    expect(s.leash).toEqual([{ agent: AGENT, valid_until: 1_800_086_400n, limit: 300_000_000n }]);
    expect(s.fund).toBe(200_000_000n);
    expect(s.register).toBe(true);
    expect(s.salt).toBe(salt);
  });

  it("leaves the optional parts empty when not asked for", () => {
    const s = factorySetupArgs(OWNER, { dailyXlm: 50, perTaskXlm: 10, payees: [], fundXlm: 0, register: false }, 1, salt);
    expect(s.leash).toEqual([]);
    expect(s.payees).toEqual([]);
    expect(s.fund).toBe(0n);
    expect(s.register).toBe(false);
    expect(s.monthly_limit).toBe(0n);
    expect(s.payee_caps).toEqual([]);
  });

  it("carries the v4 monthly budget and payee caps in stroops", () => {
    const s = factorySetupArgs(
      OWNER,
      {
        dailyXlm: 50,
        perTaskXlm: 10,
        monthlyXlm: 400,
        payees: [PAYEE, AGENT],
        payeeCaps: [{ payee: AGENT, capXlm: 25 }],
        fundXlm: 0,
        register: false,
      },
      1,
      salt,
    );
    expect(s.monthly_limit).toBe(4_000_000_000n);
    expect(s.payee_caps).toEqual([{ payee: AGENT, cap: 250_000_000n }]);
  });

  it("rounds fractional hours to whole seconds", () => {
    const s = factorySetupArgs(OWNER, { dailyXlm: 50, perTaskXlm: 10, payees: [], leash: { agent: AGENT, capXlm: 1, hours: 0.5 }, fundXlm: 0, register: false }, 1000, salt);
    expect(s.leash[0].valid_until).toBe(2800n);
  });
});

describe("firstDepositWithinCap — the first deposit when the address may already hold something (S9)", () => {
  const CAP = 1_000_000_000n; // 100, in stroops

  it("is what the owner asked for when the address is empty and the cap has room", () => {
    expect(firstDepositWithinCap(250_000_000n, CAP, 0n)).toBe(250_000_000n);
    expect(firstDepositWithinCap(CAP, CAP, 0n)).toBe(CAP);
  });

  it("is cap − balance when someone has sent the address a stroop: the create succeeds with that much less", () => {
    // Funding the full cap would make the whole create fail (#16); this is the attack S9 names.
    expect(firstDepositWithinCap(CAP, CAP, 1n)).toBe(CAP - 1n);
    expect(firstDepositWithinCap(CAP, CAP, 400_000_000n)).toBe(600_000_000n);
  });

  it("never grows what the owner asked for", () => {
    expect(firstDepositWithinCap(10_000_000n, CAP, 400_000_000n)).toBe(10_000_000n);
  });

  it("is nothing when the address is already at or over its cap — the treasury still opens", () => {
    expect(firstDepositWithinCap(10_000_000n, CAP, CAP)).toBe(0n);
    expect(firstDepositWithinCap(10_000_000n, CAP, CAP + 5n)).toBe(0n);
  });

  it("leaves an uncapped token alone, and funds nothing when nothing was asked", () => {
    expect(firstDepositWithinCap(250_000_000n, 0n, 999_000_000_000n)).toBe(250_000_000n);
    expect(firstDepositWithinCap(0n, CAP, 0n)).toBe(0n);
    expect(firstDepositWithinCap(-5n, CAP, 0n)).toBe(0n);
  });
});

describe("predictTreasuryIdV5 — a v5 treasury's address belongs to its owner", () => {
  // The same vector the factory's own test pins (contracts/treasury_factory_v5/src/test.rs,
  // `the_address_is_the_arithmetic_the_app_does`): mainnet's passphrase, a factory at this
  // address, a salt of thirty-two sevens. The contract computed these; the app has to agree,
  // or an agent connected during setup is handed a key for a treasury that never exists.
  const FACTORY = "CBQHNAXSI55GX2GN6D67GK7BHVPSLJUGZQEU7WJ5LKR5PNUCGLIMAO4K";
  const MAINNET = "Public Global Stellar Network ; September 2015";

  it("lands where the factory says, for an account owner and for a smart-wallet owner", () => {
    expect(predictTreasuryIdV5(AGENT, salt, FACTORY, MAINNET)).toBe("CAULYEYWPQTFAHMP3RRCQT7U4YDIH3WP4XH2LHMNXIKIEMSWKF54RPZ7");
    expect(predictTreasuryIdV5(OWNER, salt, FACTORY, MAINNET)).toBe("CB4GR7YFC3JWROFFLU7TQGRHYI5N4IJ422FCE6GJKRXFWMY24QZBXRZU");
  });

  it("moves with the owner, the salt, the factory and the network", () => {
    const here = predictTreasuryIdV5(AGENT, salt, FACTORY, MAINNET);
    expect(predictTreasuryIdV5(PAYEE, salt, FACTORY, MAINNET)).not.toBe(here);
    expect(predictTreasuryIdV5(AGENT, Buffer.alloc(32, 8), FACTORY, MAINNET)).not.toBe(here);
    expect(predictTreasuryIdV5(AGENT, salt, "CBEPVXK6BN2FZ3IYHV5KQUGROFHNBWBYHKHRZ5U3O7UWGIOPFOFE4ZE7", MAINNET)).not.toBe(here);
    expect(predictTreasuryIdV5(AGENT, salt, FACTORY, "Test SDF Network ; September 2015")).not.toBe(here);
    // …and is not the address the v4 factory would give the same salt.
    expect(predictTreasuryId(salt, FACTORY, MAINNET)).not.toBe(here);
  });
});

describe("factorySetupArgsV5", () => {
  const base = { dailyXlm: 50, perTaskXlm: 10, payees: [PAYEE], fundXlm: 20, register: true };

  it("gives the agent connected during setup a budget of its own, open to any accepted payee", () => {
    const s = factorySetupArgsV5(OWNER, { ...base, leash: { agent: AGENT, capXlm: 30, hours: 24 } }, 1_800_000_000, salt);
    expect(s.budgets).toEqual([{ agent: AGENT, valid_until: 1_800_086_400n, limit: 300_000_000n, payees: [] }]);
    expect(s.daily_limit).toBe(500_000_000n);
    expect(s.per_task_limit).toBe(100_000_000n);
    expect(s.fund).toBe(200_000_000n);
    expect(s.payees).toEqual([PAYEE]);
    expect(s.salt).toBe(salt);
  });

  it("asks nothing and names nobody unless the owner said so", () => {
    const s = factorySetupArgsV5(OWNER, base, 1, salt);
    expect(s.budgets).toEqual([]);
    expect(s.ask_enabled).toBe(false);
    expect(s.ask_above).toBe(0n);
    expect(s.ask_new_payee).toBe(false);
    expect(s.approver).toEqual([]);
  });

  it("carries the threshold in stroops, the new-payee question and the second approver", () => {
    const s = factorySetupArgsV5(OWNER, { ...base, ask: { enabled: true, aboveXlm: 2.5, newPayee: true }, approver: PAYEE }, 1, salt);
    expect(s.ask_enabled).toBe(true);
    expect(s.ask_above).toBe(25_000_000n);
    expect(s.ask_new_payee).toBe(true);
    expect(s.approver).toEqual([PAYEE]);
  });

  it("never carries a threshold whose question is switched off", () => {
    // The factory passes a non-zero threshold on even with both questions off; a number the
    // owner unticked must not reach the chain as a rule.
    const s = factorySetupArgsV5(OWNER, { ...base, ask: { enabled: false, aboveXlm: 5, newPayee: true } }, 1, salt);
    expect(s.ask_enabled).toBe(false);
    expect(s.ask_above).toBe(0n);
    expect(s.ask_new_payee).toBe(true);
  });

  it("asks about every payment when the threshold is zero", () => {
    const s = factorySetupArgsV5(OWNER, { ...base, ask: { enabled: true, aboveXlm: 0, newPayee: false } }, 1, salt);
    expect(s.ask_enabled).toBe(true);
    expect(s.ask_above).toBe(0n);
  });
});

describe("setupV5Problem — what the treasury would refuse, said before the wallet opens", () => {
  const leash = { agent: AGENT, capXlm: 5, hours: 1 };

  it("passes a setup with an agent and a second approver who are three different addresses", () => {
    expect(setupV5Problem(OWNER, { leash, approver: PAYEE })).toBeNull();
    expect(setupV5Problem(OWNER, {})).toBeNull();
  });

  it("refuses the owner as their own agent or their own second approver", () => {
    expect(setupV5Problem(AGENT, { leash })).toBe("agent-is-owner");
    expect(setupV5Problem(OWNER, { approver: OWNER })).toBe("approver-is-owner");
  });

  it("refuses an approver who is the agent: the one who answers cannot be the one who asks", () => {
    expect(setupV5Problem(OWNER, { leash, approver: AGENT })).toBe("approver-is-agent");
  });
});
