# Karşılaştırma — Stellar'da ajan harcama politikası

*Tarih: **2026-09-24** (Eunomia'nın kendi satırları: 2026-11-28). Her satır, dayandığı sayfaya ya da koda bağlı ve hepsi o gün
açılıp bakıldı. Projeler hızlı değişiyor; bir satır yanlış ya da eskiyse bir issue ya da PR
aç, düzeltmeleri merge ederiz.*

Bu sayfa "Eunomia'nın farkı ne?" sorusunu, aynı soruyu ele alan platform parçaları, fonlanmış
projeler ve 2026 hackathon işleri arasına yerleştirerek cevaplıyor: **bir yapay zekâ ajanı
Stellar'da fazla harcayamadan nasıl para harcar?** Bunu kendin nasıl kuracağın
[`docs/PLAYBOOK.md`](https://github.com/eunomia-finance/eunomia/blob/main/docs/PLAYBOOK.md)'de.

## Her satırın kontrol edildiği beş soru

| | Soru | Neden önemli |
| --- | --- | --- |
| **A** | Sınırı **bir kontrat** mı uyguluyor (kapanarak çöker), yoksa bir SDK / uygulama / backend mi (açık kalarak çöker)? | Ajanın kendi yazılımının çalıştırdığı bir kontrolü bir bug, bir prompt injection ya da elle kurulmuş bir işlem atlar. |
| **B** | Hangi **boyutlar**: onaylı alıcılar · tek ödeme sınırı · kayan pencere · ajan anahtarında oturum sınırı? | Tek bir toplam sınır, ajanın yanlış tarafa ödemesine yine izin verir. |
| **C** | Ajan yetkisini **nasıl tutuyor**: iptal edilebilir, süreli kendi anahtarı mı, yoksa sahibin hesabı mı? | Ajanın makinesi ele geçirilirse neyin sızacağını belirler. |
| **D** | Bir **ajan yüzeyi** var mı: MCP, SDK, x402? | Bir ajanın onu hiç kullanıp kullanamayacağını belirler. |
| **E** | Uyum, tutarlar açıklanmadan **kanıtlanabiliyor** mu ve bu kanıt zincirde gerçekten olana bağlı mı? | İşletmeler kime ne kadar ödediklerini yayınlayamaz; bağlı olmayan bir kanıt uydurulabilir. |

Referans için **Eunomia**: **A** sahip başına bir treasury kontratı, upgrade edilemez ·
**B** alıcı listesi (ya da isteğe bağlı itibar geçidi) + tek ödeme sınırı + kayan 24 saatlik
sınır + oturum sınırı · **C** ajan kendi anahtarını üretir; sahip açık yarısını bir sınır ve
bir bitiş zamanıyla yetkilendirir, anında iptal edilebilir · **D** npm'de `eunomia-mcp`
(MCP sunucusu + SDK, x402 `exact` gereksinimleri) · **E** kapanan her dönem için, zincirde
kasanın kendi sınırlarına, alıcı köküne ve kayıtlı toplamına karşı doğrulanan bir
Groth16/BN254 kanıtı (mainnet betada yayında değil). Mainnet beta, yatırma üst sınırlı.
[Mimari](https://eunomia.finance/docs/architecture) ·
[Kontratlar ve kanıtlar](https://eunomia.finance/docs/contracts)

---

## 1 · Platform katmanı — SDF, OpenZeppelin, Nethermind

*"Stellar bunu zaten yapmıyor mu?"* Kısmen, ve Eunomia onun üstüne oturmak için yapıldı.

| Parça | Ne veriyor | A–E | Eunomia ile ilişkisi |
| --- | --- | --- | --- |
| **OpenZeppelin akıllı hesapları — `SpendingLimit` politikası** ([kaynak](https://github.com/OpenZeppelin/stellar-contracts/blob/main/packages/accounts/src/policies/spending_limit.rs), sürüm `v0.8.0-rc.3`, 2026-06-16) | (akıllı hesap, bağlam kuralı) başına tek bir kayan sınır, **ledger** cinsinden pencereli; `transfer` biçimli çağrılarla eşleşir. Kardeşleri `SimpleThreshold` / `WeightedThreshold` multisig. Ortak bir mainnet deploy'u cüzdanlar arasında yeniden kullanılıyor ([deploy'lar, 2026-07-09](https://github.com/stellar/smart-account-kit/blob/main/docs/deployments-protocol-27-2026-07-09.md)). | **A** ✓ kontrat · **B** yalnızca toplam sınır: hazır politikalarda alıcı listesi yok, ayrı bir tek ödeme sınırı yok ([`policies/mod.rs`](https://github.com/OpenZeppelin/stellar-contracts/blob/main/packages/accounts/src/policies/mod.rs)) · **E** — | Sınırda örtüşüyor; Eunomia alıcı sınırları, tek ödeme + kayan sınırlar, parayı ayrı tutan bir kasa ve kanıtı ekliyor. Sıfır Rust'la *bir* sınıra ulaşmanın en hızlı yolu; bkz. playbook'un §1'i. |
| **`smart-account-kit`** (SDF, [npm](https://www.npmjs.com/package/smart-account-kit) 0.8.0, 2026-09-08; [repo](https://github.com/stellar/smart-account-kit)) | OZ akıllı hesapları için TypeScript SDK'sı: passkey'ler, birden çok imzacı, tipli politika istemcileri, ücreti sponsorlu işlemler. "Denetlenmemiş entegrasyon yazılımı" olarak etiketli. | Üstteki satırın istemci araçları | Tamamlıyor. Eunomia'nın passkey sahipleri akıllı cüzdanı aynı şekilde kullanıyor; kasa, o cüzdanın sahip olduğu ayrı bir kontrat. |
| **Stellar'da x402 ve MPP** ([Agentic Payments dokümanları](https://developers.stellar.org/docs/build/agentic-payments), [`@stellar/mpp`](https://www.npmjs.com/package/@stellar/mpp)) | Ödeme: x402 `exact` (facilitator alıcı ve fiyatın eşleştiğini kontrol eder) ve MPP charge / channel. SDF'nin kendi [x402 sayfası](https://stellar.org/x402) programlanabilir harcama kontrollerini akıllı hesap kontratlarına yönlendiriyor. | **D** ✓ · **A/B** — (sabit fiyat kontrolü, bütçe değil) | Tamamlıyor. Eunomia bir x402 gereksinimini kasasının `pay()`'i *üzerinden* karşılıyor; bütçe yine geçerli. |
| **Confidential Tokens** (OpenZeppelin + Nethermind; [`compliance/mod.rs`](https://github.com/OpenZeppelin/stellar-contracts/blob/main/packages/tokens/src/confidential/compliance/mod.rs)) | Gizli bakiyeler ve transfer tutarları (Noir / UltraHonk). Üretime hazır değil diye işaretli. Uyum kancası `fn is_authorized(e, account, token) -> bool`: **politikaya hiçbir tutar ulaşmıyor**. | **E** tutarları saklar; politika tasarım gereği tutara kördür | Tamamlıyor ve Eunomia ona takılıyor: [`contracts/policy`](https://github.com/eunomia-finance/eunomia/tree/main/contracts/policy) o `Policy` trait'ini uyguluyor ve bir gizli token'ın transferlerini Eunomia'nın onayladığı alıcılarla sınırlıyor. Token tutarı saklıyor; Eunomia alıcıyı sınırlıyor. |
| **Stellar Private Payments** (Nethermind; [SDF önizlemesi, 2026-08-24](https://stellar.org/blog/developers/developer-preview-stellar-private-payments), [repo](https://github.com/NethermindEth/stellar-private-payments)) | Bir shielded pool (Circom / Groth16 / BN254: Eunomia'nın kanıt yığını da bu). Politikası, havuzu *kimin* kullanabileceği üzerine bir association-set izin/engel listesi. Testnet, denetlenmemiş. | **E** tutarları ve karşı tarafları saklar · **B** — (bütçe yok) | Farklı bir problem. Transfer seviyesinde gizlilik SPP'nin işi; Eunomia bir bütçenin tuttuğunu kanıtlıyor. |
| **CAP-71** (Kabul edildi, Protocol 27; [spec](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0071.md)) · **CAP-72** (Taslak) | Özel hesaplar için auth delegasyonu; CAP-72 klasik hesaplara kontrat imzacıları ekleyecek. | Protokol altyapısı | Leash gibi oturum anahtarı tasarımlarının altyapısı; CAP-72 henüz canlı değil. |

---

## 2 · Fonlanmış projeler (SCF ve Instaward'lar)

| Proje | Fon | Ne olduğu | A–E |
| --- | --- | --- | --- |
| **Smart Treasury (STA)** — [SCF](https://communityfund.stellar.org/submissions/recmj5cqlrqKyd1Bc), [repo](https://github.com/Smart-Treasury-Account-STA/smart-contracts) | SCF #44 Build, $127,500 | Kuruluşlar için programlanabilir, çok imzacılı bir kasa (maaş, tedarikçi ödemeleri). OpenZeppelin kütüphaneleri üstünde sürümlü bir PolicyEngine (varlık / alıcı / tutar kuralları) ve isteğe bağlı, attestation kapılı bir serbest bırakma (dışarıdan imzalı bir onay) var. | **A** ✓ kontrat · **B** ✓ zengin · **C** insan imzacılar (cüzdan onayları) · **D** — · **E** — |
| **REAPP** — [SCF](https://communityfund.stellar.org/submissions/recrWPt0QGLHnbv5Z), [site](https://www.reapprotocol.com/), [repo](https://github.com/mks044/reapp-poc) | SCF #43 Build, $70,000 | x402 ödemeleri için bir SDK (`agent.fetch()`) + Google'ın AP2 mandate biçimini konuşan bir Soroban mandate registry'si. Herkese açık repoda 2026-04-28'den beri commit yok. | **A** kontrat (önerilen) · **D** ✓ SDK + x402 · **E** — |
| **OZ policy builder'ları** — [Gateway.fm](https://communityfund.stellar.org/submissions/recTFz7yIm9fWFHSx) ([repo](https://github.com/gateway-fm/oz-policy-builder)) · [CredioLabs](https://communityfund.stellar.org/submissions/recUpUVSNstKqoxlm) ([repo](https://github.com/untangledfinance/oz-policy-builder)) · [Policywright](https://communityfund.stellar.org/submissions/recdYirBtCwecAipc) ([repo](https://github.com/kunaldrall29/policywright)) | SCF #44 Build — $98,000 · $125,000 · $55,000 | Bir işlemi kaydet → onu izin veren en küçük OpenZeppelin akıllı hesap politikasını üret → gözden geçir → kur. CredioLabs ve Policywright bunu MCP araçları ve bir ajan skill'i olarak sunuyor. | **A** ✓ (çıktı zincirde bir politika) · **B** akış başına en az yetki · **D** ✓ MCP (üçten ikisi) · **E** — |
| **Nirium** — [repo](https://github.com/Eras256/Nirium), [SDK](https://github.com/nirium-protocol/nirium-sdk) | İki Instaward (README'sine göre) | Geniş kapsamlı bir ajan kasası: 2026-07-09'dan beri **mainnet**'te x402, MPP charge, 25 araçlı bir MCP sunucusu, toplu ödemeler, bir DeFindex treasury node'u. Bir testnet vault'u, devredilmiş ajanı her çalıştırmada sınırlıyor. README'si imzadan önceki politika kontrolünü ("Compliance Sentinel") şöyle listeliyor: *"Not built … fails open by design … Do not rely on this as a control."* | **A** kısmi (testnet vault sınırı) · **D** ✓ MCP + SDK + x402 · **E** — |

*Kontrol edildi, fonlanmış olarak listelenmedi:* **Tael Protocol** ([site](https://taelprotocol.xyz/), [repo](https://github.com/rahulsainlll/tael-protocol)) — çağrı başına ve kayan 24 saatlik kart sınırları olan bir ajan ödeme gateway'i; SCF kaydı bulunamadı, herkese açık repo yalnızca TypeScript ve sınır, işlem kurulmadan önce gateway'de kontrol ediliyor (**A** uygulama katmanı, **D** ✓).

---

## 3 · 2026 hackathon dalgası

Fikir belli ki havada; bu, kategoriyi doğruluyor ve sorunun artık "bu yapılabilir mi" değil
"hangisi ayakta kalıp kullanılacak" olduğu anlamına geliyor.

| Proje | Etkinlik | A | B | D | E |
| --- | --- | --- | --- | --- | --- |
| **Pera** — [repo](https://github.com/feyyazcigim/pera-wallet) | Stellar Pro Hackathon, İstanbul, Eylül 2026 (repo açıklamasına göre 1.'lik) | ✓ kullanıcının akıllı hesabında OZ `SpendingLimit`, günlük + haftalık sınırlar, özel Rust yok | toplam sınırlar | ✓ MCP | — |
| **Koul** — [repo](https://github.com/atahanyild/koul) | Stellar Pro Hackathon, Eylül 2026 | ✓ özel OZ `Policy`: çağrı izin listesi, alıcı izin listesi, hız sınırı, süre; karar mantığı olmayan zincir dışı bir keeper | ✓ alıcılar + hız | MCP yol haritasında | — |
| **NeuroChain** — [repo](https://github.com/stellarzerolab/Neurochain-DSL-Stellar) | [Real-World ZK](https://dorahacks.io/hackathon/stellar-hacks-zk/report), Haz–Tem 2026 | guardrail kararı attest ediliyor (RISC Zero → Groth16, Soroban'da doğrulanıyor) | onayla / onay iste / engelle | — | ✓ politika kurallarını saklar |
| **Kage** — [repo](https://github.com/Venkat5599/kagezks) | Real-World ZK | shielded pool + ajan ödemeleri için kapsamlı bir oturum anahtarı | oturum kapsamı | — | ✓ transferleri saklar |
| **Cluster** — [repo](https://github.com/Oppia-Software-Labs/cluster) | Real-World ZK | gizli token transferli multisig kasa | multisig | — | ✓ tutarları saklar |
| **StellarSpend** — [kontratlar](https://github.com/stellarspend/stellarspend-contracts) | kendini Real-World ZK girişi olarak tanımlıyor | ✓ kişisel bütçeler için harcama politikası / sınır kontratları | ✓ kategoriler + sınırlar | — | tek bir ödemenin bir sınırın altında olduğunu kanıtlayan bir Noir [devresi](https://github.com/stellarspend/stellarspend-contracts/blob/main/circuits/spending_proof/src/main.nr); zincirdeki toplamlara bağlı değil |
| **SpendGuard** — [buidl](https://dorahacks.io/buidl/42759) | Stellar Hacks: Agents, Nis 2026 | ✓ kontrat: günlük sınır, işlem başına sınır, whitelist, kill switch | ✓ | — | — |
| **AgentCard** — [buidl](https://dorahacks.io/buidl/42668) | Stellar Hacks: Agents, Nis 2026 | ✓ OZ akıllı hesap + özel bir işlem başına politika | işlem başına | skill dosyası | — |
| **x402-autopilot** — [repo](https://github.com/Andy00L/x402-autopilot) | Nis 2026 | ✓ Soroban politika kontratı | sınırlar | ✓ Claude Code + x402 / MPP | — |
| **OrbitSafe** — [repo](https://github.com/Zhekinmaksim/OrbitSafe) | Nis 2026 | ✓ "yapay zekâ ajanları için yönetilen cüzdan": x402, MPP, politika kontrolleri | politika | x402 | — |
| **confidential-agent-commerce** — [repo](https://github.com/theboycoder/confidential-agent-commerce) | bağımsız, bugün aktif | iki ajan arasında uygulama + Soroban, zincirde şifrelenmiş tutarlar | — | 402 kapılı API | ✓ tutarları saklar |

Bağlam için Real-World ZK hackathonunun kazananları: Wraith, AnchorShield, Umbra Wallet,
zkProofofReserve, Tukar ([resmi sonuçlar](https://dorahacks.io/hackathon/stellar-hacks-zk/report)).
Gizlilik, uyum kimlik bilgileri ve rezerv kanıtı; hiçbiri ajan harcama politikası değil.

---

## 4 · Kasa-politika katmanı nerede duruyor

```
  owner ──sets rules──▶ ┌──────────────────────────────┐ ◀──attests── ZK proof (per period)
                        │  treasury-policy layer        │
  agent ──pays────────▶ │  payees · caps · session key  │ ──settles──▶ SEP-41 token / x402 / MPP
                        └──────────────────────────────┘
                          on top of: Soroban auth (CAP-71), OZ smart accounts,
                          confidential tokens (amount privacy), SPP (transfer privacy)
```

Satırların gösterdiği, dar haliyle:

- **Kontratla uygulanan ajan sınırları sıradanlaşıyor.** OpenZeppelin'in `SpendingLimit`'i
  mainnet'te, SDF'nin kit'i onu sarıyor, üç SCF #44 ekibi politika üretiyor ve en az dokuz
  hackathon projesi sınırları kontratlarda uyguluyor. Eunomia bir ajanı sınırlamanın tek
  yolu olduğunu iddia etmiyor.
- **Bu sayfadaki projeler arasında hiçbiri, sahibin koyduğu zincir üstü bir bütçeyi, o
  bütçenin tuttuğuna dair ve zincirin kaydettiğine bağlı bir sıfır bilgi attestation'ıyla
  birleştirmiyor.** Yakındaki ZK işleri transferleri ya da tutarları saklıyor (SPP,
  Confidential Tokens, Kage, Cluster), bir guardrail kararını attest ediyor (NeuroChain)
  ya da zincirde sabitlemediği bir sınıra karşı tek bir ödemeyi kanıtlıyor (StellarSpend).
  Gizli token standardı, tutarı politika kancasının dışında bırakıyor; Eunomia'nın politikası
  ve kanıtı tam bu boşluk için yapıldı.
- **Bir MCP yüzeyi artık standart, fark değil.** Pera, Nirium, CredioLabs ve Policywright de
  bir tane sunuyor.

## 5 · Başkaları neyi daha iyi yapıyor

- **Çalışan bir sınıra sıfır Rust'la ulaşmak.** OpenZeppelin akıllı hesapları + `SpendingLimit`
  (Pera). Ajanın kendi hesabında tek bir toplam sınır yetiyorsa onu kullan.
- **Akış başına en az yetki.** SCF #44 policy builder'ları, kaydedilmiş bir işlemin tam
  olarak ihtiyaç duyduğu izni üretiyor; Eunomia tek bir bütçe modeli sunuyor.
- **Kurumsal kasa özellikleri.** Smart Treasury'nin çok imzacılı yönetişimi ve sürümlü
  politikaları.
- **Üretim trafiği.** Nirium Temmuz'dan beri mainnet'te x402 ödemesi yapıyor. Eunomia'nın
  mainnet betası 24 Ekim 2026'da açıldı; 28 Kasım'a kadar ekip dışından dört builder kasa
  açıp servis ödemesi yaptı
  ([kanıt](https://github.com/eunomia-finance/eunomia/blob/main/docs/EVIDENCE-SOW2.md)).
- **Standartlarla uyum.** REAPP'in AP2 mandate biçimi.
- **Transfer gizliliği.** SPP ve Confidential Tokens, Eunomia'nın ödemesinin token
  katmanında hâlâ gösterdiğini saklıyor.

Bir de Eunomia'nın henüz yapmadıkları var: uyumu bir dönem kapandıktan *sonra* kanıtlıyor
(`pay()` bir kanıtı beklemiyor), trusted setup'ı tek taraflı ve bağımsız bir denetimden
değil, yalnızca iç incelemelerden geçti. Bkz.
[`SECURITY.md`](https://github.com/eunomia-finance/eunomia/blob/main/SECURITY.md).
