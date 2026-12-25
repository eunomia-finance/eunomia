# Kontratlar ve adresler

Ağ: **Stellar mainnet** (`Public Global Stellar Network ; September 2015`), beta.

## Güncel kontratlar

| Kontrat | Adres / hash |
| --- | --- |
| **Treasury factory v5** (uygulama yeni kasaları bununla açar: kurulum, kurallar, alıcılar, ajan bütçeleri, onay ayarları, yatırma ve kayıt tek imzada; yöneticisi yok) | [`CD2LCU2X…XMB3Z3L`](https://stellar.expert/explorer/public/contract/CD2LCU2XZSYIJD2LFJFN4DDZOGBOL2RZVKCR35L5USEJRF32PXMB3Z3L) |
| **Treasury v5 wasm** | `3833fe3a4a6d781d688bffe2f0433ce862922af53dabbd5470b62348b174af67` |
| **Treasury factory v4.1** (25 Aralık 2026'dan önce açılan kasalar; tek sahip imzasıyla: deploy + kurallar + alıcılar + Leash + yatırma + registry; yöneticisi yok ve oluşturduğu şeyler üzerinde yetki tutmaz) | [`CBO5F4MR…FUPEB`](https://stellar.expert/explorer/public/contract/CBO5F4MRST2BH4W3SSXSQXKFBTK5Y5AWNTVDH47KO65MXJTBTYSFUPEB) |
| **Treasury v4 wasm** (v4.1 factory'nin kurduğu kod) | `c11a5c63e610be259cdcf23d276fdf6f3069fdc6069c4d713b52d556f24238ec` |
| **Treasury Registry** (cihazlar arası yedek) | [`CCQQBCR5…DZTNXB`](https://stellar.expert/explorer/public/contract/CCQQBCR55OZKAGHNIWOOX265XTYITLOAXITLTPJTZNYEOJYT2QDZTNXB) |
| **XLM** (Stellar Asset Contract) | `CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA` |
| **Circle USDC** (`USDC:GA5ZSEJY…KZVN` için asset kontratı) | `CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75` |

Her kasada, beta boyunca geçerli olan ve kendi factory'sinin açılışta belirlediği bir **yatırma üst
sınırı** var: XLM kasası için 500 XLM, USDC kasası için 100 USDC. Factory yalnızca bu iki
token'lık kasa açar. Uyum verifier'ı (ZK) betada mainnet'te yayında değil.

Kontrat test paketleri: treasury v5 **124** · factory v5 **26** · treasury v4 **91** · factory v4.1 **17** · registry · verifier · policy
(`cargo test`, CI'da çalışır). Her sürümün mainnet'ten önce zincirde neyi kanıtladığının
özeti
[`DEPLOYMENT.md`](https://github.com/eunomia-finance/eunomia/blob/main/DEPLOYMENT.md#retired-testnet-history)'de.

## Hata kodları

Reddedilen bir ödeme ürünün işini yapması demek. Bir çağrının geri alınma sebepleri şunlar:

| # | Hata | Anlamı |
| --- | --- | --- |
| 1 | `InvalidAmount` | Sıfır ya da negatif tutar |
| 2 | `PayeeNotWhitelisted` | Hedef hiç onaylanmamış |
| 3 | `ExceedsTaskLimit` | Tek ödeme sınırının üstünde |
| 4 | `ExceedsDailyLimit` | Kayan 24 saatlik sınırdan kalanın üstünde |
| 5 | `BelowReputationThreshold` | İtibar geçidi aşılmadı |
| 6 | `InsufficientFreeBalance` | Escrow'da kilitli para harcanamaz |
| 7-8 | `EscrowNotFound` / `DeadlineNotReached` | Escrow yaşam döngüsü korumaları |
| 9 | `Paused` | Sahip harcamayı dondurdu (geri çekme yine çalışır) |
| 10 | `ExceedsSessionLimit` | Leash'in kendi sınırının üstünde |
| 11 | `InvalidLimits` | Kurallar `0 < per-payment ≤ daily` şartını sağlamalı |
| 12 | `InvalidDeadline` | Escrow bitiş zamanı geçmişte |
| 13 | — | Kasanın değil: token kontratının `TrustlineMissing` hatası, token'ın kendi numarasıyla geliyor |
| 14 | `ExceedsPayeeCap` | Bu alıcının bu ay alabileceğinin üstünde |
| 15 | `ExceedsMonthlyLimit` | Aylık bütçeden kalanın üstünde |
| 16 | `ExceedsDepositCap` | Yatırma, kasayı beta üst sınırının üstüne çıkarırdı |
| 17 | `PayeeOutsideTaskBudget` | Ajanın görev bütçesi bu alıcıyı içermiyor |
| 18 | `HoldNotFound` | v5: bu numarayla bekleyen ödeme yok |
| 19 | `TooManyHolds` | v5: zaten 16 ödeme bekliyor ya da bu ajanın 4 bekleyeni var |
| 20 | `NotAuthorized` | v5: bu anahtar o ödemeyi cevaplayamaz |
| 21 | `NoActiveBudget` | v5: ajanın açık bir bütçesi yok |
| 22 | `TooManyAgents` | v5: kasada zaten 8 ajan var |
| 23 | `HoldExpired` | v5: ödeme yedi günden uzun bekledi |

## ERC-8004 registry'leri (entegrasyon hedefi)

Üretimdeki itibar sistemi [trionlabs/stellar-8004](https://github.com/trionlabs/stellar-8004)
üzerine hedefleniyor (SDK: `@trionlabs/8004-sdk`). Kasanın itibar geçidi bir registry'yi
adresiyle belirtir; sahip bir tane ayarlamadıkça kapalıdır.
