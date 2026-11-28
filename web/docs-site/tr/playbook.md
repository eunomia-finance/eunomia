# Playbook — Stellar'da politikayla sınırlı ajan harcaması

Bir yapay zekâ ajanının cüzdanını vermeden Stellar'da gerçek para harcamasını nasıl sağlarsın:
ajan kendi başına öder, sahibin kurallarının dışındaki her şeyi ajanın kibarlığı değil, bir
kontrat reddeder.

Bu yazı geliştiriciler için. Kalıplar Eunomia'yla da, OpenZeppelin akıllı hesabıyla da,
kendi kontratınla da geçerli. Aşağıdaki her kalıp onu uygulayan koda işaret ediyor; her
sürümün zincirde neyi kanıtladığının özeti
[`DEPLOYMENT.md`](https://github.com/eunomia-finance/eunomia/blob/main/DEPLOYMENT.md#retired-testnet-history)'de.
Eunomia'nın bunu yapan diğer projeler arasında nerede durduğu
[`COMPARISON.md`](https://github.com/eunomia-finance/eunomia/blob/main/COMPARISON.md)'de.

---

## 0 · Tek kural: kapı kontrat

Bir ajanın harcama sınırı, ancak parayı oynatan şey onu uyguluyorsa sınırdır. Ajanın
SDK'sındaki, bir middleware'deki ya da bir uygulama backend'indeki kontrol **açık kalarak
çöker**: bir bug, bir prompt injection, başka bir istemci ya da hesaba doğrudan bir çağrı
onu atlar ve para yine de oynar.

Bu yüzden her tasarımın testi tek soru: **ajan, ya da anahtarını elinde tutan biri, işlemi
elle kurarsa zincir yine de reddediyor mu?** Evetse, zincir dışı kontroller bir kolaylıktır
(hızlı geri bildirim, boşa giden ücret yok). Hayırsa elindeki tek kontrol onlardır ve onlar
kontrol sayılmaz.

Aşağıdaki her şey bundan çıkıyor.

---

## 1 · Tabanını seç

Ajanla para arasına bir kontrat koymanın dört yolu var, kendi yazacağın koddan en azına
doğru. Birbirinin rakibi değiller: neyi sınırlaman gerektiğine göre seç.

| Taban | Zincir neyi uygular | Ne yazarsın | Ne zaman seç |
| --- | --- | --- | --- |
| **OpenZeppelin akıllı hesap + `SpendingLimit`** (SDF'nin [`smart-account-kit`](https://github.com/stellar/smart-account-kit)'i üzerinden) | (hesap, bağlam kuralı) başına tek bir kayan toplam sınır, ledger cinsinden pencereli, `transfer` biçimli çağrılarda | Rust yok: ortak bir politika kontratı zaten deploy edilmiş | Ajanın kendi hesabında tek bir toplam sınır yetiyorsa |
| **OpenZeppelin akıllı hesap + kendi `Policy`'n** | `Policy`'nin yetkilendirme sırasında neyi kontrol ettiği: çağrı izin listeleri, alıcı izin listeleri, hız sınırları | Bir politika kontratı | Hesap modelini istiyorsun ama hazır politikaların sunmadığı kurallar (alıcılar, fonksiyonlar) lazım |
| **Üretilmiş bir politika** (SCF #44 policy builder'ları) | Kaydedilmiş bir işlemin ihtiyaç duyduğu en küçük izin | Üretileni gözden geçirirsin | Bütçe yerine akış başına en az yetki istiyorsun |
| **Ayrı bir treasury kontratı** (Eunomia) | Sahibin cüzdanından ayrı tutulan para; alıcı listesi + tek ödeme sınırı + kayan 24 saat + ajan anahtarında bir oturum sınırı; tipli retler; kendi durumuna bağlı bir ZK attestation | Kullanmak için hiçbir şey; değiştirmek için fork'la | Ajanın bütçesi ayrı bir para olmalı ve ödemeleri açıklamadan tuttuğunu kanıtlaman gerekiyor |

Her birinin ayrıntıları ve kaynakları:
[`COMPARISON.md`](https://github.com/eunomia-finance/eunomia/blob/main/COMPARISON.md).
Aşağıdaki kalıpların çoğu dördüne de uyar; 2.7 ve 2.8, paranın kendi kontratında durduğunu
varsayar.

---

## 2 · Dokuz kalıp

### 2.1 Kurallar açılışta, upgrade yolu yok

Kasanın sınırları **constructor argümanları**: ilk davranıp araya girebilecek ayrı bir
`initialize` yok, upgrade giriş noktası da yok. Upgrade edilebilir bir kasa "kurallar
uygulanıyor"u "upgrade anahtarını kim tutuyorsa ona güven"e çevirir. Çıkış yolu: durdur →
geri çek → yeni bir kasa aç.

Sınırları açılışta doğrula, ve sonraki her `set_limits`'in geçtiği aynı fonksiyonda da
doğrula; böylece bir kasa sonradan bu sınırların ötesine yürütülemez. Eunomia
`0 < per-payment ≤ daily ≤ 16 × per-payment` şartını koşuyor (`#11 InvalidLimits`): son
sınır, ZK katmanı bir dönemde en çok 16 ödemeyi attest ettiği için var; harcama kapasitesi
kanıtlanabilecek olanı asla aşamaz. → [`contracts/treasury/src/lib.rs`](https://github.com/eunomia-finance/eunomia/blob/main/contracts/treasury/src/lib.rs) (`MAX_BATCH`)

**Bütün kurulum tek imzayla.** Kasayı deploy eden ve kurulumu (alıcılar, ajan oturumu,
yatırma, registry) sahibin imzaladığı tek çağrının alt çağrıları olarak çalıştıran bir
factory, yedi onayı bire indirir ve sonrasında **hiçbir yetki** tutmaz: yönetici yok, para
yok, oluşturduğu şeyde rol yok.
→ [`contracts/treasury_factory/src/lib.rs`](https://github.com/eunomia-finance/eunomia/blob/main/contracts/treasury_factory/src/lib.rs)

### 2.2 `pay()` içinde kontrol sırası

```rust
spender.require_auth();          // the Leash key while a session is active, else the root agent key
require_not_paused()?;           // #9
payee_allowed(&to)?;             // #2 whitelist, or #5 reputation gate (opt-in)
amount <= per_task_limit         // #3
session.spent + amount <= cap    // #10
rolling_24h + amount <= daily    // #4
free_balance >= amount           // #6 (escrow-locked funds don't count)
// effects first: record the spend, then transfer (checks-effects-interactions)
```

Her ret bir **tipli hata kodu**; asla bir string ya da çıplak panic değil. 2.5 kalıbını
mümkün kılan da bu. Aritmetik taşma kontrollü; muhasebe token transferinden önce yazılır,
yani başarısız bir transfer onu atomik olarak geri alır.

### 2.3 Takvim günü değil, kayan pencere

Gece yarısı sıfırlanan bir "günlük sınır", sınırın iki yanından 2× geçirir (23:59'da harca,
00:01'de yine harca). Eunomia **saatlik bucket'lar** tutar ve son 24'ünü toplar; aynı
bucket'lar ZK katmanına dönem toplamını (`period_spent`) da verir.

Storage TTL'lerine dikkat: arşivlenen bir bucket sıfır okunur ve pencereyi olduğundan ucuz
gösterir. Bucket'ları, onları okuyan her pencereden daha uzun süre canlı tut.

### 2.4 Ajanın anahtarı: ajan üretir, sahip sınırlar

Backend olmadan çalışan kimlik bilgisi:

1. Ajan kendi anahtar çiftini **kendi makinesinde** üretir (`eunomia-mcp init`). Gizli
   anahtar oradan çıkmaz.
2. Sahip tek bir şey imzalar: `set_session(agent_public_key, valid_until, cap)`.
3. Oturum aktifken ödeme yapabilen **tek** anahtar odur (kasanın kök ajan anahtarı da
   reddedilir) ve `valid_until` gelince kendiliğinden durur. `revoke_session` onu anında
   bitirir.

API anahtarı yok, sunucu tarafında sır yok; sızabilecek tek şey sınırlı, süreli bir anahtar.
Sahip hiçbir yere sır yapıştırmaz; ajan hiçbir zaman bir sahip anahtarı tutmaz.
→ [`packages/mcp/src/credential.ts`](https://github.com/eunomia-finance/eunomia/blob/main/packages/mcp/src/credential.ts)

### 2.5 Ajanın okuyabildiği retler

"İşlem başarısız" cevabı alan bir ajan hiçbir şey öğrenmez. `{ code: 2, name:
"PayeeNotWhitelisted" }` alan bir ajan doğru kişiden doğru şeyi isteyebilir. Üç aşamada
reddet, her aşamada **aynı kodlarla**:

| Aşama | Kod nereden gelir | Ödenen ücret |
| --- | --- | --- |
| `preflight` | Zincirin ifade edemediği şeyler: kimlik bilgisi yok, başka bir anahtara ait Leash, süresi dolmuş Leash | yok |
| `simulation` | Kontrat simülasyonda çalışır; hata metninden `Error(Contract, #N)` ayıklanır | yok |
| `onchain` | Durum simülasyon ile uygulama arasında değişti; kod, başarısız işlemin diagnostics'inden geri okunur | bir işlem ücreti |

→ [`packages/mcp/src/errors.ts`](https://github.com/eunomia-finance/eunomia/blob/main/packages/mcp/src/errors.ts)
· `eunomia-mcp pay --record-rejection` bir hash ücrete değdiğinde, retti ledger'a başarısız
bir işlem olarak yazar.

### 2.6 Sunucusuz istisnalar

Kurallar hayır dediğinde ajan sorabilmeli, sahip de bir sunucuya güvenmeden o isteğe güvenebilmeli.
Eunomia isteği **ajanın kendi Stellar hesabındaki bir veri kaydı** olarak yazar
(`manageData`, 56 baytlık bir yük: alıcı, tutar, görev, ret kodları, zaman). Oraya yalnızca
Leash anahtarı yazabilir; böylece sahibin paneli onu Horizon'dan okur ve başka hiçbir şeye
güvenmez.

Sahip sıradan bir zincir değişikliğiyle cevap verir: alıcıyı onayla, sınırı yükselt, devam
ettir, daha büyük bir Leash başlat. İstek, **kontratın ödemeyi kabul edeceği anda onaylanmış
sayılır**: sahteleyebileceğin bir onay bayrağı yok, çünkü bayrak yok.
→ [`packages/mcp/src/exceptionCodec.ts`](https://github.com/eunomia-finance/eunomia/blob/main/packages/mcp/src/exceptionCodec.ts)

### 2.7 x402 de aynı kapıdan geçer

Stellar'ın x402'si `exact` şemasını kullanır. Bir `402 Payment Required` cevabındaki
`accepts[]` girdisini talimat değil, ödeme *isteği* say: şemayı, ağı ve varlığın kasanın
kendi varlığı olduğunu kontrol et, sonra kasanın `pay()`'i üzerinden `payTo`'ya öde; her
diğer ödemeyle aynı politikaya tabi. Ajanın hesabından değil kasadan ödemek, bütçeyi
bağlayıcı tutan şey.
→ [`packages/mcp/src/x402.ts`](https://github.com/eunomia-finance/eunomia/blob/main/packages/mcp/src/x402.ts)
· resmi `@x402/stellar` istemcisiyle uyum: [`packages/x402`](https://github.com/eunomia-finance/eunomia/tree/main/packages/x402)

### 2.8 Ödemeleri göstermeden kuralların tuttuğunu kanıtla

Bir işletme kime ne kadar ödediğini yayınlayamaz; ama sahibinin, denetçisinin ya da karşı
tarafın harcamanın kuralların içinde kaldığını bilmesi gerekir. Kapanmış bir dönem için bir
Groth16/BN254 kanıtı, her ödemenin sınırın altında olduğunu, her alıcının yayınlanmış
listede olduğunu ve batch'in **kasanın kaydettiği toplama tam olarak eşit** olduğunu
gösterir; tutarlar ve alıcılar mühürlü kalır. Soroban'ın yerel BN254 pairing host
fonksiyonuyla zincirde doğrulanır.

Bize bir denetim bulgusuna mal olan ders: **kanıtı politikanın bir kopyasına değil, zincir
durumuna bağla.** İlk verifier'ımız kanıtları deploy anında sabitlenmiş bir politikaya karşı
kontrol ediyordu ve kanıtlanan tutarları gerçek ödemelere hiç bağlamıyordu; bir prover
uyumlu bir batch uydurup geçerli bir attestation basabiliyordu. Düzeltme: verifier'ın
politikası yok; sınırları, alıcı kökünü ve dönemin zincirdeki toplamını kasadan yeniden
okuyor ve devre batch'in o toplama eşit olmasını zorluyor.
→ [Gizli uyum](https://eunomia.finance/docs/zk) ·
[`circuits/circuits/compliance.circom`](https://github.com/eunomia-finance/eunomia/blob/main/circuits/circuits/compliance.circom)

### 2.9 Sahibin çıkışları asla kilitlenmez

`pause` harcamayı dondurur; `admin_withdraw` **durdurulmuşken bile** çalışır; sınırlar canlı
güncellenir; ajan anahtarı değiştirilebilir. Bu yolları harcama yolu kadar sıkı test et:
sahibin para çıkaramadığı bir kasa, fazla harcayan bir ajandan kötüdür.

---

## 3 · Eunomia ile entegre ol

Eunomia **Stellar mainnet**'te, beta olarak çalışıyor ve her kasada bir yatırma üst sınırı var.

| Ne yapmak istiyorsun | Şunu yap |
| --- | --- |
| 5 dakikada çalıştığını gör | [Dene](https://eunomia.finance/docs/try-it) · [Türkçe](https://eunomia.finance/docs/tr/try-it) |
| Bir MCP ajanını (Claude, Codex, Gemini, yerel bir model, …) Leash'e bağla | `npx -y eunomia-mcp@0.3.6 init --treasury <C…> --client <its program>` → sahip yazdırılan anahtarı yetkilendirir. [Ajanını bağla](https://eunomia.finance/docs/connect-your-agent) |
| Kendi TypeScript ajanından çağır | `import { contextFromEnv, payFromTreasury, readTreasury, computeBudget } from "eunomia-mcp"` — [SDK](https://github.com/eunomia-finance/eunomia/blob/main/packages/mcp/README.md#sdk) |
| Bir gizli token'ın transferlerini aynı alıcı kuralıyla sınırla | Eunomia Policy: bir OpenZeppelin Confidential Token `Policy`'si (`is_authorized(account, token)`) — [`contracts/policy`](https://github.com/eunomia-finance/eunomia/tree/main/contracts/policy) |

Kontrat adresleri, hata kodları ve her sürümün neyi kanıtladığı:
[Kontratlar ve adresler](https://eunomia.finance/docs/contracts)
· [`DEPLOYMENT.md`](https://github.com/eunomia-finance/eunomia/blob/main/DEPLOYMENT.md).

---

## 4 · Bedelini ödediğimiz tuzaklar

- **`getEvents` senin aralığını değil, bir dilimi tarar.** Herkese açık RPC çağrı başına
  kabaca 10,000 ledger'a bakar ve o dilimde hiç event olmasa bile bir cursor döner. "Limitten
  az event" bitti demek değil: cursor'ın ledger'ı uca erişene kadar sayfala. (120,960
  ledger'lık bir pencere, ilk çağrıda 0 event + bir cursor döndü.)
- **Herkese açık RPC yaklaşık 7 günlük event tutar.** Event'lerden yeniden kurduğun her şey
  (Eunomia'nın alıcı listesi) yerel bir cache'e ve her öğe için zincirde kesin bir kontrole
  (`is_payee`) ihtiyaç duyar: liste bir kolaylık, doğruluk kontrolde.
- **Üretilmiş binding'ler sana boş bir hata verebilir.** Bir kontrat `Err`'i, TypeScript
  binding'lerinden boş bir mesajla geldi; kod yalnızca simülasyon hata metninde
  `Error(Contract, #N)` olarak duruyordu. Onu ayıkla ve ret yolunu mock'a değil canlı ağa
  karşı test et.
- **`xdr.ContractEventBody.v0` yok.** JS SDK'sında `new xdr.ContractEventBody(0, …)` ile
  oluştur.
- **SDK'yı bilerek yükselt.** `@stellar/stellar-sdk` v17 kırıcı bir sürüm; Eunomia `^16`'yı
  sabitliyor ve bir caret aralığıyla değil, bilerek geçecek.
- **Açık bir istisna isteği** kapanana kadar ajan hesabının rezervinden **0.5 XLM** tutar
  (bir veri kaydı). Açtığını kapat.

---

## 5 · Bu playbook'un kapsamadıkları

- **Mainnet'te ZK.** ZK trusted setup'ı tek taraflı bir geliştirme setup'ı; verifier mainnet'e
  konmadan önce çok taraflı bir tören gelecek.
- **Ödemeden önce kanıt.** ZK katmanı bir dönem kapandıktan *sonra* attest eder; `pay()`
  bir kanıtı beklemez.
- **Transfer seviyesinde gizlilik.** Açıklanmış alıcılara yapılan ödemeler token katmanında
  görünür kalır; onları saklamak shielded-pool / gizli token kolunun işi.
- **Bir denetim.** Kontratlar, bulguları ve düzeltmeleri
  [`SECURITY.md`](https://github.com/eunomia-finance/eunomia/blob/main/SECURITY.md)'de
  kayıtlı iç incelemelerden geçti; bağımsız bir denetim değil.
