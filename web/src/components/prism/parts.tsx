// The pieces both layouts of the landing page share — the moving one (PrismStage) and the
// still one (PrismStatic): the door into the app, the four steps, the command an owner runs,
// the proof's notes, the shelves, the footer.
import { useEffect, useState } from "react";
import { EXPLORER, LISTED_CONTRACTS } from "../../config";
import { getLang, setLang, useLang } from "../../lib/i18n";
import { MCP_CLIENTS, MCP_VERSION, initCommand, type McpClientId } from "../../lib/mcpClients";
import { useWalletAddress } from "../../lib/useWalletAddress";
import EunomiaMark from "../EunomiaMark";
import type { LandingContent, ProofRow } from "./content";

const pad2 = (n: number) => String(n).padStart(2, "0");

/** The one door into the app. Which wallet, a passkey or a new treasury is decided inside —
 *  the landing page used to ask all of that up front, with four buttons. */
export function OpenButton({ c, onEnter, className = "pz-btn pz-btn--gold" }: { c: LandingContent; onEnter: () => void; className?: string }) {
  const address = useWalletAddress();
  return (
    <button className={className} onClick={onEnter} type="button">
      {address ? c.nav.openConnected : c.nav.open}
      <span aria-hidden="true">→</span>
    </button>
  );
}

export function LangToggle() {
  const lang = useLang();
  return (
    <span className="pz-lang" role="group" aria-label="Language">
      {(["tr", "en"] as const).map((l) => (
        <button key={l} className={lang === l ? "is-on" : ""} aria-pressed={lang === l} onClick={() => setLang(l)} type="button">
          {l.toUpperCase()}
        </button>
      ))}
    </span>
  );
}

/** The command that connects an agent. The program is chosen inside the command itself — the
 *  one word of it that differs. The treasury's address is a gap on purpose: it exists only
 *  once a treasury is open, and the Agent page fills it in. */
export function CommandBox({ c }: { c: LandingContent }) {
  const [client, setClient] = useState<McpClientId>("claude-code");
  const [copied, setCopied] = useState(false);
  const picked = MCP_CLIENTS.find((k) => k.id === client);
  const copy = () => {
    void navigator.clipboard?.writeText(initCommand(getLang() === "tr" ? "<KASA_ADRESI>" : "<TREASURY_ID>", client));
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };
  return (
    <div className="pz-cmd">
      <div className="pz-cmd__line">
        <code>
          <i>$</i> npx -y eunomia-mcp@{MCP_VERSION} init --treasury <b>{c.hero.treasuryGap}</b> --client{" "}
          <span className="pz-cmd__pick">
            <select name="client" value={client} onChange={(e) => setClient(e.target.value as McpClientId)} aria-label={c.hero.client}>
              {MCP_CLIENTS.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.id}
                </option>
              ))}
            </select>
          </span>
        </code>
        <button className="pz-cmd__copy" onClick={copy} type="button">
          {copied ? c.hero.copied : c.hero.copy}
        </button>
      </div>
      <div className="pz-cmd__note">
        <b>{picked?.label}</b>
        {picked && "also" in picked ? ` · ${c.hero.alsoSets}: ${picked.also}` : ""}
        {picked && "local" in picked ? ` · ${c.hero.localModel}: ${picked.local}` : ""} — {c.hero.commandNote}
      </div>
    </div>
  );
}

/** The four steps from nothing to an agent that pays. The moving page shows one at a time
 *  and walks through them until the reader takes over; the strip underneath is always the
 *  whole path. */
