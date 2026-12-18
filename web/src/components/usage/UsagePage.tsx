// The public usage page: every treasury a row, every payment a dot, read from the chain.
//
// It answers the one question a number on a landing page cannot: do people come back. A
// treasury that paid on a second day has its row tinted and its later payments in gold, so
// repeat use is a pattern you see, not a figure you are asked to believe. Each mark is one
// row the indexer read off Stellar mainnet and links to the transaction it came from; if the
// rows cannot be read, the page says so and shows no number at all (lib/usage.ts).
//
// No wallet, no treasury, no stellar-sdk: the page is as light as the landing page it
// belongs to, and borrows that page's top bar and door.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { contractUrl, txUrl } from "../../config";
import { tx, useLang, type Lang } from "../../lib/i18n";
import { CELL_CAP, activeColumns, buildUsage, columnLabel, fetchUsageRows, type Usage, type UsageCell, type UsageMark, type UsageRow } from "../../lib/usage";
import EunomiaMark from "../EunomiaMark";
import { landingContent } from "../prism/content";
import { LangToggle, OpenButton } from "../prism/parts";
import { ACT_ANCHOR } from "../prism/timeline";
import "../prism/prism.css";
import "./usage.css";

type Read = { status: "loading" } | { status: "error" } | { status: "ready"; rows: UsageRow[]; complete: boolean };

/** Past this many columns a cell is too narrow for the full count of marks or a spelled-out
 *  total. */
const ROOMY_COLUMNS = 8;
/** A phone's cell is about five small marks wide: sixteen is three rows and a bit. */
const PHONE_CELL_CAP = 16;
/** The last mark to wait for its turn: 30 steps of 14ms, so the whole arrival is under half
 *  a second however many marks there are. */
const MAX_STAGGER_STEP = 30;

const NARROW = "(max-width: 719px)";

/** The landing page opened at one of its acts, by the scroll position the scene itself jumps to. */
const actHref = (act: 1 | 2 | 3): string => `/?s=${ACT_ANCHOR[act].toFixed(2)}`;

function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(() => typeof window !== "undefined" && window.matchMedia(NARROW).matches);
  useEffect(() => {
    const mq = window.matchMedia(NARROW);
    const on = () => setNarrow(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return narrow;
}

/** The page's own title and description while it is open; the site's own when it is left. */
function usePageMeta(title: string, description: string) {
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const before = { title: document.title, description: meta?.content };
    document.title = title;
    if (meta) meta.content = description;
    return () => {
      document.title = before.title;
      if (meta && before.description !== undefined) meta.content = before.description;
    };
  }, [title, description]);
}

const when = (ms: number, lang: Lang): string =>
  `${new Intl.DateTimeFormat(lang === "tr" ? "tr-TR" : "en-US", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }).format(new Date(ms))} UTC`;

const paymentsText = (n: number): string => tx(`${n} ${n === 1 ? "payment" : "payments"}`, `${n} ödeme`);
const refusalsText = (n: number): string => tx(`${n} refused`, `${n} ret`);
const daysText = (n: number): string => (n === 0 ? "—" : tx(`${n} ${n === 1 ? "day" : "days"}`, `${n} gün`));

function Mark({ m, i, lang }: { m: UsageMark; i: number; lang: Lang }) {
  const refusal = m.kind === "refusal";
  const what = refusal
    ? tx("a payment the contract refused", "kontratın reddettiği ödeme")
    : m.later
      ? tx("a payment, on a later day", "ödeme, sonraki bir günde")
      : tx("a payment", "ödeme");
  const label = `${when(m.at, lang)} · ${what}`;
  const cls = refusal ? "us-no" : `us-dot${m.later ? " is-later" : ""}`;
  const style = { "--i": Math.min(i, MAX_STAGGER_STEP) } as CSSProperties;
  if (!m.txHash) return <i className={cls} style={style} title={label} />;
  return <a className={cls} style={style} href={txUrl(m.txHash)} target="_blank" rel="noreferrer" title={label} aria-label={`${label} — ${tx("open the transaction", "işlemi aç")}`} />;
}

