// The landing page without the scene: the same six acts, the same words and facts, as an
// ordinary page that scrolls. For phones, for reduced motion, for a browser with no WebGL 2.
import { useMemo } from "react";
import { useLang } from "../../lib/i18n";
import EunomiaMark from "../EunomiaMark";
import { landingContent, type LandingContent, type Rule } from "./content";
import { RefusalMeter, RuleDiagram } from "./diagrams";
import { drawMeter, drawRule, usePlayOnView } from "./drawings";
import { FooterLinks, GuideList, LangToggle, OpenButton, ProofNote, Shelves } from "./parts";
import "./prism.css";

const pad2 = (n: number) => String(n).padStart(2, "0");

function RuleBlock({ i, rule, c, lang }: { i: number; rule: Rule; c: LandingContent; lang: string }) {
  const draw = usePlayOnView(drawRule, lang);
  return (
    <div className="pzs__rule">
      <div>
        <span className="pzs__word">
          {pad2(i + 1)} · {rule.word}
        </span>
        <h3>{rule.title}</h3>
        <p>{rule.body}</p>
      </div>
      <div ref={draw}>
        <RuleDiagram i={i} rule={rule} c={c} />
      </div>
    </div>
  );
}

function Meter({ c, lang }: { c: LandingContent; lang: string }) {
  const draw = usePlayOnView(drawMeter, lang);
  return (
    <div className="pz-sheet__meter" ref={draw}>
      <RefusalMeter c={c} />
      <div className="pz-stamp" aria-hidden="true">
        {c.proof.stamp}
      </div>
    </div>
  );
}

export default function PrismStatic({ onEnter }: { onEnter: () => void }) {
  const lang = useLang();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the content is rebuilt when the language changes
  const c = useMemo(() => landingContent(), [lang]);

  return (
    <div className="pzs">
      <header className="pzs__top">
        <span className="pz__brand">
          <EunomiaMark size={26} variant="short" className="pzs__mark-short" />
          <EunomiaMark size={26} className="pzs__mark-full" />
          Eunomia
        </span>
        <div className="pz__top-end">
          <LangToggle />
          <OpenButton c={c} onEnter={onEnter} className="pz-btn pz-btn--gold pz-btn--sm" />
        </div>
      </header>

      <section className="pzs__act pzs__hero">
        <div className="pz__badges">
          <span className="pz-badge pz-badge--live">
            <i />
            {c.hero.live}
          </span>
          <span className="pz-badge">{c.hero.cap}</span>
        </div>
        <h1>
          {c.hero.sentence.map((line) => (
            <span key={line}>{line} </span>
          ))}
        </h1>
        <p className="pz__lede">{c.hero.lede}</p>
        <div className="pz__actions">
          <OpenButton c={c} onEnter={onEnter} />
          <a className="pz-btn pz-btn--line" href={c.docs.home}>
            {c.hero.docs}
          </a>
        </div>
        <div className="pzs__mark" aria-hidden="true">
          <EunomiaMark size={150} />
        </div>
        <div className="pz__eyebrow pz-mono" style={{ marginTop: 36 }}>
          {c.hero.guide}
        </div>
        <GuideList c={c} />
      </section>

      <section className="pzs__act">
        <div className="pz__eyebrow pz-mono">
          <span className="pz__num">02</span>
          {c.services.eyebrow}
        </div>
        <h2>{c.services.claim.join(" ")}</h2>
        <p className="pzs__sub">{c.services.claimSub}</p>
        <div className="pzs__cards">
          {c.services.cards.map((card, i) => (
            <div className="pzs__card" key={card.route}>
              <span className="pz-mono">
                <span>
                  {pad2(i + 1)} / {pad2(c.services.cards.length)} · {card.route}
                </span>
                <em className={`pz-tag${card.paid ? " is-paid" : ""}`}>{card.paid ? c.services.tagPaid : c.services.tagListed}</em>
              </span>
              <b>
                {card.price}
                <small>USDC · {c.services.perCall}</small>
              </b>
              <strong>{card.name}</strong>
            </div>
          ))}
        </div>
        <p className="pzs__note pz-mono">
          <b>{c.services.count}</b>
          {c.services.legend} {c.services.source}
        </p>
      </section>

      <section className="pzs__act">
        <div className="pz__eyebrow pz-mono">
          <span className="pz__num">03</span>
          {c.rules.eyebrow}
        </div>
        {c.rules.items.map((r, i) => (
          <RuleBlock key={i} i={i} rule={r} c={c} lang={lang} />
        ))}
      </section>

      <section className="pzs__act pzs__act--ivory">
        <div className="pz-sheet">
          <i className="pz-sheet__c" />
          <i className="pz-sheet__c" />
          <i className="pz-sheet__c" />
          <i className="pz-sheet__c" />
          <div className="pz-sheet__top">
            <div>
              <div className="pz__eyebrow pz-mono">
                <span className="pz__num">04</span>
                {c.proof.eyebrow}
              </div>
              <h2>
                {c.proof.headline.map((line, i) => (
                  <span className="pz__lbl" key={i}>
                    {line}
                  </span>
                ))}
              </h2>
              <p className="pz-sheet__body">{c.proof.refused.body}</p>
            </div>
            <div className="pz-sheet__draw">
              <div className="pz-sheet__rec pz-mono">
                <span>{c.proof.record}</span>
                <a href={c.proof.refused.link.href} target="_blank" rel="noreferrer">
                  tx {c.proof.refused.link.text} ↗
                </a>
              </div>
              <Meter c={c} lang={lang} />
            </div>
          </div>
          <div className="pz-sheet__notes">
            {c.proof.notes.map((r, i) => (
              <div className="pz-sheet__note" key={i}>
                <ProofNote row={r} />
              </div>
            ))}
          </div>
        </div>

        <div className="pzs__next">
          <div className="pz__eyebrow pz-mono">
            <span className="pz__num">05</span>
            {c.next.eyebrow}
          </div>
          <h2>{c.next.title}</h2>
          <p className="pz__next-lede">{c.next.lede}</p>
          <Shelves c={c} />
          <p className="pz__next-note">{c.next.note}</p>
        </div>
      </section>

      <section className="pzs__act pzs__call">
        <h2>{c.call.title}</h2>
        <p className="pz__lede">{c.call.lede}</p>
        <div className="pz__actions">
          <OpenButton c={c} onEnter={onEnter} />
          <a className="pz-btn pz-btn--line" href={c.docs.home}>
            {c.call.docs}
          </a>
        </div>
        <FooterLinks c={c} />
      </section>
    </div>
  );
}
