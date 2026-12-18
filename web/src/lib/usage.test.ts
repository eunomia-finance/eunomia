import { describe, expect, it } from "vitest";
import { CELL_CAP, MAX_DAY_COLUMNS, MAX_LANES, activeColumns, buildUsage, columnLabel, columnUnit, shortId, type UsageRow } from "./usage";

const T = (n: number): string => `C${String(n).padStart(3, "0")}${"A".repeat(48)}${String(n).padStart(4, "0")}`;
const AGENT = (n: number): string => `G${String(n).padStart(3, "0")}${"B".repeat(52)}`;

let serial = 0;
const row = (treasury: string, kind: string, at: string, over: Partial<UsageRow> = {}): UsageRow => ({
  id: `e${++serial}`,
  kind,
  closed_at: at,
  tx_hash: `tx${serial}`,
  contract_id: treasury,
  agent: null,
  ...over,
});
const many = (n: number, treasury: string, kind: string, at: string): UsageRow[] =>
  Array.from({ length: n }, () => row(treasury, kind, at));

/** What the indexer held on 18 December 2026, by treasury and day: (paid, spent, refused). */
function december18(): UsageRow[] {
  const d = (day: number) => `2026-11-${day}T12:00:00+00:00`;
  const lane = (t: number, day: number, paid: number, spent: number, refused: number): UsageRow[] => [
    ...many(paid, T(t), "paid", d(day)),
    ...many(spent, T(t), "spent", d(day)),
    ...many(refused, T(t), "refused", d(day)),
  ];
  return [
    ...lane(1, 23, 2, 11, 1),
    ...lane(1, 27, 2, 3, 0),
    ...lane(2, 27, 2, 3, 0),
    ...lane(2, 28, 1, 2, 0),
    ...lane(3, 27, 1, 3, 0),
    ...lane(3, 28, 0, 3, 1),
    ...lane(4, 27, 1, 1, 0),
    ...lane(4, 28, 0, 1, 1),
    ...lane(5, 28, 2, 2, 1),
    ...lane(6, 28, 1, 1, 0),
    ...lane(7, 28, 1, 1, 0),
  ];
}

