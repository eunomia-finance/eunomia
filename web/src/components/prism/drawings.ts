// How the landing page's drawings play: one for each rule, and the refused payment of the
// proof. The shapes themselves are in diagrams.tsx; this file holds their geometry and the
// functions that show a drawing some way through its story.
//
// How far a drawing has played is a number, 0..1: the moving page passes the scroll's cue,
// the still page a short tween when the drawing comes into view. Nothing here runs on a
// clock of its own.
import { useEffect, useRef } from "react";
import { clamp, eInOut, eOut, lerp } from "./timeline";

const seg = (p: number, a: number, b: number) => clamp((p - a) / (b - a));
/** 0 → 1 → 0 across a window: the moment something is hit. */
const bell = (p: number, a: number, b: number) => Math.sin(seg(p, a, b) * Math.PI);

type Parts = Map<string, SVGGraphicsElement>;
const cache = new WeakMap<SVGSVGElement, Parts>();
function parts(svg: SVGSVGElement): Parts {
  let m = cache.get(svg);
  if (!m) {
    m = new Map();
    for (const node of svg.querySelectorAll<SVGGraphicsElement>("[data-k]")) m.set(node.dataset.k ?? "", node);
    cache.set(svg, m);
  }
  return m;
}
const set = (el: SVGGraphicsElement | undefined, name: string, v: number | string) => el?.setAttribute(name, typeof v === "number" ? v.toFixed(2) : v);
const fade = (el: SVGGraphicsElement | undefined, v: number) => {
  if (el) el.style.opacity = clamp(v).toFixed(3);
};
const move = (el: SVGGraphicsElement | undefined, transform: string) => {
  if (el) el.style.transform = transform;
};
export const num = (n: number, dec: string) => n.toFixed(2).replace(".", dec);

/* ------------------------------------------------------------------ geometry */

// 01 · daily: a track as long as the day's limit; payments fill it; the last would cross.
export const DAY = { x: 40, w: 480, limit: 5, pays: [1.2, 0.8, 2.1], asked: 1.5 };
export const dayX = (usdc: number) => DAY.x + (usdc / DAY.limit) * DAY.w;

// 02 · per payment: an opening as tall as the limit; a payment is a disc as wide as its amount.
export const GATE = { x: 400, half: 30, y: 170, limit: 2 };
export const DISCS = [
  { r: 11, to: 580, label: 0.4 },
  { r: 19, to: 532, label: 1.1 },
  { r: 29, to: 466, label: 2 },
  { r: 46, to: GATE.x - 46 - 3.5, label: 4.5 },
];

// 03 · payee: one line to each approved address, and one, dashed, to an address not on the list.
export const SRC = { x: 70, y: 170 };
export const NODE_X = 456;
export const NODE_Y = [60, 150, 240, 318];
const route = (y: number): [number, number][] => [
  [SRC.x + 22, SRC.y],
  [230, SRC.y],
  [270, y],
  [NODE_X - 18, y],
];
export const routeD = (y: number) => {
  const [a, b, c, d] = route(y);
  return `M${a[0]},${a[1]} C${b[0]},${b[1]} ${c[0]},${c[1]} ${d[0]},${d[1]}`;
};
export const along = (y: number, t: number): [number, number] => {
  const [a, b, c, d] = route(y);
  const u = 1 - t;
  const k = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [a[0] * k[0] + b[0] * k[1] + c[0] * k[2] + d[0] * k[3], a[1] * k[0] + b[1] * k[1] + c[1] * k[2] + d[1] * k[3]];
};
/** where on the dashed line the limit stands, and where a disc of radius 9 meets it */
export const BLOCK_T = 0.62;
export const STOP_T = 0.555;

// 04 · time: the mark itself. A ring of time runs out; then the limit stands across the line.
export const CLOCK = { cx: 440, cy: 180, r: 96, hours: 24 };
export const CLOCK_LIMIT = CLOCK.cx - CLOCK.r * 0.45;
export const CLOCK_STOP = CLOCK_LIMIT - 15.5;

// The refused payment, to scale: 1160 units to the USDC. Transaction 4e222114…'s numbers.
export const METER = { x: 40, k: 1160, paid: 0.3, cap: 0.35, asked: 0.2 };
export const meterX = (usdc: number) => METER.x + usdc * METER.k;

/* ------------------------------------------------------------------ the four rules */