function Cell({ cell, from, lang }: { cell: UsageCell; from: number; lang: Lang }) {
  return (
    <div className="us__cell" role="cell">
      {cell.marks.map((m, k) => (
        <Mark key={`${m.txHash}:${m.at}:${k}`} m={m} i={from + k} lang={lang} />
      ))}
      {cell.more > 0 && <span className="us__more">+{cell.more}</span>}
    </div>
  );
}

/** "13 payments · 1 refused", or just the two figures where a column is too narrow for words. */
function Count({ payments, refusals, tight }: { payments: number; refusals: number; tight: boolean }) {
  if (payments + refusals === 0) return null;
  const full = [payments > 0 ? paymentsText(payments) : "", refusals > 0 ? refusalsText(refusals) : ""].filter(Boolean).join(" · ");
  if (!tight) return <span>{full}</span>;
  return <span title={full}>{refusals > 0 ? `${payments} · ${refusals}` : payments}</span>;
}

function Lanes({ usage, narrow, lang }: { usage: Usage; narrow: boolean; lang: Lang }) {
  // A phone has room only for the columns something happened in; a desk shows the empty days
  // too, because the gap between two visits is part of what the page is showing.
  const shown = narrow ? activeColumns(usage) : usage.columns.map((_, i) => i);
  const tight = shown.length > ROOMY_COLUMNS;
  const style = { "--cols": shown.length } as CSSProperties;
  return (
    <div className="us__scroll">
      <div className={`us__lanes is-in${tight ? " is-tight" : ""}`} role="table" aria-label={tx("Payments by treasury and day", "Kasaya ve güne göre ödemeler")} style={style}>
        <div className="us__row us__row--head" role="row">
          <span role="columnheader">{tx("Treasury", "Kasa")}</span>
          {shown.map((ci, k) => {
            const start = usage.columns[ci].start;
            const full = columnLabel(start, usage.unit, lang);
            // Fourteen days do not have room for fourteen month names: where the columns are
            // tight, a day says its month only when the month is new.
            const before = k > 0 ? usage.columns[shown[k - 1]].start : null;
            const sameMonth = before !== null && new Date(before).getUTCMonth() === new Date(start).getUTCMonth();
            return (
              <span role="columnheader" key={start} title={full}>
                {tight && usage.unit === "day" && sameMonth ? new Date(start).getUTCDate() : full}
              </span>
            );
          })}
          <span role="columnheader" className="pz-sr">
            {tx("Days it paid on", "Ödeme yaptığı gün")}
          </span>
        </div>
        {usage.lanes.map((lane, li) => {
          // each lane starts two steps after the one above; its own marks follow one by one
          const from = shown.reduce<number[]>((acc, _, k) => [...acc, k === 0 ? li * 2 : acc[k - 1] + lane.cells[shown[k - 1]].marks.length], []);
          return (
            <div className={`us__row${lane.returned ? " is-back" : ""}`} role="row" key={lane.treasuryId}>
              <a className="us__id" role="rowheader" href={contractUrl(lane.treasuryId)} target="_blank" rel="noreferrer" title={lane.treasuryId}>
                {lane.short}
                {lane.team && <em className="pz-tag">{tx("team", "ekip")}</em>}
              </a>
              {shown.map((ci, k) => (
                <Cell key={ci} cell={lane.cells[ci]} from={from[k]} lang={lang} />
              ))}
              <span className="us__days" role="cell">
                {daysText(lane.days)}
              </span>
            </div>
          );
        })}
        {usage.rest && (
          <div className="us__row us__row--rest" role="row">
            <span className="us__id" role="rowheader">
              {tx(`and ${usage.rest.treasuries} more`, `ve ${usage.rest.treasuries} kasa daha`)}
            </span>
            {shown.map((ci) => (
              <div className="us__cell" role="cell" key={ci}>
                <Count payments={usage.rest!.cells[ci].payments} refusals={usage.rest!.cells[ci].refusals} tight={tight || narrow} />
              </div>
            ))}
            <span className="us__days" role="cell" />
          </div>
        )}
        <div className="us__row us__row--tot" role="row">
          <span className="us__id" role="rowheader">
            {tight ? tx("payments · refused", "ödeme · ret") : tx("total", "toplam")}
          </span>
          {shown.map((ci) => (
            <div className="us__cell" role="cell" key={ci}>
              <Count payments={usage.columns[ci].payments} refusals={usage.columns[ci].refusals} tight={tight} />
            </div>
          ))}
          <span className="us__days" role="cell" />
        </div>
      </div>
    </div>
  );
}

