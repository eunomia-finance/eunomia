// What the landing page says, in both languages, and the facts it quotes.
//
// Every number here is one somebody can check: a price read from the service catalog, a
// transaction on Stellar mainnet. Nothing is rounded up and nothing is a projection. What we
// have not bought ourselves is marked as only listed; what is not live yet is listed as not
// live. The rules' drawings use made-up amounts, and say so on the drawing.
import { EXPLORER } from "../../config";
import { docsUrl, tx } from "../../lib/i18n";
import type { SceneContent, ServiceCard } from "./scene";
import { SERVICE_COUNT } from "./timeline";

const REPO = "https://github.com/eunomia-finance/eunomia";
const txUrl = (hash: string) => `${EXPLORER}/tx/${hash}`;

export interface GuideStep {
  title: string;
  body: string;
  /** step 4: what the owner types to the agent */
  quote?: string;
}

export interface Rule {
  word: string;
  title: string;
  body: string;
  /** the words on the rule's drawing */
  cap: string;
  note: string;
  /** what the contract answers — its own error code where it has one */
  verdict: string;
  /** the payee rule: the treasury, three approved payees, one that is not on the list */
  nodes?: string[];
}

export interface ProofRow {
  label: string;
  body: string;
  link: { text: string; href: string };
}

export interface Shelf {
  cat: string;
  brands: string[];
}

export interface LandingContent {
  /** the decimal mark the drawings' counters use */
  dec: string;
  nav: { services: string; rules: string; proof: string; usage: string; docs: string; open: string; openConnected: string };
  rail: string[];
  hero: {
    sentence: string[];
    lede: string;
    live: string;
    cap: string;
    guide: string;
    steps: GuideStep[];
    commandNote: string;
    alsoSets: string;
    localModel: string;
    client: string;
    treasuryGap: string;
    copy: string;
    copied: string;
    docs: string;
  };
  services: {
    eyebrow: string;
    word: string;
    claim: string[];
    claimSub: string;
    cards: ServiceCard[];
    perCall: string;
    tagPaid: string;
    tagListed: string;
    count: string;
    legend: string;
    source: string;
    priceLine: (c: ServiceCard) => string;
  };
  rules: { eyebrow: string; example: string; items: Rule[] };
  proof: {
    eyebrow: string;
    headline: string[];
    stamp: string;
    record: string;
    refused: ProofRow;
    notes: ProofRow[];
    contract: string;
    /** the refused payment as a drawing: what had been paid, where the cap stood, what was asked */
    meter: { paid: string; cap: string; asked: string; sum: string; verdict: string };
  };
  next: { eyebrow: string; title: string; lede: string; shelves: Shelf[]; note: string };
  call: { title: string; lede: string; docs: string; tag: string; line: string; by: string; product: string; resources: string; onChain: string };
  links: { repo: string; security: string; roadmap: string; changelog: string; evidence: string };
  /** the docs site, in the page's language */
  docs: { home: string; connect: string; contracts: string };
}

