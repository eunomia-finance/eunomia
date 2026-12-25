import { defineConfig } from "vitepress";

// The product name lives HERE and in index.md only — the mainnet rename is a
// two-line change, content pages stay name-agnostic.
const NAME = "Eunomia";

export default defineConfig({
  title: `${NAME} Docs`,
  description: "Give your agent a budget — not your wallet. Bounded agent treasuries on Stellar.",
  base: "/docs/",
  outDir: "../public/docs",
  ignoreDeadLinks: true, // included repo-root markdown carries GitHub-relative links
  // Every link in the sidebar and in the pages is extensionless ("/try-it"), but the default
  // build emits "try-it.html" — so the site's own navigation 404'd on a static host and only
  // the index was reachable. cleanUrls emits "try-it/index.html", which those links resolve to.
  cleanUrls: true,
  lastUpdated: true,
  // single-appearance docs: ivory paper is the docs' one look; code sits in dark forest blocks
  appearance: false,
  // one syntax theme, a dark one: the code blocks are forest, not paper
  markdown: { theme: "github-dark" },
  // `head` hrefs are emitted literally, so "/favicon.svg" reaches the app's own brand
  // files at the origin root. themeConfig.logo is different: VitePress prepends `base`
  // to it, so its "/favicon.svg" resolves to "/docs/favicon.svg" — that file must exist
  // in docs-site/public/ (it's a copy of web/public/favicon.svg; keep them in sync).
  head: [
    // same faces the landing loads — Questrial (headings), Geist (body), JetBrains Mono (code)
    ["link", { rel: "preconnect", href: "https://fonts.googleapis.com" }],
    ["link", { rel: "preconnect", href: "https://fonts.gstatic.com", crossorigin: "" }],
    [
      "link",
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Questrial&family=Kalnia:wght@500&family=Geist:wght@300;400;500;600;700&family=JetBrains+Mono:wght@400;500;600&display=swap",
      },
    ],
    ["link", { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }],
    ["link", { rel: "icon", type: "image/png", sizes: "32x32", href: "/favicon.png" }],
    ["link", { rel: "apple-touch-icon", href: "/apple-touch-icon.png" }],
    ["meta", { name: "theme-color", content: "#F4EFE6" }],
    ["meta", { property: "og:type", content: "website" }],
    ["meta", { property: "og:site_name", content: `${NAME} Docs` }],
    ["meta", { property: "og:image", content: "https://eunomia.finance/og.png" }],
    ["meta", { name: "twitter:card", content: "summary_large_image" }],
    ["meta", { name: "twitter:image", content: "https://eunomia.finance/og.png" }],
    // Cloudflare Web Analytics, same beacon as the app's index.html
    [
      "script",
      {
        type: "module",
        src: "https://static.cloudflareinsights.com/beacon.min.js",
        "data-cf-beacon": '{"token": "76b4ab911fa44d26bee3e3db956783e5"}',
      },
    ],
  ],
  // Two languages, the same pages in each: English at the root, Turkish under /tr/. The
  // sidebar puts what an owner needs first — start, then use — and what a developer or a
  // reviewer reads (contracts, ZK, the playbook, the comparison) under its own heading, so a
  // newcomer does not meet it before the quick start.
  locales: {
    root: {
      label: "English",
      lang: "en",
      themeConfig: {
        lastUpdated: { text: "Last updated" },
        editLink: {
          pattern: "https://github.com/eunomia-finance/eunomia/edit/main/web/docs-site/:path",
          text: "Edit this page on GitHub",
        },
        // the way back to the site is a labeled nav link, not a hidden affordance
        // on the logo — the logo keeps its conventional job (docs home)
        nav: [
          { text: "← eunomia.finance", link: "https://eunomia.finance" },
          { text: "GitHub", link: "https://github.com/eunomia-finance/eunomia" },
        ],
        sidebar: [
          {
            text: "Start",
            items: [
              { text: `What is ${NAME}?`, link: "/" },
              { text: "Try it (5 minutes)", link: "/try-it" },
              { text: "Connect your agent", link: "/connect-your-agent" },
            ],
          },
          {
            text: "Use it",
            items: [
              { text: "The rules", link: "/rules" },
              { text: "A treasury for a team", link: "/team-treasury" },
              { text: "Approvals", link: "/approvals" },
              { text: "What your agent can buy", link: "/services" },
              { text: "Buy a real thing", link: "/buy-a-real-thing" },
              { text: "Your controls", link: "/controls" },
              { text: "When something does not work", link: "/troubleshooting" },
              { text: "Security model", link: "/security" },
            ],
          },
          {
            text: "For developers",
            items: [
              { text: "Architecture", link: "/architecture" },
              { text: "Contracts & addresses", link: "/contracts" },
              { text: "Confidential compliance (ZK)", link: "/zk" },
              { text: "Playbook: agent spending on Stellar", link: "/playbook" },
              { text: "Ecosystem comparison", link: "/comparison" },
              { text: "Roadmap", link: "/roadmap" },
              { text: "Changelog ↗", link: "https://github.com/eunomia-finance/eunomia/blob/main/CHANGELOG.md" },
            ],
          },
        ],
      },
    },
    tr: {
      label: "Türkçe",
      lang: "tr",
      link: "/tr/",
      title: `${NAME} Doküman`,
      description: "Ajanına cüzdanını değil, bütçe ver. Stellar'da sınırlı ajan kasaları.",
      themeConfig: {
        lastUpdated: { text: "Son güncelleme" },
        editLink: {
          pattern: "https://github.com/eunomia-finance/eunomia/edit/main/web/docs-site/:path",
          text: "Bu sayfayı GitHub'da düzenle",
        },
        outline: { label: "Bu sayfada" },
        docFooter: { prev: "Önceki", next: "Sonraki" },
        returnToTopLabel: "Başa dön",
        sidebarMenuLabel: "Menü",
        langMenuLabel: "Dil",
        nav: [
          { text: "← eunomia.finance", link: "https://eunomia.finance" },
          { text: "GitHub", link: "https://github.com/eunomia-finance/eunomia" },
        ],
        sidebar: [
          {
            text: "Başla",
            items: [
              { text: `${NAME} nedir?`, link: "/tr/" },
              { text: "5 dakikada dene", link: "/tr/try-it" },
              { text: "Ajanını bağla", link: "/tr/connect-your-agent" },
            ],
          },
          {
            text: "Kullan",
            items: [
              { text: "Kurallar", link: "/tr/rules" },
              { text: "Ekip kasası", link: "/tr/team-treasury" },
              { text: "Onaylar", link: "/tr/approvals" },
              { text: "Ajanın ne satın alabilir", link: "/tr/services" },
              { text: "Gerçek bir şey satın al", link: "/tr/buy-a-real-thing" },
              { text: "Senin kontrollerin", link: "/tr/controls" },
              { text: "Bir şey çalışmıyorsa", link: "/tr/troubleshooting" },
              { text: "Güvenlik modeli", link: "/tr/security" },
            ],
          },
          {
            text: "Geliştiriciler için",
            items: [
              { text: "Mimari", link: "/tr/architecture" },
              { text: "Kontratlar ve adresler", link: "/tr/contracts" },
              { text: "Gizli uyum (ZK)", link: "/tr/zk" },
              { text: "Playbook: Stellar'da ajan harcaması", link: "/tr/playbook" },
              { text: "Ekosistem karşılaştırması", link: "/tr/comparison" },
              { text: "Yol haritası", link: "/tr/roadmap" },
              { text: "Changelog ↗", link: "https://github.com/eunomia-finance/eunomia/blob/main/CHANGELOG.md" },
            ],
          },
        ],
      },
    },
  },
  themeConfig: {
    logo: { src: "/favicon.svg", alt: `${NAME}` },
    search: {
      provider: "local",
      options: {
        locales: {
          tr: {
            translations: {
              button: { buttonText: "Ara", buttonAriaLabel: "Ara" },
              modal: {
                noResultsText: "Sonuç yok:",
                resetButtonTitle: "Aramayı temizle",
                footer: { selectText: "seç", navigateText: "gez", closeText: "kapat" },
              },
            },
          },
        },
      },
    },
    socialLinks: [{ icon: "github", link: "https://github.com/eunomia-finance/eunomia" }],
  },
});