function Waiting() {
  const widths = [64, 38, 52, 30, 46, 24];
  return (
    <div className="us__lanes" style={{ "--cols": 3 } as CSSProperties} aria-busy="true" aria-label={tx("Reading the chain's record", "Zincirdeki kayıt okunuyor")}>
      <div className="us__row us__row--head" />
      {widths.map((w, i) => (
        <div className="us__row us__row--skel" key={i}>
          <span className="us__id us__skel" />
          <div className="us__cell" />
          <div className="us__cell">
            <span className="us__skel" style={{ width: `${w}%` }} />
          </div>
          <div className="us__cell">{i % 2 === 0 && <span className="us__skel" style={{ width: `${w / 2}%` }} />}</div>
          <span className="us__days us__skel" />
        </div>
      ))}
    </div>
  );
}

export default function UsagePage({ onEnter, onHome }: { onEnter: () => void; onHome: () => void }) {
  const lang = useLang();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the content is rebuilt when the language changes
  const c = useMemo(() => landingContent(), [lang]);
  const narrow = useNarrow();
  const [read, setRead] = useState<Read>({ status: "loading" });

  const load = useCallback(() => {
    let live = true;
    void fetchUsageRows().then((r) => {
      if (live) setRead(r.ok ? { status: "ready", rows: r.rows, complete: r.complete } : { status: "error" });
    });
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => load(), [load]);
  const retry = () => {
    setRead({ status: "loading" });
    load();
  };

  const rows = read.status === "ready" ? read.rows : null;
  // How many marks a cell draws before "+N" follows its width: a desk's cell holds the full
  // count until the columns outnumber the room, a phone's holds two thirds of it.
  const usage = useMemo(() => {
    if (!rows) return null;
    const wide = buildUsage(rows);
    if (narrow) return buildUsage(rows, { cellCap: PHONE_CELL_CAP });
    return wide.columns.length > ROOMY_COLUMNS ? buildUsage(rows, { cellCap: CELL_CAP / 2 }) : wide;
  }, [rows, narrow]);
  const empty = usage !== null && usage.payments + usage.refusals === 0;

  usePageMeta(
    tx("Usage — Eunomia", "Kullanım — Eunomia"),
    tx(
      "Every treasury a row, every payment a dot: Eunomia's use on Stellar mainnet, counted from the chain's own transactions.",
      "Her satır bir kasa, her nokta bir ödeme: Eunomia'nın Stellar mainnet'teki kullanımı, zincirdeki işlemlerden sayılır.",
    ),
  );

  const unitNote =
    usage?.unit === "week"
      ? tx(" Each column is a week, from its Monday.", " Her sütun bir hafta, pazartesiden başlar.")
      : usage?.unit === "month"
        ? tx(" Each column is a month.", " Her sütun bir ay.")
        : "";

  return (
    <div className="us">
      <header className="us__top">
        <a
          className="pz__brand"
          href="/"
          aria-label="Eunomia"
          onClick={(e) => {
            // a plain click stays in the page; a new tab or a query left in the address goes the long way
            if (e.metaKey || e.ctrlKey || e.shiftKey || window.location.search) return;
            e.preventDefault();
            onHome();
          }}
        >
          <EunomiaMark size={26} variant="short" className="us__mark-short" />
          <EunomiaMark size={26} className="us__mark-full" />
          Eunomia
        </a>
        <nav className="pz__nav" aria-label={tx("Sections", "Bölümler")}>
          {/* the landing page is one long scroll; `?s=` is its own way of opening at a moment of it */}
          <a href={actHref(1)}>{c.nav.services}</a>
          <a href={actHref(2)}>{c.nav.rules}</a>
          <a href={actHref(3)}>{c.nav.proof}</a>
          <a className="is-here" href="#usage" aria-current="page">
            {c.nav.usage}
          </a>
          <a href={c.docs.home}>{c.nav.docs}</a>
        </nav>
        <div className="pz__top-end">
          <LangToggle />
          <OpenButton c={c} onEnter={onEnter} className="pz-btn pz-btn--gold pz-btn--sm" />
        </div>
      </header>

      <main className="us__body">
        <div className="us__head">
          <div className="pz__eyebrow pz-mono">
            <span className="pz__num">07</span>
            {tx("Usage · mainnet", "Kullanım · mainnet")}
          </div>
          <h1 className="us__h">{tx("Each row is a treasury. Each dot is a payment.", "Her satır bir kasa. Her nokta bir ödeme.")}</h1>
          <p className="us__p">
            {tx(
              "The dots are counted from transactions on Stellar. Touch a dot and its transaction opens.",
              "Noktalar Stellar'daki işlemlerden sayılır. Bir noktaya dokununca işlem açılır.",
            )}
            {unitNote}
          </p>
        </div>

        <ul className="us__legend">
          <li>
            <i className="us-dot" />
            {tx("a payment (treasury to agent, or agent to a service)", "ödeme (kasadan ajana ya da ajandan servise)")}
          </li>
          <li>
            <i className="us-no" />
            {tx("a payment the contract refused", "kontratın reddettiği ödeme")}
          </li>
          <li>
            <i className="us-dot is-later" />
            {tx("a payment by a treasury that came back on another day", "başka bir günde geri gelen kasanın ödemesi")}
          </li>
        </ul>

        <div className="us__right">
          {read.status === "loading" && <Waiting />}
          {read.status === "error" && (
            <div className="us__note" role="alert">
              <h2>{tx("The numbers could not be read right now.", "Sayılar şu an okunamadı.")}</h2>
              <p>
                {tx(
                  "The record is on the chain and is not going anywhere; what failed is our reading of it. Nothing is shown rather than something out of date.",
                  "Kayıtlar zincirde duruyor; aksayan, bizim onları okumamız. Eski bir sayı göstermektense hiçbir şey göstermiyoruz.",
                )}
              </p>
              <button className="pz-btn pz-btn--line pz-btn--sm" onClick={retry} type="button">
                {tx("Read again", "Yeniden oku")}
              </button>
            </div>
          )}
          {usage && empty && (
            <div className="us__note">
              <h2>{tx("No payment to count yet.", "Henüz sayılacak bir ödeme yok.")}</h2>
              <p>{tx("The first payment written to the chain becomes the first dot here.", "Zincire yazılan ilk ödeme buradaki ilk nokta olur.")}</p>
            </div>
          )}
          {usage && !empty && (
            <>
              <Lanes usage={usage} narrow={narrow} lang={lang} />
              <p className="us__foot pz-mono">
                {usage.lastAt !== null &&
                  tx(`Latest transaction read from the chain: ${when(usage.lastAt, lang)}.`, `Zincirden okunan son işlem: ${when(usage.lastAt, lang)}.`)}{" "}
                {tx("The chain is read every fifteen minutes.", "Zincir on beş dakikada bir okunur.")}
                {read.status === "ready" && !read.complete && tx(" Only the newest 20,000 records are drawn.", " Yalnız en yeni 20.000 kayıt çizildi.")}
              </p>
            </>
          )}
        </div>

        {read.status === "loading" && (
          <div className="us__big" aria-hidden="true">
            <span className="us__skel" />
          </div>
        )}
        {usage && !empty && (
          <div className="us__big is-in">
            <strong>
              {usage.returned}
              <small> / {usage.treasuries}</small>
            </strong>
            <p>
              {tx(
                usage.returned === 1 ? "treasury paid on more than one day." : "treasuries paid on more than one day.",
                "kasa birden fazla günde ödeme yaptı.",
              )}
            </p>
          </div>
        )}
      </main>
    </div>
  );
}
