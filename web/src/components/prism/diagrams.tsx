// The drawings on the landing page: one for each rule, and the refused payment of the proof.
//
// They are drawn the way the mark is — a line a payment travels on, discs for payments, one
// upright for the limit — and each one tells the same short story: payments go through until
// one meets the limit, and that one stays an outline.
//
// These are the shapes, as plain SVG. What moves, and when, is in drawings.ts; the parts it
// moves are the ones named with `data-k`.
import type { LandingContent, Rule } from "./content";
import { BLOCK_T, CLOCK, CLOCK_LIMIT, CLOCK_STOP, DAY, DISCS, GATE, METER, NODE_X, NODE_Y, SRC, STOP_T, along, dayX, meterX, num, routeD } from "./drawings";

export function RuleDiagram({ i, rule, c }: { i: number; rule: Rule; c: LandingContent }) {
  const d = c.dec;
  return (
    <svg className="pz-dg" viewBox="0 0 640 360" data-rule={i} data-dec={d} role="img" aria-label={`${rule.title}. ${rule.verdict}`}>
      <text className="pz-dg__ex" x={600} y={336} textAnchor="end">
        {c.rules.example}
      </text>

      {i === 0 && (
        <>
          <rect data-k="track" className="pz-dg__line" x={DAY.x} y={150} width={DAY.w} height={64} />
          {DAY.pays.map((_, k) => (
            <rect key={k} data-k={`f${k}`} className="pz-dg__fill" y={151} width={0} height={62} />
          ))}
          {DAY.pays.map((v, k) => {
            const from = DAY.pays.slice(0, k).reduce((a, b) => a + b, 0);
            return (
              <text key={k} data-k={`a${k}`} x={dayX(from + v / 2)} y={138} textAnchor="middle">
                {num(v, d)}
              </text>
            );
          })}
          <rect data-k="ask" className="pz-dg__line pz-dg__dash" y={151} width={0} height={62} />
          <text data-k="askT" x={dayX(4.1) + 10} y={138}>
            +{num(DAY.asked, d)}
          </text>
          <rect data-k="limit" className="pz-dg__gold" x={dayX(DAY.limit) - 1.5} y={106} width={3} height={152} />
          <text data-k="capT" x={dayX(DAY.limit)} y={92} textAnchor="middle">
            {rule.cap} · {num(DAY.limit, d)}
          </text>
          <text data-k="count" className="pz-dg__count" x={DAY.x} y={262} />
          <text className="pz-dg__note" x={DAY.x} y={284}>
            {rule.note}
          </text>
        </>
      )}

      {i === 1 && (
        <>
          <line className="pz-dg__line pz-dg__faint" x1={40} y1={GATE.y} x2={600} y2={GATE.y} />
          <line data-k="ch0" className="pz-dg__line" x1={GATE.x} y1={GATE.y - GATE.half} x2={600} y2={GATE.y - GATE.half} />
          <line data-k="ch1" className="pz-dg__line" x1={GATE.x} y1={GATE.y + GATE.half} x2={600} y2={GATE.y + GATE.half} />
          <rect data-k="g0" className="pz-dg__gold" x={GATE.x - 1.5} y={GATE.y - GATE.half - 64} width={3} height={64} />
          <rect data-k="g1" className="pz-dg__gold" x={GATE.x - 1.5} y={GATE.y + GATE.half} width={3} height={64} />
          <text data-k="capT" x={GATE.x} y={GATE.y - GATE.half - 78} textAnchor="middle">
            {rule.cap} · {num(GATE.limit, d)}
          </text>
          {DISCS.map((k, n) => (
            <circle key={n} data-k={`d${n}`} className="pz-dg__fill" cx={60} cy={GATE.y} r={k.r} />
          ))}
          <circle data-k="d3o" className="pz-dg__line pz-dg__dash" cx={DISCS[3].to} cy={GATE.y} r={DISCS[3].r} />
          {DISCS.map((k, n) => (
            <text key={n} data-k={`t${n}`} x={k.to} y={GATE.y + Math.max(k.r, GATE.half) + 24} textAnchor="middle">
              {num(k.label, d)}
            </text>
          ))}
          <text className="pz-dg__note" x={40} y={300}>
            {rule.note}
          </text>
        </>
      )}

      {i === 2 && (
        <>
          {NODE_Y.map((y, n) => (
            <path key={n} data-k={`p${n}`} className={`pz-dg__line${n === 3 ? " pz-dg__dash" : ""}`} d={routeD(y)} />
          ))}
          <circle className="pz-dg__line" cx={SRC.x} cy={SRC.y} r={20} />
          <circle className="pz-dg__fill" cx={SRC.x} cy={SRC.y} r={6} />
          <text x={SRC.x} y={SRC.y + 44} textAnchor="middle">
            {rule.nodes?.[0]}
          </text>
          <text data-k="capT" x={NODE_X - 14} y={26}>
            {rule.cap}
          </text>
          {NODE_Y.map((y, n) => (
            <g key={n}>
              <circle className={`pz-dg__line${n === 3 ? " pz-dg__dash" : ""}`} cx={NODE_X} cy={y} r={14} />
              {n < 3 && <circle data-k={`n${n}`} className="pz-dg__fill" cx={NODE_X} cy={y} r={8} />}
              <text data-k={`l${n}`} className={n < 3 ? "pz-dg__strong" : ""} x={NODE_X + 28} y={y + 4.5}>
                {rule.nodes?.[n + 1]}
              </text>
            </g>
          ))}
          <rect data-k="limit" className="pz-dg__gold" x={along(NODE_Y[3], BLOCK_T)[0] - 1.5} y={along(NODE_Y[3], BLOCK_T)[1] - 26} width={3} height={52} />
          {NODE_Y.map((_, n) => (
            <circle key={n} data-k={`m${n}`} className="pz-dg__fill" r={9} />
          ))}
          <circle data-k="m3o" className="pz-dg__line pz-dg__dash" cx={along(NODE_Y[3], STOP_T)[0]} cy={along(NODE_Y[3], STOP_T)[1]} r={9} />
        </>
      )}

      {i === 3 && (
        <>
          <line className="pz-dg__line pz-dg__faint" x1={40} y1={CLOCK.cy} x2={600} y2={CLOCK.cy} />
          <circle data-k="ring" className="pz-dg__line" cx={CLOCK.cx} cy={CLOCK.cy} r={CLOCK.r} />
          <circle data-k="arc" className="pz-dg__arc" cx={CLOCK.cx} cy={CLOCK.cy} r={CLOCK.r} pathLength={1} transform={`rotate(-90 ${CLOCK.cx} ${CLOCK.cy})`} />
          <rect data-k="limit" className="pz-dg__gold" x={CLOCK_LIMIT - 1.5} y={CLOCK.cy - 118} width={3} height={236} />
          {[0, 1, 2].map((n) => (
            <circle key={n} data-k={`d${n}`} className="pz-dg__fill" cx={60} cy={CLOCK.cy} r={12} />
          ))}
          <circle data-k="d2o" className="pz-dg__line pz-dg__dash" cx={CLOCK_STOP} cy={CLOCK.cy} r={12} />
          <text x={40} y={78}>
            {rule.cap}
          </text>
          <text data-k="clock" className="pz-dg__count" x={40} y={112} />
          <text className="pz-dg__note" x={40} y={134}>
            {rule.note}
          </text>
        </>
      )}

      <text data-k="verdict" className="pz-dg__verdict" x={40} y={336}>
        {rule.verdict}
      </text>
    </svg>
  );
}

