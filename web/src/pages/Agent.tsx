// The agents: hand the treasury to an autonomous agent on a time-bound, spend-capped key the
// agent holds itself. Whoever may spend is the one contrasting panel on this page — on a v4
// treasury the single Leash with its live cap, countdown and revoke; on a v5 treasury the
// roster, one row per agent with a budget of its own. Below it the page connects an agent: a
// command for the agent's machine, the key it prints, and one button that does everything the
// key needs. The single-spender rule of v4 lives in the provider.
import { useEffect, useMemo, useRef, useState } from "react";
import BudgetRequestCard from "../components/BudgetRequestCard";
import AgentRoster from "../components/agents/AgentRoster";
import { EXPLORER, fmtXlm, shortAddr } from "../config";
import { rosterRows } from "../lib/agentRoster";
import { CATALOG_PAYEES, stepLabel, type SetupStep } from "../lib/agentSetup";
import { countdown } from "../lib/countdown";
import { docsUrl, tx, useLang } from "../lib/i18n";
import { MCP_CLIENTS, initCommand, type McpClientId } from "../lib/mcpClients";
import { MAX_AGENTS } from "../lib/treasuryV5";
import { useNow } from "../lib/useNow";
import { useTreasury } from "../state/useTreasury";


const STEP_MARK: Record<SetupStep["status"], string> = { todo: "○", signing: "…", done: "✓", failed: "✕", manual: "!" };

