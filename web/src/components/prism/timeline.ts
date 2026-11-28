// The page's score. One number drives everything: `s`, the scroll position in viewport
// heights. The WebGL scene and the DOM layers both read their cues from here, so a section
// can be retimed in one place and the two never drift apart.
//
// Every cue is written relative to the start of its own act (ACT), so an act can be made
// longer or a new one put in without retiming the ones after it by hand.
//
// Pure functions only — no three, no DOM — so the cues are testable.

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
/** 0 before `a`, 1 after `b`, linear between. */
export const range = (s: number, a: number, b: number) => clamp((s - a) / (b - a));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const eOut = (t: number) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
export const eInOut = (t: number) => (t < 0.5 ? 8 * t * t * t * t : 1 - Math.pow(-2 * t + 2, 4) / 2);
export const eBack = (t: number) => {
  const c1 = 1.2;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
export const smooth = (t: number) => t * t * (3 - 2 * t);

export const SERVICE_COUNT = 6;
export const RULE_COUNT = 4;

/** How long the cards travel for, and so how long each one rests. */
const CARDS_SPAN = 4.95;
/** How long one rule holds the screen: its drawing plays, then rests where it ended. */
export const RULE_STEP = 1;
/** From the rules act's start to the first rule: the words flood in first. */
const RULE_LEAD = 0.55;

const SERVICES = 0.9;
const RULES = SERVICES + CARDS_SPAN - 0.1;
/** Where the bar that turns the page ivory starts: just after the last rule. */
const BAR = RULES + RULE_LEAD + RULE_COUNT * RULE_STEP + 0.15;
const PROOF = BAR + 0.75;
const NEXT = PROOF + 2.15;
const CALL = NEXT + 1.4;

/** Where each act starts, in viewport heights. */
export const ACT = {
  hero: 0,
  services: SERVICES,
  rules: RULES,
  proof: PROOF,
  next: NEXT,
  call: CALL,
  end: CALL + 1.3,
} as const;

/** How tall the scroll track is, in vh. */
export const TRACK_VH = Math.round((ACT.end + 1) * 100);

/** Which act `s` is in, 0..5 — the rail's index. */
export function actIndex(s: number): number {
  if (s < ACT.services) return 0;
  if (s < ACT.rules) return 1;
  if (s < ACT.proof) return 2;
  if (s < ACT.next) return 3;
  if (s < ACT.call) return 4;
  return 5;
}

/** Where card `i` rests in the centre. */
export const cardRest = (i: number) => SERVICES + 0.05 + ((i + 1) * CARDS_SPAN) / (SERVICE_COUNT + 1);
/** Where rule `i` starts. */
export const ruleStart = (i: number) => RULES + RULE_LEAD + i * RULE_STEP;

/** Scroll position (in viewport heights) that shows an act settled, for the nav's jumps. */
export const ACT_ANCHOR = [0, cardRest(0), ruleStart(0) + 0.8, PROOF + 1.62, NEXT + 0.82, CALL + 1.25] as const;

export interface Cues {
  /** the wall's four states; they cross-fade */
  wallForest: number;
  wallMosaic: number;
  wallDeep: number;
  wallIvory: number;
  /** the page reads on ivory: the nav and the rail turn to ink */
  light: boolean;

  /** hero: the block of controls under the sentence */
  heroUi: number;
  /** the sentence turning into the section word, then leaving */
  wordMix: number;
  wordGray: number;
  wordBack: number;
  wordOut: number;

  /** the glass prism: how far along its roaming path, and how much of it is left */
  prismRoam: number;
  prismGone: number;

  /** services: a continuous card index, eased so each card rests in the centre */
  card: number;
  /** the same journey, uneased — what the prism orbits on */
  cardLin: number;
  cardsOn: boolean;
  /** the last card dissolving as the act ends */
  cardsOut: number;
  caption: number;
  /** the act's opening claim, shown before the first card arrives */
  claim: number;

  /** rules: the words behind, and the four rules — each one's presence and how far its
   *  drawing has played */
  rulesOn: number;
  rulesWarp: number;
  rulesDim: number;
  rule: number[];
  rulePlay: number[];
  /** which rule's word is in front of the camera, 0..3, resting on each as it shows */
  ruleAt: number;

  /** the bar that carries the page from dark to ivory */
  barLen: number;
  barWid: number;
  barAlpha: number;

  /** proof: the sheet's parts reveal one after another; `proofOut` takes them away */
  proof: number[];
  proofOut: number;
  /** the refused payment's drawing playing through, then the stamp landing on it */
  meter: number;
  stamp: number;

  /** what is next */
  next: number;
  nextPlay: number;

  /** the call: the mark arrives, the controls and the footer after it */
  markIn: number;
  callUi: number;
  footer: number;
}

export function cues(s: number): Cues {
  const wallIvory = range(s, BAR + 0.6, BAR + 0.9) * (1 - range(s, CALL - 0.25, CALL + 0.1));
  const rulesEnd = BAR - 0.15;
  // the words wait for the last card to be gone: the two never share the screen
  const rulesOn = range(s, RULES + 0.15, RULES + 0.5) * (1 - range(s, rulesEnd, rulesEnd + 0.4));

  // The cards travel from one before the first to one past the last; within each step the
  // movement is squeezed into the middle 60%, so a card holds still while it is read.
  const lin = lerp(-1, SERVICE_COUNT, range(s, SERVICES + 0.05, SERVICES + 0.05 + CARDS_SPAN));
  const fl = Math.floor(lin);
  const fr = lin - fl;
  const card = fl + eInOut(smooth(clamp((fr - 0.2) / 0.6)));

  const rule = Array.from({ length: RULE_COUNT }, (_, i) => {
    const a0 = ruleStart(i);
    return range(s, a0, a0 + 0.12) * (1 - range(s, a0 + RULE_STEP - 0.12, a0 + RULE_STEP - 0.02));
  });
  const rulePlay = Array.from({ length: RULE_COUNT }, (_, i) => range(s, ruleStart(i) + 0.08, ruleStart(i) + RULE_STEP - 0.3));
  // The word turns to the next one as one rule hands over to the other, and holds otherwise.
  const rl = clamp((s - ruleStart(0)) / RULE_STEP, 0, RULE_COUNT - 1);
  const rfl = Math.floor(rl);
  const ruleAt = Math.min(RULE_COUNT - 1, rfl + eInOut(clamp((rl - rfl - 0.8) / 0.2)));

  // the eyebrow, the two headline lines, the drawing, then the three notes
  const proofStarts = [0.2, 0.3, 0.42, 0.56, 1.05, 1.17, 1.29].map((d) => PROOF + d);
  return {
    wallForest: 1 - range(s, 0.35, 1.05) + range(s, CALL - 0.2, CALL + 0.2),
    wallMosaic: range(s, 0.55, 1.2) * (1 - range(s, RULES - 0.15, RULES + 0.35)),
    // the words leave before the bar arrives; the wall behind them stays until the bar has covered it
    wallDeep: range(s, RULES, RULES + 0.4) * (1 - range(s, BAR + 0.65, BAR + 0.9)),
    wallIvory,
    // the bar is ivory too, and reaches the top of the screen before the wall has turned
    light: wallIvory > 0.5 || (s > BAR + 0.41 && s < BAR + 0.85),

    heroUi: 1 - range(s, 0.25, 0.6),
    wordMix: eInOut(range(s, 0.35, 0.95)),
    wordGray: range(s, 0.6, 1.25) * 0.9,
    wordBack: eInOut(range(s, 0.9, 1.4)),
    wordOut: range(s, RULES - 0.4, RULES + 0.1),

    prismRoam: eInOut(range(s, 0.4, 1.3)),
    prismGone: eInOut(range(s, RULES - 0.25, RULES + 0.2)),

    card,
    cardLin: lin,
    cardsOn: s > 0.8 && s < RULES + 0.2,
    cardsOut: range(s, RULES - 0.1, RULES + 0.15),
    caption: range(s, cardRest(0) - 0.25, cardRest(0) - 0.05) * (1 - range(s, RULES - 0.35, RULES - 0.15)),
    claim: range(s, SERVICES - 0.1, SERVICES + 0.1) * (1 - range(s, cardRest(0) - 0.4, cardRest(0) - 0.2)),

    rulesOn,
    // how far the rows still are from their places as they glide in: 1 → 0
    rulesWarp: 1 - eOut(range(s, RULES + 0.15, RULES + 0.75)),
    rulesDim: range(s, ruleStart(0) - 0.1, ruleStart(0) + 0.2),
    rule,
    rulePlay,
    ruleAt,

    barLen: lerp(0, 0.34, eOut(range(s, BAR, BAR + 0.25))) + eInOut(range(s, BAR + 0.25, BAR + 0.75)) * 1.6,
    barWid: lerp(0.004, 1.4, Math.pow(range(s, BAR + 0.25, BAR + 0.75), 2.2)),
    barAlpha: range(s, BAR, BAR + 0.05) * (1 - range(s, BAR + 0.8, BAR + 1.0)),

    proof: proofStarts.map((a) => range(s, a, a + 0.26)),
    proofOut: range(s, NEXT - 0.3, NEXT - 0.1),
    meter: range(s, PROOF + 0.6, PROOF + 1.0),
    stamp: range(s, PROOF + 0.98, PROOF + 1.08),

    next: range(s, NEXT, NEXT + 0.3) * (1 - range(s, CALL - 0.35, CALL - 0.15)),
    nextPlay: range(s, NEXT + 0.12, NEXT + 0.72),

    markIn: range(s, CALL + 0.1, CALL + 0.65),
    callUi: range(s, CALL + 0.55, CALL + 0.9),
    footer: range(s, CALL + 0.8, CALL + 1.15),
  };
}
