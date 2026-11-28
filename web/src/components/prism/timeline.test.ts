import { describe, expect, it } from "vitest";
import { ACT, ACT_ANCHOR, RULE_COUNT, RULE_STEP, SERVICE_COUNT, TRACK_VH, actIndex, cues, ruleStart } from "./timeline";

const steps = (from: number, to: number, by = 0.01) => Array.from({ length: Math.round((to - from) / by) + 1 }, (_, i) => from + i * by);

describe("the page's score", () => {
  it("always has a wall: no stretch of the scroll shows the bare clear colour", () => {
    for (const s of steps(0, ACT.end)) {
      const c = cues(s);
      // the bar covers the screen while the wall behind it changes
      const covered = c.wallForest + c.wallMosaic + c.wallDeep + c.wallIvory + (c.barAlpha > 0.99 && c.barWid > 1 ? 1 : 0);
      expect(covered, `s=${s.toFixed(2)}`).toBeGreaterThan(0.2);
    }
  });

  it("is on ivory for the proof and for what is next, and nowhere else", () => {
    expect(cues(0).light).toBe(false);
    expect(cues(ACT_ANCHOR[1]).light).toBe(false);
    expect(cues(ACT_ANCHOR[2]).light).toBe(false);
    expect(cues(ACT_ANCHOR[3]).light).toBe(true);
    expect(cues(ACT_ANCHOR[4]).light).toBe(true);
    expect(cues(ACT_ANCHOR[5]).light).toBe(false);
  });

  it("rests every service card in the centre once", () => {
    const rested = new Set<number>();
    for (const s of steps(ACT.services, ACT.rules)) {
      const { card } = cues(s);
      if (Math.abs(card - Math.round(card)) < 1e-6) rested.add(Math.round(card));
    }
    for (let i = 0; i < SERVICE_COUNT; i++) expect(rested.has(i), `card ${i}`).toBe(true);
  });

  it("opens the services with the claim, and takes it away before the first card is read", () => {
    expect(cues(ACT.services + 0.2).claim).toBe(1);
    expect(cues(ACT.services + 0.2).caption).toBe(0);
    expect(cues(ACT_ANCHOR[1]).claim).toBe(0);
    expect(cues(ACT_ANCHOR[1]).caption).toBe(1);
  });

  it("shows each rule alone, with its own word in front, and lets its drawing finish before it leaves", () => {
    for (let i = 0; i < RULE_COUNT; i++) {
      const mid = cues(ruleStart(i) + RULE_STEP * 0.4);
      expect(mid.rule[i]).toBe(1);
      mid.rule.forEach((v, k) => k !== i && expect(v).toBe(0));
      expect(mid.ruleAt).toBeCloseTo(i, 5);
      expect(mid.rulePlay[i]).toBeGreaterThan(0);
      expect(mid.rulePlay[i]).toBeLessThan(1);
      // played through while the rule is still fully there
      const rest = cues(ruleStart(i) + RULE_STEP - 0.2);
      expect(rest.rulePlay[i]).toBe(1);
      expect(rest.rule[i]).toBe(1);
    }
  });

  it("stamps the refusal only after its drawing has played, then brings the notes", () => {
    for (const s of steps(ACT.proof, ACT.next)) {
      const c = cues(s);
      if (c.stamp > 0) expect(c.meter, `s=${s.toFixed(2)}`).toBeGreaterThan(0.9);
      if (c.proof[4] > 0) expect(c.stamp, `s=${s.toFixed(2)}`).toBeGreaterThan(0.5);
    }
  });

  it("puts every nav anchor inside the act it names, on a settled screen, and the track holds the last one", () => {
    ACT_ANCHOR.forEach((s, i) => expect(actIndex(s)).toBe(i));
    expect(TRACK_VH / 100 - 1).toBeGreaterThanOrEqual(ACT_ANCHOR[ACT_ANCHOR.length - 1]);
    expect(cues(ACT_ANCHOR[2]).rulePlay[0]).toBe(1);
    const proof = cues(ACT_ANCHOR[3]);
    expect(proof.proof.every((v) => v === 1)).toBe(true);
    expect(proof.proofOut).toBe(0);
    const next = cues(ACT_ANCHOR[4]);
    expect(next.next).toBe(1);
    expect(next.nextPlay).toBe(1);
  });

  it("has the call's controls, the mark and the footer on screen at the very end", () => {
    const c = cues(ACT.end);
    expect(c.markIn).toBe(1);
    expect(c.callUi).toBe(1);
    expect(c.footer).toBe(1);
  });
});
