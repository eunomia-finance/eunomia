import { describe, expect, it } from "vitest";
import { approveHash, approveTarget, canonicalHash, hashForView, isAppPage, viewFromHash } from "./routes";

describe("viewFromHash", () => {
  it("maps each app page", () => {
    for (const p of ["overview", "payments", "agent", "activity", "settings"])
      expect(viewFromHash(`#${p}`)).toBe(p);
  });
  it("redirects legacy #workspace to overview", () => {
    expect(viewFromHash("#workspace")).toBe("overview");
  });
  it("keeps wallet as a standalone view", () => {
    expect(viewFromHash("#wallet")).toBe("wallet");
  });
  it("sends the retired #dashboard demo link to the product", () => {
    expect(viewFromHash("#dashboard")).toBe("overview");
  });
  it("falls back to landing on unknown or empty", () => {
    expect(viewFromHash("")).toBe("landing");
    expect(viewFromHash("#")).toBe("landing");
    expect(viewFromHash("#nope")).toBe("landing");
  });
  it("accepts hashes without the # prefix", () => {
    expect(viewFromHash("overview")).toBe("overview");
  });
});

describe("hashForView", () => {
  it("maps landing to the empty hash and pages to themselves", () => {
    expect(hashForView("landing")).toBe("");
    expect(hashForView("overview")).toBe("overview");
    expect(hashForView("wallet")).toBe("wallet");
  });
});

describe("isAppPage", () => {
  it("splits app pages from standalone views", () => {
    expect(isAppPage("overview")).toBe(true);
    expect(isAppPage("settings")).toBe(true);
    expect(isAppPage("wallet")).toBe(false);
    expect(isAppPage("landing")).toBe(false);
  });
});


describe("the public usage page", () => {
  it("has an address of its own and is not one of the app's pages", () => {
    expect(viewFromHash("#usage")).toBe("usage");
    expect(hashForView("usage")).toBe("usage");
    expect(isAppPage("usage")).toBe(false);
    expect(viewFromHash("#usages")).toBe("landing");
  });
});

describe("the approvals page and the approver's door", () => {
  const ID = "CBZHAQ2VFVIQR4ZY467ZK6KLEVVYX5ABGEUFEYXFOLG7NPIVIGXNYQWR";
  it("has the approvals page among the owner's pages", () => {
    expect(viewFromHash("#approvals")).toBe("approvals");
    expect(isAppPage("approvals")).toBe(true);
  });
  it("opens #approve/<id> as the approver's view, which is not an owner's page", () => {
    expect(viewFromHash(`#approve/${ID}`)).toBe("approve");
    expect(viewFromHash("#approve")).toBe("approve");
    expect(isAppPage("approve")).toBe(false);
    expect(viewFromHash("#approver")).toBe("landing");
  });
  it("reads the treasury the link names, and nothing that is not a contract id", () => {
    expect(approveTarget(`#approve/${ID}`)).toBe(ID);
    expect(approveTarget("#approve")).toBeNull();
    expect(approveTarget("#approve/GBGH")).toBeNull();
    expect(approveTarget(`#approve/${ID}x`)).toBeNull();
  });
  it("keeps the id in the address bar and drops what is not one", () => {
    expect(canonicalHash(`#approve/${ID}`)).toBe(approveHash(ID));
    expect(canonicalHash("#approve/nonsense")).toBe("approve");
    expect(canonicalHash("#workspace")).toBe("overview");
    expect(canonicalHash("#nope")).toBe("");
  });
});