describe("buildUsage", () => {
  it("reads the table of 18 December 2026 as the page showed it", () => {
    const u = buildUsage(december18());
    expect(u.unit).toBe("day");
    expect(u.columns.map((c) => new Date(c.start).getUTCDate())).toEqual([23, 24, 25, 26, 27, 28]);
    expect(u.treasuries).toBe(7);
    expect(u.returned).toBe(4);
    expect(u.payments).toBe(44);
    expect(u.refusals).toBe(4);
    expect(u.columns.map((c) => [c.payments, c.refusals])).toEqual([
      [13, 1],
      [0, 0],
      [0, 0],
      [0, 0],
      [16, 0],
      [15, 3],
    ]);
    expect(u.lanes.map((l) => [l.short, l.payments, l.days])).toEqual([
      [shortId(T(1)), 18, 2],
      [shortId(T(2)), 8, 2],
      [shortId(T(3)), 7, 2],
      [shortId(T(4)), 3, 2],
      [shortId(T(5)), 4, 1],
      [shortId(T(6)), 2, 1],
      [shortId(T(7)), 2, 1],
    ]);
    expect(u.rest).toBeNull();
  });

  it("marks a payment as later only when it is on a day after the treasury's first", () => {
    const u = buildUsage(december18());
    const first = u.lanes[0];
    expect(first.returned).toBe(true);
    expect(first.cells[0].marks.every((m) => !m.later)).toBe(true);
    expect(first.cells[4].marks.filter((m) => m.kind === "payment").every((m) => m.later)).toBe(true);
    // a treasury seen on one day only never has a later payment
    const once = u.lanes.find((l) => l.days === 1)!;
    expect(once.cells.flatMap((c) => c.marks).some((m) => m.later)).toBe(false);
  });

  it("counts a refusal as a mark, never as a payment or a day of use", () => {
    const u = buildUsage([row(T(1), "refused", "2026-11-23T10:00:00Z"), row(T(1), "refused", "2026-11-24T10:00:00Z")]);
    expect(u.payments).toBe(0);
    expect(u.refusals).toBe(2);
    expect(u.treasuries).toBe(0);
    expect(u.returned).toBe(0);
    expect(u.lanes[0].days).toBe(0);
    expect(u.lanes[0].returned).toBe(false);
    expect(u.lanes[0].cells[0].marks[0]).toMatchObject({ kind: "refusal", later: false });
  });

  it("needs two distinct UTC days, not two payments, for a treasury to have come back", () => {
    const sameDay = buildUsage([row(T(1), "paid", "2026-11-23T00:00:01Z"), row(T(1), "spent", "2026-11-23T23:59:59Z")]);
    expect(sameDay.returned).toBe(0);
    const overMidnight = buildUsage([row(T(1), "paid", "2026-11-23T23:59:59Z"), row(T(1), "spent", "2026-11-24T00:00:01Z")]);
    expect(overMidnight.returned).toBe(1);
    expect(overMidnight.columns).toHaveLength(2);
  });

  it("leaves out other kinds, rows without a treasury or a readable date, and a row seen twice", () => {
    const twice = row(T(1), "paid", "2026-11-23T10:00:00Z");
    const u = buildUsage([
      twice,
      { ...twice },
      row(T(1), "payee_add", "2026-11-23T10:00:00Z"),
      row(T(1), "swept", "2026-11-23T10:00:00Z"),
      row("", "paid", "2026-11-23T10:00:00Z"),
      row(T(2), "paid", "not a date"),
    ]);
    expect(u.payments).toBe(1);
    expect(u.lanes).toHaveLength(1);
  });

  it("has nothing to show for no rows, and says so with zeros and no columns", () => {
    const u = buildUsage([]);
    expect(u).toMatchObject({ columns: [], lanes: [], rest: null, treasuries: 0, returned: 0, payments: 0, refusals: 0, lastAt: null });
  });

  it("reports the newest row it was given", () => {
    const u = buildUsage([row(T(1), "paid", "2026-11-23T10:00:00Z"), row(T(2), "refused", "2026-11-28T22:29:56Z")]);
    expect(new Date(u.lastAt!).toISOString()).toBe("2026-11-28T22:29:56.000Z");
  });

  it("gives the most active treasuries a lane and sums the rest into one", () => {
    const rows: UsageRow[] = [];
    for (let t = 1; t <= MAX_LANES + 3; t++) rows.push(...many(t, T(t), "paid", "2026-11-23T10:00:00Z"));
    rows.push(row(T(1), "refused", "2026-11-23T11:00:00Z"));
    const u = buildUsage(rows);
    expect(u.lanes).toHaveLength(MAX_LANES);
    expect(u.lanes[0].payments).toBe(MAX_LANES + 3);
    // the three least active — 1, 2 and 3 payments — are the ones summed
    expect(u.rest).toEqual({ treasuries: 3, cells: [{ payments: 6, refusals: 1 }] });
    // …and the totals still count every treasury
    expect(u.treasuries).toBe(MAX_LANES + 3);
    expect(u.columns[0].payments).toBe(((MAX_LANES + 3) * (MAX_LANES + 4)) / 2);
    expect(u.columns[0].refusals).toBe(1);
  });

  it("orders lanes the same way whatever order the rows arrive in", () => {
    const rows = december18();
    const a = buildUsage(rows).lanes.map((l) => l.treasuryId);
    const b = buildUsage([...rows].reverse()).lanes.map((l) => l.treasuryId);
    expect(b).toEqual(a);
  });

  it("caps the marks of a busy cell and keeps a refusal in sight", () => {
    const u = buildUsage([...many(40, T(1), "spent", "2026-11-23T10:00:00Z"), ...many(2, T(1), "refused", "2026-11-23T11:00:00Z")]);
    const cell = u.lanes[0].cells[0];
    expect(cell.payments).toBe(40);
    expect(cell.refusals).toBe(2);
    expect(cell.marks).toHaveLength(CELL_CAP);
    expect(cell.marks.filter((m) => m.kind === "refusal")).toHaveLength(2);
    expect(cell.more).toBe(42 - CELL_CAP);
    // a smaller cap for a narrower column
    expect(buildUsage(many(40, T(1), "spent", "2026-11-23T10:00:00Z"), { cellCap: 12 }).lanes[0].cells[0]).toMatchObject({ more: 28 });
  });

  it("marks a treasury where two agents each paid from their own account", () => {
    const at = "2026-12-20T10:00:00Z";
    const team = buildUsage([row(T(1), "spent", at, { agent: AGENT(1) }), row(T(1), "spent", at, { agent: AGENT(2) })]);
    expect(team.lanes[0].team).toBe(true);
    const solo = buildUsage([row(T(1), "spent", at, { agent: AGENT(1) }), row(T(1), "spent", at, { agent: AGENT(1) }), row(T(1), "paid", at)]);
    expect(solo.lanes[0].team).toBe(false);
    // a refusal names an agent too, but asking is not paying
    const asked = buildUsage([row(T(1), "spent", at, { agent: AGENT(1) }), row(T(1), "refused", at, { agent: AGENT(2) })]);
    expect(asked.lanes[0].team).toBe(false);
  });
});