/** Show a rule's drawing `p` of the way through its story. */
export function drawRule(svg: SVGSVGElement | null, p: number) {
  if (!svg) return;
  const el = parts(svg);
  const dec = svg.dataset.dec ?? ".";
  const i = Number(svg.dataset.rule);
  fade(el.get("verdict"), seg(p, 0.86, 0.96));

  if (i === 0) {
    fade(el.get("track"), seg(p, 0, 0.08));
    move(el.get("limit"), `scaleY(${eOut(seg(p, 0.03, 0.14)).toFixed(3)}) scaleX(${(1 + 2.4 * bell(p, 0.72, 0.86)).toFixed(3)})`);
    fade(el.get("capT"), seg(p, 0.08, 0.16));
    const win: [number, number][] = [
      [0.14, 0.28],
      [0.3, 0.4],
      [0.42, 0.58],
    ];
    let spent = 0;
    let from = 0;
    DAY.pays.forEach((v, k) => {
      const e = eInOut(seg(p, win[k][0], win[k][1]));
      set(el.get(`f${k}`), "x", dayX(from) + 1);
      set(el.get(`f${k}`), "width", Math.max(0, (dayX(from + v) - dayX(from) - 2) * e));
      fade(el.get(`a${k}`), seg(p, win[k][1] - 0.04, win[k][1] + 0.02));
      spent += v * e;
      from += v;
    });
    const count = el.get("count");
    if (count) count.textContent = `${num(spent, dec)} / ${num(DAY.limit, dec)} USDC`;
    // the fourth payment reaches for the line, is met there, and stays an outline
    const ask = el.get("ask");
    set(ask, "x", dayX(from) + 2);
    set(ask, "width", (dayX(from + DAY.asked) - dayX(from) - 2) * eInOut(seg(p, 0.62, 0.8)));
    move(ask, `translateX(${(Math.sin(p * 140) * 3.5 * bell(p, 0.72, 0.86)).toFixed(2)}px)`);
    fade(ask, seg(p, 0.62, 0.64) * (1 - 0.4 * seg(p, 0.88, 1)));
    fade(el.get("askT"), seg(p, 0.66, 0.74));
    return;
  }

  if (i === 1) {
    const open = eOut(seg(p, 0, 0.12));
    fade(el.get("ch0"), open);
    fade(el.get("ch1"), open);
    const hit = bell(p, 0.72, 0.84);
    move(el.get("g0"), `scaleY(${open.toFixed(3)}) scaleX(${(1 + 2.4 * hit).toFixed(3)})`);
    move(el.get("g1"), `scaleY(${open.toFixed(3)}) scaleX(${(1 + 2.4 * hit).toFixed(3)})`);
    fade(el.get("capT"), seg(p, 0.06, 0.14));
    const win: [number, number][] = [
      [0.12, 0.3],
      [0.28, 0.46],
      [0.44, 0.62],
      [0.6, 0.76],
    ];
    DISCS.forEach((k, n) => {
      const t = seg(p, win[n][0], win[n][1]);
      // the last one runs into the gate: it arrives fast and is thrown back a little
      const x = n === 3 ? lerp(60, k.to, eOut(t)) - 7 * bell(p, 0.74, 0.84) : lerp(60, k.to, eInOut(t));
      set(el.get(`d${n}`), "cx", x);
      fade(el.get(`d${n}`), seg(p, win[n][0], win[n][0] + 0.03) * (n === 3 ? 1 - seg(p, 0.8, 0.88) : 1));
      fade(el.get(`t${n}`), seg(p, win[n][1] - 0.02, win[n][1] + 0.04));
    });
    fade(el.get("d3o"), seg(p, 0.8, 0.88));
    return;
  }

  if (i === 2) {
    fade(el.get("capT"), seg(p, 0.04, 0.12));
    const win: [number, number][] = [
      [0.12, 0.32],
      [0.26, 0.46],
      [0.4, 0.6],
      [0.58, 0.76],
    ];
    NODE_Y.forEach((y, n) => {
      fade(el.get(`p${n}`), seg(p, n * 0.02, 0.1 + n * 0.02) * (n === 3 ? 1 : 0.5));
      const t = seg(p, win[n][0], win[n][1]);
      const [x, yy] = along(y, n === 3 ? eOut(t) * STOP_T : eInOut(t));
      set(el.get(`m${n}`), "cx", x - (n === 3 ? 5 * bell(p, 0.72, 0.82) : 0));
      set(el.get(`m${n}`), "cy", yy);
      const arrived = seg(p, win[n][1] - 0.02, win[n][1] + 0.03);
      fade(el.get(`m${n}`), seg(p, win[n][0], win[n][0] + 0.03) * (n === 3 ? 1 - seg(p, 0.78, 0.86) : 1 - arrived));
      if (n < 3) {
        fade(el.get(`n${n}`), arrived);
        fade(el.get(`l${n}`), 0.55 + 0.45 * arrived);
      }
    });
    move(el.get("limit"), `scaleY(${eOut(seg(p, 0.5, 0.6)).toFixed(3)}) scaleX(${(1 + 2.4 * bell(p, 0.72, 0.82)).toFixed(3)})`);
    fade(el.get("m3o"), seg(p, 0.78, 0.86));
    return;
  }

  // time
  const gone = seg(p, 0.1, 0.7);
  set(el.get("arc"), "stroke-dasharray", `${(1 - gone).toFixed(4)} 1`);
  fade(el.get("arc"), gone < 1 ? 1 : 0);
  fade(el.get("ring"), lerp(0.28, 0.95, seg(p, 0.8, 0.96)));
  const clock = el.get("clock");
  if (clock) {
    const mins = Math.round(CLOCK.hours * 60 * (1 - gone));
    clock.textContent = `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
  }
  [
    [0.14, 0.36],
    [0.38, 0.6],
  ].forEach(([a, b], n) => {
    const t = seg(p, a, b);
    set(el.get(`d${n}`), "cx", lerp(60, 620, eInOut(t)));
    fade(el.get(`d${n}`), seg(p, a, a + 0.03) * (1 - seg(t, 0.82, 1)));
  });
  move(el.get("limit"), `scaleY(${eOut(seg(p, 0.68, 0.76)).toFixed(3)}) scaleX(${(1 + 2.4 * bell(p, 0.82, 0.92)).toFixed(3)})`);
  set(el.get("d2"), "cx", lerp(60, CLOCK_STOP, eOut(seg(p, 0.74, 0.86))) - 6 * bell(p, 0.82, 0.92));
  fade(el.get("d2"), seg(p, 0.74, 0.77) * (1 - seg(p, 0.88, 0.95)));
  fade(el.get("d2o"), seg(p, 0.88, 0.95));
}

/* ------------------------------------------------------------------ the refused payment */

export function drawMeter(svg: SVGSVGElement | null, p: number) {
  if (!svg) return;
  const el = parts(svg);
  set(el.get("paid"), "width", (meterX(METER.paid) - METER.x) * eOut(seg(p, 0, 0.3)));
  fade(el.get("paidT"), seg(p, 0.05, 0.2));
  move(el.get("cap"), `scaleY(${eOut(seg(p, 0.25, 0.42)).toFixed(3)}) scaleX(${(1 + 2.5 * bell(p, 0.56, 0.74)).toFixed(3)})`);
  fade(el.get("capT"), seg(p, 0.35, 0.45));
  const ask = el.get("ask");
  set(ask, "width", Math.max(0, (METER.asked * METER.k - 2) * eInOut(seg(p, 0.45, 0.85))));
  move(ask, `translateX(${(Math.sin(p * 150) * 3 * bell(p, 0.56, 0.74)).toFixed(2)}px)`);
  fade(ask, seg(p, 0.45, 0.47));
  fade(el.get("askT"), seg(p, 0.5, 0.6));
  fade(el.get("sum"), seg(p, 0.84, 0.94));
  fade(el.get("v"), seg(p, 0.9, 1));
}

/* ------------------------------------------------------------------ the still page */

/** Play a drawing once when it scrolls into view — or show it finished at once, for a reader
 *  who asked for less motion. Returns the ref of the element that holds the drawing. */
export function usePlayOnView(draw: (svg: SVGSVGElement | null, p: number) => void, lang: string) {
  const ref = useRef<HTMLDivElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const host = ref.current;
    const svg = host?.querySelector("svg") ?? null;
    if (!host || !svg) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches || typeof IntersectionObserver === "undefined";
    if (still || done.current) {
      draw(svg, 1);
      return;
    }
    draw(svg, 0);
    let raf = 0;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        io.disconnect();
        done.current = true;
        const t0 = performance.now();
        const tick = (now: number) => {
          const p = clamp((now - t0) / 3200);
          draw(svg, p);
          if (p < 1) raf = requestAnimationFrame(tick);
        };
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.55 },
    );
    io.observe(host);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
    };
    // a language switch rewrites the counters' text: draw again
  }, [draw, lang]);
  return ref;
}
