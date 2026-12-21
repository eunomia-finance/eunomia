import { describe, expect, it } from "vitest";
import { LISTED_CONTRACTS, OPENS_V5, opensV5 } from "./config";
import { countdown } from "./lib/countdown";

const FACTORY_V5 = "CBEPVXK6BN2FZ3IYHV5KQUGROFHNBWBYHKHRZ5U3O7UWGIOPFOFE4ZE7";
const HASH = "3833fe3a4a6d781d688bffe2f0433ce862922af53dabbd5470b62348b174af67";

describe("opensV5 — which treasury a new owner gets", () => {
  it("is v5 only when the factory is named and its treasury code is accepted", () => {
    expect(opensV5(FACTORY_V5, [HASH])).toBe(true);
  });

  it("stays v4 with either half missing", () => {
    // A factory the relay would not sponsor a treasury of, or code with nothing to create it:
    // either way the owner would be signing for something that cannot work.
    expect(opensV5(FACTORY_V5, [])).toBe(false);
    expect(opensV5("", [HASH])).toBe(false);
    expect(opensV5("", [])).toBe(false);
  });

  it("lists the v5 factory among the contracts exactly when the build creates through it", () => {
    expect(LISTED_CONTRACTS.some((c) => c.label.includes("v5"))).toBe(OPENS_V5);
  });
});

describe("countdown", () => {
  const S = 1000;
  const M = 60 * S;
  const H = 60 * M;
  const D = 24 * H;

  it("speaks in the two largest units that matter", () => {
    expect(countdown(29 * D + 4 * H + 12 * M)).toBe("29 d 4 h");
    expect(countdown(3 * H + 12 * M + 40 * S)).toBe("3 h 12 m");
    expect(countdown(12 * M + 40 * S)).toBe("12 m");
  });

  it("counts the last hour to the second when asked to", () => {
    expect(countdown(12 * M + 40 * S, { seconds: true })).toBe("12 m 40 s");
    expect(countdown(3 * H + 12 * M, { seconds: true })).toBe("3 h 12 m");
  });

  it("says so once the time has passed", () => {
    expect(countdown(0)).toBe("expired");
    expect(countdown(-5 * S)).toBe("expired");
  });
});