export function GuideFlow({ c }: { c: LandingContent }) {
  const steps = c.hero.steps;
  const [step, setStep] = useState(0);
  const [auto, setAuto] = useState(true);
  useEffect(() => {
    if (!auto) return;
    const id = window.setInterval(() => setStep((s) => (s + 1) % steps.length), 6000);
    return () => window.clearInterval(id);
  }, [auto, steps.length]);
  const pick = (i: number) => {
    setAuto(false);
    setStep(i);
  };
  const now = steps[step];
  return (
    <>
      <div className="pz-guide__pane" onPointerEnter={() => setAuto(false)} onFocus={() => setAuto(false)}>
        <div className="pz__eyebrow pz-mono">
          {c.hero.guide}
          <span>
            {pad2(step + 1)} / {pad2(steps.length)}
          </span>
        </div>
        {/* keyed by step: the text comes in again each time the step changes */}
        <div className="pz-guide__body" key={step}>
          <h3>{now.title}</h3>
          {now.quote && <div className="pz-guide__quote pz-mono">“{now.quote}”</div>}
          <p>{now.body}</p>
          {step === 2 && <CommandBox c={c} />}
        </div>
      </div>
      <ol className="pz-guide__steps">
        {steps.map((s, i) => (
          <li key={i}>
            <button className={i === step ? "is-on" : i < step ? "is-done" : ""} onClick={() => pick(i)} aria-current={i === step ? "step" : undefined} type="button">
              <i className={auto ? "is-auto" : ""} />
              <span className="pz-mono">{pad2(i + 1)}</span>
              {s.title}
            </button>
          </li>
        ))}
      </ol>
    </>
  );
}

/** The same four steps, all open — the still page. */
export function GuideList({ c }: { c: LandingContent }) {
  return (
    <ol className="pzs__steps">
      {c.hero.steps.map((s, i) => (
        <li key={i}>
          <span className="pz-mono">{pad2(i + 1)}</span>
          <div>
            <h3>{s.title}</h3>
            {s.quote && <div className="pz-guide__quote pz-mono">“{s.quote}”</div>}
            <p>{s.body}</p>
            {i === 2 && <CommandBox c={c} />}
          </div>
        </li>
      ))}
    </ol>
  );
}

export function ProofNote({ row }: { row: ProofRow }) {
  return (
    <>
      <span className="pz-mono">{row.label}</span>
      <p>{row.body}</p>
      <a href={row.link.href} target="_blank" rel="noreferrer">
        {row.link.text} ↗
      </a>
    </>
  );
}

/** What is next, as shelves: a category and a few of the names on it. Names only. */
export function Shelves({ c }: { c: LandingContent }) {
  return (
    <div className="pz-shelves">
      {c.next.shelves.map((s, i) => (
        <div className="pz-shelf" data-el="shelf" key={i}>
          <span className="pz-mono">
            {pad2(i + 1)} · {s.cat}
          </span>
          <ul>
            {s.brands.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export function FooterLinks({ c }: { c: LandingContent }) {
  return (
    <footer className="pz-foot">
      <div className="pz-foot__brand">
        <span className="pz-foot__name">
          <EunomiaMark size={26} />
          Eunomia
        </span>
        <p>{c.call.tag}</p>
      </div>
      <div className="pz-foot__cols">
        <div>
          <span className="pz-foot__h">{c.call.product}</span>
          <a href={c.docs.home}>{c.nav.docs}</a>
          <a href="#usage">{c.nav.usage}</a>
          <a href={c.docs.connect}>{c.hero.steps[2].title}</a>
          <a href={c.docs.contracts}>{c.proof.contract}</a>
        </div>
        <div>
          <span className="pz-foot__h">{c.call.resources}</span>
          <a href={c.links.repo} target="_blank" rel="noreferrer">GitHub ↗</a>
          <a href={c.links.security} target="_blank" rel="noreferrer">Security ↗</a>
          <a href={c.links.changelog} target="_blank" rel="noreferrer">Changelog ↗</a>
        </div>
        <div>
          <span className="pz-foot__h">{c.call.onChain}</span>
          {LISTED_CONTRACTS.map((k) => (
            <a key={k.id} href={`${EXPLORER}/contract/${k.id}`} target="_blank" rel="noreferrer" title={k.id}>
              {k.label} ↗
            </a>
          ))}
        </div>
      </div>
      <div className="pz-foot__line">
        <span>{c.call.line}</span>
        <span>{c.call.by}</span>
      </div>
    </footer>
  );
}
