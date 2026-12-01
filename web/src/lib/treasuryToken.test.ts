import { describe, expect, it, vi } from "vitest";
import { USDC_TOKEN, XLM_SAC } from "../config";
import { resolveToken } from "./treasuryToken";

// distinct ids per test: what a treasury holds is remembered for the life of the module
const A = "CBZHAQ2VFVIQR4ZY467ZK6KLEVVYX5ABGEUFEYXFOLG7NPIVIGXNYQWR";
const B = "CAY5USBE54II6NMP6MFXQ4MCRUIINTC5J6AGDFVWYYCV6FDIL6RU6BRD";
const C = "CBIFWNBNEXMOTSDI3XCFW2TZ6F7MNVNLOKCWWD4CBNVZKBTLE5B5SPDJ";

describe("resolveToken", () => {
  it("reads a treasury's token once and remembers it", async () => {
    const read = vi.fn(async () => USDC_TOKEN);
    expect(await resolveToken(A, read)).toBe("USDC");
    expect(await resolveToken(A, read)).toBe("USDC");
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("names the native token XLM", async () => {
    expect(await resolveToken(B, async () => XLM_SAC)).toBe("XLM");
  });

  it("gives no unit when the chain cannot be read, and asks again next time", async () => {
    const failing = vi.fn(async () => {
      throw new Error("rpc down");
    });
    expect(await resolveToken(C, failing)).toBeUndefined();
    expect(await resolveToken(C, async () => USDC_TOKEN)).toBe("USDC");
  });

  it("does not ask the chain about something that is not a treasury id", async () => {
    const read = vi.fn(async () => USDC_TOKEN);
    expect(await resolveToken("not-a-contract", read)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });
});