export default function Agent() {
  useLang();
  const t = useTreasury();
  const [cap, setCap] = useState("25");
  // A month, not a day: an agent that worked today should still work tomorrow without the
  // owner signing again. The cap and the treasury's own limits are what bound it.
  const [hours, setHours] = useState("720");
  const [agentKey, setAgentKey] = useState("");
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState(false);
  const [client, setClient] = useState<McpClientId | "other">("claude-code");
  const [catalog, setCatalog] = useState(true);
  const [steps, setSteps] = useState<SetupStep[]>([]);
  // A budget request link (eunomia-mcp request_budget) lands here with its fields in the query.
  const [hasRequest, setHasRequest] = useState(() => new URLSearchParams(window.location.search).has("sig"));
  // v5: with agents already listed, the form to connect one more stays folded until asked for.
  const [adding, setAdding] = useState(false);
  // …and the same form renews a budget: the agent whose row asked for it.
  const [renewing, setRenewing] = useState<string | null>(null);
  const formRef = useRef<HTMLElement>(null);

  const picked = client === "other" ? null : MCP_CLIENTS.find((c) => c.id === client);
  const command_ = initCommand(t.treasuryId ?? "<treasury id>", client === "other" ? undefined : client);
  const copyInit = () => {
    void navigator.clipboard?.writeText(command_);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const five = t.v5;
  const session = t.lifecycle?.session ?? null;
  const active = t.sessionActive && session;
  const now = useNow(!!active || (!!five && five.agents.length > 0));
  // The roster is recounted when the minute turns, not every second: a budget's state changes
  // on that scale, and the rows read their own countdown from `now`.
  const minute = Math.floor(now / 60_000);
  const roster = useMemo(() => (five ? rosterRows(five, minute * 60) : []), [five, minute]);

  // Auto-refresh once the session lapses so the UI flips itself. Once per expiry: the clock
  // keeps ticking while the read is in flight, and every tick used to start another one.
  const refreshedFor = useRef<bigint | null>(null);
  const { refresh } = t;
  useEffect(() => {
    if (!active || !session) return;
    if (refreshedFor.current === session.valid_until) return;
    if (Number(session.valid_until) * 1000 < now) {
      refreshedFor.current = session.valid_until;
      void refresh({ markLoading: false });
    }
  }, [active, session, now, refresh]);

  const doConnect = async () => {
    setErr("");
    const res = await t.connectAgent(cap, hours, agentKey, { catalog }, setSteps);
    if (!res.ok) {
      setErr(res.msg);
      return;
    }
    if (five) {
      // The new row says the rest; the form goes back to being folded and empty.
      setAdding(false);
      setRenewing(null);
      setAgentKey("");
      setSteps([]);
    }
  };

  const openForm = (agent: string | null) => {
    setErr("");
    setSteps([]);
    setRenewing(agent);
    setAgentKey(agent ?? "");
    setAdding(true);
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };
  const closeForm = () => {
    setAdding(false);
    setRenewing(null);
    setAgentKey("");
    setErr("");
    setSteps([]);
  };

  if (t.legacy) {
    return (
      <div className="page">
        <div className="page__main">
          <section className="panel panel--pad">
            <div className="eyebrow">Leash</div>
            <div className="panel__note">
              {tx(
                "This is an early treasury — Leash sessions arrived later. Create a fresh treasury from the switcher to use the agent features; your funds are safe, and Settings shows the exit path.",
                "Bu eski bir kasa — ajan yetkisi sonradan geldi. Ajan özellikleri için üstteki menüden yeni bir kasa aç; paran güvende, çıkış yolu Ayarlar'da.",
              )}
            </div>
          </section>
        </div>
      </div>
    );
  }

  const left = session ? (session.limit > session.spent ? session.limit - session.spent : 0n) : 0n;
  const taskPayees = t.lifecycle?.v4?.sessionPayees ?? [];
  const pct = session && session.limit > 0n ? Math.min(100, Number((session.spent * 10000n) / session.limit) / 100) : 0;

  const command = (
    <>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }} role="group" aria-label={tx("Your AI client", "Kullandığın program")}>
        {MCP_CLIENTS.map((c) => (
          <button
            key={c.id}
            className={`chip${client === c.id ? " is-on" : ""}`}
            onClick={() => setClient(c.id)}
            aria-pressed={client === c.id}
            type="button"
          >
            {c.label}
          </button>
        ))}
        {/* Anything else that speaks MCP: the command prints the entry to paste. */}
        <button className={`chip${client === "other" ? " is-on" : ""}`} onClick={() => setClient("other")} aria-pressed={client === "other"} type="button">
          {tx("Another", "Başka")}
        </button>
      </div>
      {picked && "also" in picked && (
        <div className="panel__note" style={{ marginTop: 6 }}>
          {tx(`This choice also sets up: ${picked.also}.`, `Bu seçim şunu da kurar: ${picked.also}.`)}
        </div>
      )}
      {picked && "local" in picked && (
        <div className="panel__note" style={{ marginTop: 6 }}>
          {tx(`For a local or open-source model (${picked.local}): run it through opencode.`, `Yerel ya da açık kaynak model (${picked.local}) kullanıyorsan: opencode üzerinden çalıştır.`)}
        </div>
      )}
      {client === "other" && (
        <div className="panel__note" style={{ marginTop: 6 }}>
          {tx(
            "Any program that speaks MCP works. The command prints a block to paste into its settings; for Zed or Goose, see the docs.",
            "MCP konuşan her program olur. Komut, o programın ayarına yapıştıracağın bir blok yazdırır; Zed ve Goose için dokümana bak.",
          )}{" "}
          <a className="linkbtn" href={docsUrl("connect-your-agent")} target="_blank" rel="noreferrer">
            {tx("docs", "doküman")} ↗
          </a>
        </div>
      )}
      {/* The whole command, with this treasury's id and the client in it: `init` refuses to
          run without an id, and it sets the client up by itself only when told which one. */}
      <span className="code" style={{ marginTop: 6 }}>{command_}</span>
      <div>
        <button className="linkbtn" onClick={copyInit} type="button" aria-live="polite">
          {copied ? tx("copied", "kopyalandı") : tx("copy command", "komutu kopyala")}
        </button>
      </div>
    </>
  );

  // What the owner sets for the agent, and the one button. Shared by the three shapes of the
  // form: a first agent, one more agent, and a budget renewed.
  const budgetFields = (
    <>
      <div className="two">
        <label className="lab">
          <span className="eyebrow">{tx(`At most (${t.tokenCode})`, `En fazla (${t.tokenCode})`)}</span>
          <input className="field field--mono" inputMode="decimal" aria-label={tx(`Session spending cap in ${t.tokenCode}`, `Harcama tavanı (${t.tokenCode})`)} value={cap} onChange={(e) => setCap(e.target.value)} />
        </label>
        <label className="lab">
          <span className="eyebrow">{tx("Hours (720 = 30 days)", "Saat (720 = 30 gün)")}</span>
          <input className="field field--mono" inputMode="decimal" aria-label={tx("Session duration in hours", "Yetki süresi (saat)")} value={hours} onChange={(e) => setHours(e.target.value)} />
        </label>
      </div>
      <label style={{ display: "flex", gap: 8, alignItems: "flex-start", fontSize: 13.5, cursor: "pointer" }}>
        <input type="checkbox" checked={catalog} onChange={(e) => setCatalog(e.target.checked)} style={{ marginTop: 3 }} />
        <span>
          {tx(
            "Let it buy from the service catalog (web reading, search, images, Stellar data).",
            "Servis kataloğundan alışveriş yapabilsin (sayfa okuma, arama, görsel, Stellar verisi).",
          )}
          <span className="panel__note" style={{ display: "block" }}>
            {tx(
              `Approves the catalog's ${CATALOG_PAYEES.length} settlement addresses as payees: ${CATALOG_PAYEES.map((c) => shortAddr(c.address)).join(", ")}. Remove them on Payments any time.`,
              `Kataloğun ${CATALOG_PAYEES.length} ödeme adresini alıcı olarak onaylar: ${CATALOG_PAYEES.map((c) => shortAddr(c.address)).join(", ")}. Ödemeler sayfasından istediğin an çıkarırsın.`,
            )}
          </span>
        </span>
      </label>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
        <button className="btn btn--gold" onClick={() => void doConnect()} disabled={!!t.busy} type="button">
          {t.busy === "session"
            ? tx("Connecting…", "Bağlanıyor…")
            : renewing
              ? tx("Renew the budget", "Bütçeyi yenile")
              : tx("Connect agent", "Ajanı bağla")}
        </button>
        {five && roster.length > 0 && (
          <button className="linkbtn" onClick={closeForm} disabled={!!t.busy} type="button">
            {tx("cancel", "vazgeç")}
          </button>
        )}
      </div>
      <div className="panel__note">
        {tx(
          "Your wallet asks you to sign a few times in a row — once for each line that appears below. The agent's secret never leaves its machine.",
          "Cüzdanın art arda birkaç imza ister — aşağıda çıkan her satır için bir tane. Ajanın gizli anahtarı kendi bilgisayarından çıkmaz.",
        )}
      </div>
      {steps.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }} aria-live="polite">
          {steps.map((s) => (
            <div
              key={s.id}
              style={{
                display: "flex",
                gap: 8,
                fontSize: 13.5,
                color: s.status === "failed" ? "var(--red)" : s.status === "todo" ? "var(--ink-2)" : "var(--ink)",
              }}
            >
              <span className="num" style={{ width: 14, flex: "none", textAlign: "center" }}>{STEP_MARK[s.status]}</span>
              <span>
                {stepLabel(s)}
                {s.status === "signing" ? tx(" — waiting for your signature", " — imzan bekleniyor") : ""}
              </span>
            </div>
          ))}
        </div>
      )}
      {err && <div className="err">{err}</div>}
    </>
  );

  const connectForm = (
    <section className="panel panel--pad" ref={formRef}>
      <div className="eyebrow">{tx("Agent", "Ajan")}</div>
      <div className="panel__title">
        {five && roster.length > 0 ? tx("Connect another agent.", "Bir ajan daha bağla.") : tx("Connect your agent.", "Ajanını bağla.")}
      </div>
      <div className="panel__note">
        {five && roster.length > 0
          ? tx(
              "It gets a key and a budget of its own. The agents you already connected keep theirs: one spending does not use up another's.",
              "Kendi anahtarını ve kendi bütçesini alır. Bağlı ajanlarınki yerinde kalır: birinin harcaması ötekinin bütçesinden düşmez.",
            )
          : tx(
              "Three things: run one command, paste what it prints, press one button. After that the agent pays on its own — no popups — and every payment is still checked against your rules. Revoke any time.",
              "Üç iş: bir komut çalıştır, yazdığını yapıştır, bir düğmeye bas. Sonrasında ajan kendisi öder — onay penceresi yok — ve her ödeme yine kurallarından geçer. İstediğin an iptal edersin.",
            )}
      </div>

      <div className="steps" style={{ marginTop: 6 }}>
        <div className="step">
          <span className="step__n">1</span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13.5, marginBottom: 6 }}>
              {tx(
                "Pick your AI client. Then open a terminal on that computer (on Windows: Start → PowerShell), paste this and press Enter. Not in the chat window — in the terminal.",
                "Kullandığın programı seç. Sonra o bilgisayarda terminali aç (Windows'ta: Başlat → PowerShell), bunu yapıştır ve Enter'a bas. Sohbet penceresine değil — terminale.",
              )}
            </div>
            {command}
            <div className="panel__note" style={{ marginTop: 6 }}>
              {tx(
                "It needs Node.js (nodejs.org). If you chose Claude Desktop, quit it completely first — it overwrites its settings when it closes.",
                "Node.js gerekir (nodejs.org). Claude Desktop'ı seçtiysen önce onu tamamen kapat — kapanırken ayarlarının üstüne yazıyor.",
              )}
            </div>
          </div>
        </div>
        <div className="step">
          <span className="step__n">2</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <label className="lab">
              <span style={{ fontSize: 13.5 }}>
                {tx("Paste the agent public key the command printed.", "Komutun yazdığı “Agent public key” adresini yapıştır.")}
              </span>
              <input
                className="field field--mono"
                aria-label={tx("Agent public key", "Ajan adresi")}
                placeholder={tx("G… — the line that starts with “Agent public key”", "G… — “Agent public key” ile başlayan satır")}
                spellCheck={false}
                value={agentKey}
                onChange={(e) => setAgentKey(e.target.value)}
              />
            </label>
          </div>
        </div>
        <div className="step">
          <span className="step__n">3</span>
          <div style={{ minWidth: 0, flex: 1, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ fontSize: 13.5 }}>
              {tx("Set how much it may spend and for how long, then connect it.", "Ne kadar ve ne süreyle harcayabileceğini belirle, sonra bağla.")}
            </div>
            {budgetFields}
          </div>
        </div>
      </div>
    </section>
  );

  // Renewing needs no command and no key: the agent has both. Two numbers and one signature.
  const renewForm = renewing && (
    <section className="panel panel--pad" ref={formRef}>
      <div className="eyebrow">{tx("Renew a budget", "Bütçe yenile")} · <span className="num">{shortAddr(renewing)}</span></div>
      <div className="panel__title">{tx("A new budget for this agent.", "Bu ajana yeni bütçe.")}</div>
      <div className="panel__note">
        {tx(
          "It replaces the one it has: what it spent so far is not carried over, and the time starts now. Its key stays the same, so nothing changes on the agent's machine.",
          "Şimdiki bütçenin yerine geçer: o güne kadar harcadığı sayılmaz, süre şimdi başlar. Anahtarı aynı kalır; ajanın bilgisayarında bir şey değişmez.",
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10, marginTop: 6 }}>{budgetFields}</div>
    </section>
  );

  return (
    <div className="page">
      <div className="page__main">
        {/* A builder connected an agent to a treasury that held nothing and only found out when
            the agent said so. The page that connects the agent is where to say it first. */}
        {t.state && t.state.balance === 0n && (
          <div className="notice">
            <span>
              {tx(
                "Your treasury is empty. Add funds on Overview first — the agent pays from that balance.",
                "Kasan boş. Önce Genel bakış sayfasından para yatır — ajan o bakiyeden öder.",
              )}
            </span>
          </div>
        )}
        {hasRequest && <BudgetRequestCard onDone={() => setHasRequest(false)} />}
        {five ? (
          <>
            {roster.length > 0 && (
              <AgentRoster
                rows={roster}
                tokenCode={t.tokenCode}
                now={now}
                busy={t.busy !== null}
                canAdd={!adding}
                onAdd={() => openForm(null)}
                onRenew={(agent) => openForm(agent)}
                onRevoke={(agent) => void t.revokeAgentBudget(agent)}
                onRevokeAll={() => void t.revokeAllBudgets()}
              />
            )}
            {roster.length === 0 ? connectForm : adding ? (renewing ? renewForm : connectForm) : null}
          </>
        ) : active && session ? (
          <section className="verdict">
            <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
              <div className="eyebrow">
                {tx("Agent connected · may spend for", "Ajan bağlı · yetkisi")} {countdown(Number(session.valid_until) * 1000 - now, { seconds: true })}
                {tx("", " daha açık")}
              </div>
              <div className="verdict__line">
                <span className="verdict__amount">{fmtXlm(left)} {t.tokenCode}</span>
                <span className="verdict__arrow">{tx(`left of ${fmtXlm(session.limit)}`, `kaldı · toplam ${fmtXlm(session.limit)}`)}</span>
              </div>
              <div className="bar bar--thin"><div className="bar__fill" style={{ width: `${pct}%` }} /></div>
              <div className="verdict__why">
                <span className="num">{shortAddr(session.agent)}</span>
                {" · "}
                {tx(
                  "your agent pays without asking; every payment is still checked against your rules on Stellar.",
                  "ajanın sana sormadan öder; her ödeme yine de Stellar'daki kurallarından geçer.",
                )}
              </div>
              {taskPayees.length > 0 && (
                <div className="verdict__why">
                  {tx("Task budget · may pay only", "Görev bütçesi · yalnız şunlara ödeyebilir:")} {taskPayees.map((p) => shortAddr(p)).join(", ")}
                </div>
              )}
            </div>
            <div className="verdict__side">
              <a className="verdict__tx" href={`${EXPLORER}/account/${session.agent}`} target="_blank" rel="noreferrer">
                {tx("agent account", "ajanın hesabı")} ↗
              </a>
              <button className="btn btn--inv" onClick={() => void t.revokeLeash()} disabled={!!t.busy} type="button">
                {t.busy === "revoke" ? tx("Revoking…", "İptal ediliyor…") : tx("Revoke the agent", "Ajanın yetkisini iptal et")}
              </button>
            </div>
          </section>
        ) : (
          connectForm
        )}

        {/* The requests the agent filed on its own account (eunomia-mcp request_exception)
            used to be listed here. They wait on the Approvals page now, with everything else
            that waits for the owner; the tab's count says when there is one. */}
      </div>

      {/* A Leash hands an agent the ability to spend without asking. The rules that still
          bound it belong on the same screen as that decision, not one page away. */}
      <div className="page__side">
        <section className="panel panel--pad">
          <div className="eyebrow">{tx("Your rules still apply", "Kuralların geçerli kalır")}</div>
          {t.state ? (
            <>
              <div className="panel__kv"><span>{tx("Per day, at most", "Günde en fazla")}</span><span className="num">{fmtXlm(t.state.dailyLimit)} {t.tokenCode}</span></div>
              <div className="panel__kv"><span>{tx("Per payment, at most", "Tek ödemede en fazla")}</span><span className="num">{fmtXlm(t.state.perTaskLimit)} {t.tokenCode}</span></div>
              {t.lifecycle?.v4 && t.lifecycle.v4.monthlyLimit > 0n && (
                <div className="panel__kv"><span>{tx("Per month, at most", "Ayda en fazla")}</span><span className="num">{fmtXlm(t.lifecycle.v4.monthlyLimit)} {t.tokenCode}</span></div>
              )}
              <div className="panel__kv"><span>{tx("Payees", "Alıcılar")}</span><span>{tx("approved list only", "yalnız onayladıkların")}</span></div>
              {five && (
                <div className="panel__kv">
                  <span>{tx("You are asked", "Sana sorulur")}</span>
                  <span>
                    {askSummary(five.approval, t.tokenCode)}{" "}
                    <a className="linkbtn" href="#approvals">{tx("change", "değiştir")}</a>
                  </span>
                </div>
              )}
              <div className="panel__kv"><span>{tx("Revoke", "İptal")}</span><span>{tx("instant, from here", "anında, buradan")}</span></div>
              <div className="panel__note">
                {five
                  ? tx(
                      `Each agent pays inside its own budget, and all of them together inside the limits above. Up to ${MAX_AGENTS} agents.`,
                      `Her ajan kendi bütçesinin içinde, hepsi birlikte yukarıdaki sınırların içinde öder. En çok ${MAX_AGENTS} ajan.`,
                    )
                  : tx(
                      "Connecting an agent lets it sign without a popup. It lifts nothing — every payment is checked on Stellar.",
                      "Ajanı bağlamak ona onay penceresi olmadan imza attırır. Hiçbir kuralı kaldırmaz — her ödeme Stellar'da denetlenir.",
                    )}
              </div>
            </>
          ) : (
            <div className="shell__skel" style={{ height: 80 }} />
          )}
        </section>

        {active || (five && roster.length > 0) ? (
          <section className="panel panel--pad">
            <div className="eyebrow">{tx("Same agent, another client or a new release", "Aynı ajan, başka program ya da yeni sürüm")}</div>
            <div className="panel__note" style={{ marginBottom: 6 }}>
              {tx(
                "Run the command again in a terminal on the agent's machine. It keeps the agent's key, so nothing here has to be signed again.",
                "Komutu ajanın bilgisayarındaki terminalde yeniden çalıştır. Ajanın anahtarını korur; burada yeniden imza gerekmez.",
              )}
            </div>
            {command}
          </section>
        ) : (
          <section className="panel panel--pad">
            <div className="eyebrow">{tx("Then", "Sonra")}</div>
            <div className="panel__note">
              {tx(
                "Restart your AI client and ask it for something — “read this page and summarise it”, “make an image of…”. It finds a service in the catalog, pays for it from the treasury inside your rules, and tells you what it paid. A refusal comes back with the reason.",
                "Programı kapatıp aç ve ajandan bir şey iste — “şu sayfayı oku ve özetle”, “şunun görselini üret”. Katalogdan bir servis bulur, kurallarının içinde kasadan öder ve ne ödediğini söyler. Reddedilirse sebebiyle döner.",
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

/** When the owner is asked, in a few words: the side panel's one line. */
function askSummary(a: { askEnabled: boolean; askAbove: bigint; askNewPayee: boolean }, unit: string): string {
  const above = !a.askEnabled
    ? null
    : a.askAbove === 0n
      ? tx("every payment", "her ödeme")
      : tx(`above ${fmtXlm(a.askAbove)} ${unit}`, `${fmtXlm(a.askAbove)} ${unit} üstü`);
  const payee = a.askNewPayee ? tx("a new payee", "yeni alıcı") : null;
  const parts = [above, payee].filter(Boolean);
  return parts.length ? parts.join(" · ") : tx("never", "hiç");
}