describe("columns", () => {
  const at = (iso: string) => Date.parse(iso);

  it("are days while the span fits, then weeks from Monday, then months", () => {
    expect(columnUnit(at("2026-11-23T00:00:00Z"), at("2026-12-06T23:59:59Z"))).toBe("day"); // 14 days
    expect(columnUnit(at("2026-11-23T00:00:00Z"), at("2026-12-07T00:00:00Z"))).toBe("week"); // 15
    expect(columnUnit(at("2026-11-23T00:00:00Z"), at("2027-02-14T00:00:00Z"))).toBe("week"); // 12 weeks
    expect(columnUnit(at("2026-11-23T00:00:00Z"), at("2027-02-15T00:00:00Z"))).toBe("month"); // a 13th
  });

  it("start a week on its Monday and keep empty weeks in between", () => {
    // 25 November 2026 is a Wednesday; 16 December a Wednesday three weeks on
    const u = buildUsage([row(T(1), "paid", "2026-11-25T10:00:00Z"), row(T(1), "paid", "2026-12-16T10:00:00Z")]);
    expect(u.unit).toBe("week");
    expect(u.columns.map((c) => new Date(c.start).toISOString().slice(0, 10))).toEqual(["2026-11-23", "2026-11-30", "2026-12-07", "2026-12-14"]);
    expect(u.columns.map((c) => c.payments)).toEqual([1, 0, 0, 1]);
    expect(new Date(u.columns[0].start).getUTCDay()).toBe(1);
  });

  it("start a month on its first day, across a year's end", () => {
    const u = buildUsage([row(T(1), "paid", "2026-11-25T10:00:00Z"), row(T(1), "paid", "2027-03-02T10:00:00Z")]);
    expect(u.unit).toBe("month");
    expect(u.columns.map((c) => new Date(c.start).toISOString().slice(0, 7))).toEqual(["2026-11", "2026-12", "2027-01", "2027-02", "2027-03"]);
  });

  it("never draws more day columns than the page has room for", () => {
    const u = buildUsage([row(T(1), "paid", "2026-11-23T10:00:00Z"), row(T(1), "paid", "2026-12-06T10:00:00Z")]);
    expect(u.columns).toHaveLength(MAX_DAY_COLUMNS);
  });

  it("a narrow screen shows only the columns something happened in", () => {
    expect(activeColumns(buildUsage(december18()))).toEqual([0, 4, 5]);
  });
});

describe("columnLabel", () => {
  const nov23 = Date.UTC(2026, 10, 23);
  it("names a day or a week's Monday by its UTC date, in the reader's language", () => {
    expect(columnLabel(nov23, "day", "tr")).toBe("23 Kas");
    expect(columnLabel(nov23, "day", "en")).toBe("Nov 23");
    expect(columnLabel(nov23, "week", "tr")).toBe("23 Kas");
    // the last second of the UTC day is still that day, wherever the reader is
    expect(columnLabel(nov23 + 86_399_000, "day", "en")).toBe("Nov 23");
  });
  it("names a month with its year", () => {
    expect(columnLabel(Date.UTC(2026, 10, 1), "month", "tr")).toBe("Kas 2026");
    expect(columnLabel(Date.UTC(2027, 0, 1), "month", "en")).toBe("Jan 2027");
  });
});

describe("shortId", () => {
  it("keeps the first four and the last four characters", () => {
    expect(shortId("CBZHAQ2VFVIQR4ZY467ZK6KLEVVYX5ABGEUFEYXFOLG7NPIVIGXNYQWR")).toBe("CBZH…YQWR");
    expect(shortId("short")).toBe("short");
  });
});
