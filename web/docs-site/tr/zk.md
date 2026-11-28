# Gizli uyum (ZK)

Bir işletme kime ne kadar ödediğini herkese açık bir defterde yayınlayamaz; ama sahibinin,
denetçisinin ya da karşı tarafın harcamanın kuralların içinde kaldığını bilmesi gerekir.
Eunomia'nın cevabı: **uyumu kanıtla, başka hiçbir şeyi açıklama.**

::: info Mainnet betada yok
Verifier henüz mainnet'te yayında değil. Trusted setup'ı tek taraflı bir geliştirme
setup'ı; mainnet verifier'ı için önce çok taraflı bir tören gerekiyor. Aşağıdaki her şey
mainnet'ten önce uçtan uca kurulup doğrulandı.
:::

## Ne kanıtlanıyor

Compliance Verifier kontratının **zincirde** doğruladığı bir Groth16 (BN254) kanıtı, kapanmış
bir dönemin ajan ödemelerinin (en çok 16'lık bir batch) politikaya uyduğunu attest eder:

- her ödeme ≤ tek ödeme sınırı,
- batch toplamı ≤ günlük sınır,
- her alıcı ∈ kasanın yayınlanmış alıcı listesi (bir Poseidon Merkle kökü),
- batch toplamı, kasanın o dönemde gerçekte oynattığı toplama **eşit**,

**tek bir tutarı ya da alıcıyı açıklamadan.** Ödemeler `Poseidon(amount, payee, salt)` olarak
taahhüt edilir; zincire yalnızca taahhütler ve kanıt gider.
Public signal'ler: `[dailyLimit, perTaskLimit, whitelistRoot, periodId, periodSpent, commitments[16]]`.

## Verifier neden yalnızca bir matematik kontrolü değil, "sağlamlaştırılmış"

- **Bir kopyaya değil, zincir durumuna bağlı.** Verifier'ın kendine ait bir politikası yok.
  Çağrıda adı geçen kasa için sınırları, yayınlanmış alıcı kökünü ve dönemin zincirdeki
  toplamını yeniden okur ve her public signal bunlarla eşleşmek zorundadır
  (`#4 PolicyMismatch`, `#9 SpendMismatch`). Kendi seçtiği bir politikaya dair ya da hiç
  olmamış bir batch'e dair bir kanıt attest edemez. Yalnızca o kasanın yöneticisi kanıt
  gönderebilir.
- **Dönemler kapanır ve yalnızca ileri gider.** Bir dönem attest edilmeden önce bitmiş
  olmalı (`#6`) ve her kasanın dönemleri kesin olarak ilerler (`#8`); uyumlu bir kanıt,
  sonraki bir dönemi örtmek için yeniden oynatılamaz. Replay (`#8`) da uydurma batch (`#9`)
  da mainnet'ten önce zincirde reddedildi.
- **Hata durumunda kapanan girdi doğrulaması.** Bozuk kanıt ya da sinyal uzunlukları ve
  kanonik olmayan alan kodlamaları, tanımsız davranış yerine tipli hatalarla durur.

## Bir attestation'ı kendin kontrol et

Tek komut, anahtar yok, ZK araçları yok: zincirdeki verifier'dan bir attestation işleminin
içindeki kanıta Groth16 kontrolünü yeniden yaptırır ve her public input'u kasanın kendi
sınırları, alıcı kökü ve kayıtlı toplamıyla karşılaştırır:

```bash
git clone https://github.com/eunomia-finance/eunomia && cd eunomia/packages/prover && npm install
npx tsx src/check-attestation.ts --tx <attestation tx hash>
```

Alıcı kökü gerçek Stellar adreslerinden kurulur: bir alıcının alan elemanı, adresinin
SHA-256'sının en üstteki 248 biti; ağaç sıralı küme üzerine kurulur ve kök yayınlanmadan
önce her üyenin kasanın `is_payee` fonksiyonuyla onaylanması gerekir.

## Dürüst kapsam

- ZK katmanı bugün **olaydan sonra** attest ediyor: `pay()` henüz kanıt şart koşmuyor. Gizli
  uyumu ödeme akışına bağlamak (varsayılan olarak gizli) yol haritası işi; bkz.
  [Yol haritası](/tr/roadmap).
- Ödeme açıklanmış alıcılara gerçek token taşıyorsa bu transferler token kontratı
  katmanında görünür kalır; transfer seviyesinde gizlilik shielded-pool kolunun işi.
- Groth16 setup'ı tek taraflı bir geliştirme setup'ı; çok taraflı bir tören, verifier'ı
  mainnet'e koymanın ön şartı.

## Birlikte çalışma: gizli token'lar için bir politika olarak Eunomia

Eunomia'nın alıcı kapısı, bir OpenZeppelin Confidential Token `Policy`'si olarak da
paketlenmiş (`is_authorized(account, token) → bool`). Bir gizli token'ın uyum politikası
olarak bağlandığında, her *gizli tutarlı* transfer yine Eunomia'nın onayladığı alıcılarla
sınırlı kalır: **gizli token tutarı saklar; Eunomia alıcıyı sınırlar.**

## Araç zinciri

Circom + snarkjs (Groth16/BN254) · Poseidon taahhütleri · herkese açık Hermez powers-of-tau ·
`soroban-verifier-gen` ile üretilen zincir üstü verifier, Soroban'ın yerel
`bn254_multi_pairing_check` host fonksiyonlarıyla doğrulanır.