export function landingContent(): LandingContent {
  // Prices as the catalog printed them on 28 Nov 2026 (apiserver.mpprouter.dev). `paid` is
  // true only where docs/EVIDENCE-SOW2.md has a mainnet payment through that route.
  const cards: ServiceCard[] = [
    { name: tx("Read a web page", "Sayfa okuma"), route: "firecrawl_scrape", price: "0.002", paid: true },
    { name: tx("Generate an image", "Görsel üretme"), route: "fal_flux_schnell", price: "0.003", paid: true },
    { name: tx("Make a phone call", "Telefon araması"), route: "stablephone_call", price: "0.54", paid: false },
    { name: tx("Search flights", "Uçuş arama"), route: "stabletravel_flights_search", price: "0.054", paid: false },
    { name: tx("Send an email", "E-posta gönderme"), route: "stableemail_send", price: "0.02", paid: false },
    { name: tx("Generate music", "Müzik üretme"), route: "suno_suno_generate-music", price: "0.105", paid: false },
  ];
  if (cards.length !== SERVICE_COUNT) throw new Error("the score is timed for a different number of cards");

  return {
    dec: tx(".", ","),
    nav: {
      services: tx("Services", "Servisler"),
      rules: tx("Rules", "Kurallar"),
      proof: tx("Proof", "Kanıt"),
      usage: tx("Usage", "Kullanım"),
      docs: tx("Docs", "Dokümanlar"),
      open: tx("Open the app", "Uygulamayı aç"),
      openConnected: tx("Open your treasury", "Kasanı aç"),
    },
    rail: [tx("Top", "Açılış"), tx("Services", "Servisler"), tx("Rules", "Kurallar"), tx("Proof", "Kanıt"), tx("Next", "Sırada"), tx("Start", "Başla")],
    hero: {
      sentence: [tx("Give your agent a budget,", "Ajanına cüzdanını değil,"), tx("not your wallet.", "bütçe ver.")],
      lede: tx(
        "Eunomia is a treasury your AI agent can spend from. You fund it and set the limits; the agent pays for paid services by itself, and the contract refuses every payment outside the limits.",
        "Eunomia, yapay zekâ ajanının harcama yapabildiği bir kasa. Parayı sen yatırır, sınırı sen koyarsın; ajan ücretli servisleri kendi öder, sınırın dışındaki her ödemeyi kontrat reddeder.",
      ),
      live: tx("Live on Stellar mainnet", "Stellar mainnet'te çalışıyor"),
      cap: tx("Beta: at most 100 USDC per treasury", "Beta: kasa başına en çok 100 USDC"),
      guide: tx("How it starts", "Nasıl başlanır"),
      steps: [
        {
          title: tx("Open a treasury", "Kasanı aç"),
          body: tx(
            "Connect a Stellar wallet — or open one without a wallet, with your fingerprint (a passkey). The treasury is a contract on-chain. You own it; we never hold the key.",
            "Stellar cüzdanınla bağlan — ya da cüzdansız, parmak izinle (passkey) aç. Kasa zincirde bir kontrat. Sahibi sensin; anahtarı biz tutmayız.",
          ),
        },
        {
          title: tx("Fund it, set the rules", "Para yatır, kuralı koy"),
          body: tx(
            "Deposit USDC. Then four settings, all yours: how much a day, how much at once, who can be paid, and for how long. What is not spent you withdraw whenever you like.",
            "USDC yatır. Sonra dört ayar, hepsi senin: günde ne kadar, tek seferde ne kadar, kime ödenebilir, ne kadar süreyle. Harcanmayanı istediğin an geri çekersin.",
          ),
        },
        {
          title: tx("Connect your agent", "Ajanını bağla"),
          body: tx(
            "One command on the machine your agent runs on. Claude, Codex, Gemini, Cursor, VS Code, Windsurf, Kiro, Qwen — or a local model through opencode.",
            "Ajanının çalıştığı bilgisayarda tek komut. Claude, Codex, Gemini, Cursor, VS Code, Windsurf, Kiro, Qwen — ya da opencode ile yerel bir model.",
          ),
        },
        {
          title: tx("Ask it for something", "Bir şey iste"),
          quote: tx("Read this page and summarise it.", "Şu sayfayı oku ve özetle."),
          body: tx(
            "The agent finds a service in the catalog, pays for it inside your rules, and tells you what it paid. Outside the rules nothing goes out; the agent asks you instead.",
            "Ajan servisi katalogda bulur, kurallarının içinde kendi öder, ne ödediğini söyler. Kuralın dışındaysa ödeme çıkmaz; ajan senden izin ister.",
          ),
        },
      ],
      commandNote: tx("The Agent page prints this with your treasury's address in it.", "Ajan sayfası bu komutu kasanın adresiyle hazır verir."),
      alsoSets: tx("also sets up", "şunu da kurar"),
      localModel: tx("for a local model", "yerel model için"),
      client: tx("AI client", "Program"),
      treasuryGap: tx("<your treasury>", "<kasanın adresi>"),
      copy: tx("Copy", "Kopyala"),
      copied: tx("Copied", "Kopyalandı"),
      docs: tx("Docs", "Dokümanlar"),
    },
    services: {
      eyebrow: tx("What your agent can buy", "Ajanın satın alabildikleri"),
      word: tx("Services", "Servisler"),
      claim: [tx("No API keys.", "API anahtarı yok."), tx("No subscriptions.", "Abonelik yok."), tx("No card.", "Kart yok.")],
      claimSub: tx(
        "The agent pays for each call as it makes it, to the cent. You sign up with none of the providers.",
        "Ajan her çağrıyı o an, kuruşu kuruşuna öder. Sen sağlayıcıların hiçbirine üye olmazsın.",
      ),
      cards,
      perCall: tx("per call", "çağrı başı"),
      tagPaid: tx("WE PAID", "ÖDEDİK"),
      tagListed: tx("LISTED", "KATALOGDA"),
      // counted from the catalog on the same day: routes payable on Stellar, and their providers
      count: tx("445 paid routes · 83 providers · one treasury", "445 ücretli uç · 83 sağlayıcı · tek kasa"),
      legend: tx(
        "WE PAID: we have paid through this route on mainnet. LISTED: in the catalog; we have not bought it yet.",
        "ÖDEDİK: bu uçtan mainnet'te ödeme yaptık. KATALOGDA: listede var; biz henüz almadık.",
      ),
      source: tx("ROZO MPP Router · Stellar mainnet · read 28 Nov 2026", "ROZO MPP Router · Stellar mainnet · 28 Kas 2026'da okundu"),
      priceLine: (c) => tx(`${c.price} USDC per call · ${c.route}`, `Çağrı başı ${c.price} USDC · ${c.route}`),
    },
    rules: {
      eyebrow: tx("The rules you set", "Koyduğun kurallar"),
      example: tx("an example", "örnek çizim"),
      items: [
        {
          word: tx("DAILY", "GÜNLÜK"),
          title: tx("At most this much a day", "Günde en fazla şu kadar"),
          body: tx(
            "Payments add up through the day. The one that would cross the line does not go out — not even partly.",
            "Ödemeler gün boyu birikir. Çizgiyi aşacak olan ödeme çıkmaz — bir kısmı bile.",
          ),
          cap: tx("daily limit", "günlük sınır"),
          note: tx("spent in the last 24 hours", "son 24 saatte harcanan"),
          verdict: tx("#4 ExceedsDailyLimit · nothing went out", "#4 ExceedsDailyLimit · ödeme çıkmadı"),
        },
        {
          word: tx("PER PAYMENT", "ÖDEME BAŞI"),
          title: tx("At most this much at once", "Tek ödemede en fazla şu kadar"),
          body: tx(
            "Every payment has to fit through the same opening. A small one passes; one that is too large stops at the gate, so one mistake cannot be a large one.",
            "Her ödeme aynı aralıktan geçmek zorunda. Küçüğü geçer; fazla büyüğü kapıda kalır. Bir yanlış, büyük bir yanlış olamaz.",
          ),
          cap: tx("per-payment limit", "tek ödeme sınırı"),
          note: tx("each payment, measured alone", "her ödeme tek başına ölçülür"),
          verdict: tx("#3 ExceedsTaskLimit · nothing went out", "#3 ExceedsTaskLimit · ödeme çıkmadı"),
        },
        {
          word: tx("PAYEE", "ALICI"),
          title: tx("Only the places you approved", "Yalnız onayladığın yerlere"),
          body: tx(
            "Money leaves only for the addresses on your list. A payment to any other address does not go out — even if the agent was talked into it.",
            "Para yalnız listendeki adreslere çıkar. Başka bir adrese ödeme çıkmaz — ajan kandırılmış olsa bile.",
          ),
          cap: tx("your list", "senin listen"),
          note: tx("approved by you, one by one", "tek tek sen onayladın"),
          verdict: tx("#2 PayeeNotWhitelisted · nothing went out", "#2 PayeeNotWhitelisted · ödeme çıkmadı"),
          nodes: [
            tx("treasury", "kasa"),
            tx("service catalog", "servis kataloğu"),
            tx("hosting", "barındırma"),
            tx("designer", "tasarımcı"),
            tx("not on the list", "listede yok"),
          ],
        },
        {
          word: tx("TIME", "SÜRE"),
          title: tx("It ends by itself", "Yetki kendiliğinden biter"),
          body: tx(
            "The agent's permission has a deadline. When the time is up it can no longer spend; you can end it sooner with one signature.",
            "Ajanın yetkisinin bir bitiş saati var. Süre dolunca harcayamaz; istersen daha önce, tek imzayla bitirirsin.",
          ),
          cap: tx("time left", "kalan süre"),
          note: tx("set by you when you connect the agent", "ajanı bağlarken sen belirlersin"),
          verdict: tx("Time is up · the agent can no longer spend", "Süre doldu · ajan artık harcayamaz"),
        },
      ],
    },
    proof: {
      eyebrow: tx("On Stellar mainnet, with real money", "Stellar mainnet'te, gerçek parayla"),
      headline: [tx("It went outside the rules.", "Kural dışına çıktı."), tx("The chain refused.", "Zincir reddetti.")],
      stamp: tx("REFUSED", "REDDEDİLDİ"),
      record: tx("Record · 23 Nov 2026", "Kayıt · 23 Kas 2026"),
      refused: {
        label: tx("Refused", "Reddedilen"),
        body: tx(
          "The agent asked for 0.2 USDC. The payee was capped at 0.35 a month and 0.3 had already been paid. The contract answered #14 ExceedsPayeeCap; not a cent moved.",
          "Ajan 0,2 USDC istedi. Alıcının aylık sınırı 0,35'ti, 0,3'ü ödenmişti. Kontratın cevabı #14 ExceedsPayeeCap; bir kuruş bile çıkmadı.",
        ),
        link: { text: "4e222114…", href: txUrl("4e2221140ded4165694c0b5d38f71307d89ea85dfd752e0b4743cd058e2b5879") },
      },
      notes: [
        {
          label: tx("Paid · one approval", "Ödenen · tek onay"),
          body: tx(
            "Ten service payments, 0.027 USDC in all. After the one approval the owner was not asked again.",
            "On servis ödemesi, toplam 0,027 USDC. Tek onaydan sonra sahibine bir daha sorulmadı.",
          ),
          link: { text: "2901921f…", href: txUrl("2901921fcde7dcdfb37d918f407cc7d3683458552bb6c50696f734c913719f65") },
        },
        {
          label: tx("Returned", "Geri dönen"),
          body: tx("What the task did not spend, 0.173 USDC, went back to the treasury.", "Görevin harcamadığı 0,173 USDC kasaya geri döndü."),
          link: { text: "58a140de…", href: txUrl("58a140de63a1c3aa284cbaea1bf8adf785b370784cb05af28ab22fcc0516279d") },
        },
        {
          label: tx("Builders · 27–29 Nov 2026", "Builder'lar · 27–29 Kas 2026"),
          body: tx(
            "Five builders outside the team opened treasuries with their own wallets, and their agents bought from the catalog. Three came back the next day.",
            "Ekip dışından beş builder kendi cüzdanıyla kasa açtı; ajanları katalogdan servis satın aldı. Üçü ertesi gün yine geldi.",
          ),
          link: { text: tx("the record", "kayıt"), href: `${REPO}/blob/main/docs/EVIDENCE-SOW2.md` },
        },
      ],
      contract: tx("Read the contract", "Kontratı oku"),
      // the numbers of transaction 4e222114… (docs/EVIDENCE-SOW2.md)
      meter: {
        paid: tx("paid 0.30", "ödenmiş 0,30"),
        cap: tx("cap 0.35 / month", "sınır 0,35 / ay"),
        asked: tx("asked +0.20", "istek +0,20"),
        sum: tx("0.30 + 0.20 = 0.50 > 0.35", "0,30 + 0,20 = 0,50 > 0,35"),
        verdict: "#14 ExceedsPayeeCap",
      },
    },
    next: {
      eyebrow: tx("Not live yet", "Henüz canlı değil"),
      title: tx("Next: the shops you already use.", "Sırada: zaten alışveriş yaptığın yerler."),
      lede: tx(
        "Through Bitrefill, an agent's budget reaches gift cards and credit for everyday brands — Bitrefill puts its catalog at over 8,000 products. A few of the names in its Turkey store today:",
        "Bitrefill üzerinden ajanın bütçesi gündelik markaların hediye kartına ve bakiyesine uzanacak — Bitrefill kendi kataloğunu 8.000'den fazla ürün diye veriyor. Türkiye mağazasında bugün duran adlardan birkaçı:",
      ),
      // Each name was found on bitrefill.com's Turkey pages on 28 Nov 2026. Names only, as
      // text: these are other companies' brands and none of them is a partner of ours.
      shelves: [
        { cat: tx("Groceries", "Market"), brands: ["Migros", "A101", "CarrefourSA", "Getir"] },
        { cat: tx("Shopping", "Alışveriş"), brands: ["Hepsiburada", "Amazon.com.tr", "IKEA"] },
        { cat: tx("Games", "Oyun"), brands: ["Steam", "PlayStation", "Xbox Game Pass"] },
        { cat: tx("App stores", "Uygulama mağazası"), brands: ["Google Play", "App Store"] },
        { cat: tx("Travel", "Seyahat"), brands: ["Hotels.com", "Flightgift", "FlixBus"] },
        { cat: tx("Rides and fuel", "Ulaşım ve yakıt"), brands: ["Uber", "Petrol Ofisi"] },
        { cat: tx("Mobile and data", "Hat ve internet"), brands: ["eSIM", "Vodafone", "Türk Telekom"] },
        { cat: tx("Software", "Yazılım"), brands: ["NordVPN", tx("AI credit", "Yapay zekâ kredisi")] },
      ],
      note: tx(
        "None of this can be bought from a treasury today. When an agent has bought one, it will be written here with its transaction.",
        "Bunların hiçbiri bugün kasadan alınamıyor. Bir ajan birini satın aldığında burada, işlem kaydıyla yazacak.",
      ),
    },
    call: {
      title: tx("Give your agent a budget.", "Ajanına bütçe ver."),
      lede: tx("Open a treasury, set the rules, connect your agent with one command.", "Kasanı aç, kuralları koy, ajanını tek komutla bağla."),
      docs: tx("Read the docs", "Dokümanları oku"),
      tag: tx("A budget for your agent, held by a contract.", "Ajanın için bütçe; kontrat tutar."),
      line: tx("Mainnet beta — real money, capped deposits. Open source, MIT.", "Mainnet beta — gerçek para, sınırlı yatırım. Açık kaynak, MIT."),
      by: tx("Built by Bekir Erdem & Seyit Ali Değirmen · 2nd place, BuildOn Stellar, IBW 2026 — Agentic Track", "Bekir Erdem ve Seyit Ali Değirmen yaptı · BuildOn Stellar, IBW 2026 — Agentic Track ikincisi"),
      product: tx("Product", "Ürün"),
      resources: tx("Resources", "Kaynaklar"),
      onChain: tx("On-chain", "Zincirde"),
    },
    docs: { home: docsUrl(), connect: docsUrl("connect-your-agent"), contracts: docsUrl("contracts") },
    links: {
      repo: REPO,
      security: `${REPO}/blob/main/SECURITY.md`,
      roadmap: `${REPO}/blob/main/ROADMAP.md`,
      changelog: `${REPO}/blob/main/CHANGELOG.md`,
      evidence: `${REPO}/blob/main/docs/EVIDENCE-SOW2.md`,
    },
  };
}

/** What the scene draws, taken from the same content. */
export function sceneContent(c: LandingContent): SceneContent {
  return {
    sentence: c.hero.sentence,
    word: c.services.word,
    rules: c.rules.items.map((r) => r.word),
    cards: c.services.cards,
    perCall: c.services.perCall,
    source: c.services.source,
    tagPaid: c.services.tagPaid,
    tagListed: c.services.tagListed,
  };
}