/** The refused payment: solid up to what had been paid, an upright where the cap stood, and
 *  only an outline for what was asked — it ran past the line, so none of it went out. */
export function RefusalMeter({ c }: { c: LandingContent }) {
  const m = c.proof.meter;
  return (
    <svg className="pz-dg pz-dg--meter" viewBox="0 0 660 184" role="img" aria-label={`${m.paid} · ${m.cap} · ${m.asked} · ${m.verdict}`}>
      <rect data-k="paid" className="pz-dg__fill" x={METER.x} y={62} width={0} height={58} />
      <rect data-k="ask" className="pz-dg__line pz-dg__dash" x={meterX(METER.paid) + 1} y={63} width={0} height={56} />
      <rect data-k="cap" className="pz-dg__ink" x={meterX(METER.cap) - 1} y={30} width={2} height={122} />
      <text data-k="paidT" x={METER.x} y={50}>
        {m.paid}
      </text>
      <text data-k="capT" x={meterX(METER.cap)} y={20} textAnchor="middle">
        {m.cap}
      </text>
      <text data-k="askT" x={meterX(METER.paid + METER.asked)} y={50} textAnchor="end">
        {m.asked}
      </text>
      <text data-k="sum" x={METER.x} y={150}>
        {m.sum}
      </text>
      <text data-k="v" className="pz-dg__strong" x={METER.x} y={172}>
        {m.verdict}
      </text>
    </svg>
  );
}
