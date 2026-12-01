import { describe, it, expect } from "vitest";
import { inKnownToken, inToken } from "./ledgerFormat";

describe("inKnownToken", () => {
  it("writes the unit of the treasury the row belongs to", () => {
    expect(inKnownToken({ label: "GDOC…DTNC funded a treasury · 3 XLM" }, "USDC").label).toBe(
      "GDOC…DTNC funded a treasury · 3 USDC",
    );
    expect(inKnownToken({ label: "GCUQ…SAPL funded a treasury · 3 XLM" }, "XLM").label).toBe(
      "GCUQ…SAPL funded a treasury · 3 XLM",
    );
  });

  it("leaves the amount bare until the treasury's token is known, rather than guess XLM", () => {
    expect(inKnownToken({ label: "GDOC…DTNC funded a treasury · 3 XLM" }, undefined).label).toBe(
      "GDOC…DTNC funded a treasury · 3",
    );
  });
});

describe("inToken", () => {
  it("leaves an XLM treasury's rows exactly as written", () => {
    const row = { id: "1", label: "Agent paid 1 XLM to GDOM…QCRT · task 7" };
    expect(inToken(row, "XLM")).toBe(row);
  });

  it("quotes a USDC treasury's amounts in USDC", () => {
    expect(inToken({ label: "Agent paid 1 XLM to GDOM…QCRT · task 7" }, "USDC").label).toBe(
      "Agent paid 1 USDC to GDOM…QCRT · task 7",
    );
    expect(inToken({ label: "GBMZ…GXX5 funded a treasury · 4.0792181 XLM" }, "USDC").label).toBe(
      "GBMZ…GXX5 funded a treasury · 4.0792181 USDC",
    );
  });

  it("touches amounts only — not the word on its own", () => {
    expect(inToken({ label: "Wallet funded with XLM" }, "USDC").label).toBe("Wallet funded with XLM");
  });

  it("keeps every other field of the row", () => {
    const row = { id: "sb-9", kind: "paid", label: "Payment · 2 XLM", txHash: "abc" };
    expect(inToken(row, "USDC")).toEqual({ ...row, label: "Payment · 2 USDC" });
  });
});
