# Yol haritası

Eunomia **Stellar mainnet'te, beta olarak** çalışıyor ve **Stellar üzerinde mainnet ajan
ödemeleri altyapısı** olmaya doğru büyüyor. Kilometre taşları tarihe değil sıraya bağlı:
her biri bir sonrakini açar ve her biri zincirde ya da repoda doğrulanabilir.

## M1 — Çekiş *(tamamlandı, mainnet'ten önce)* ✅

Sınırlı kasa + kullanıcı başına ürün + ZK uyum katmanı · analitik, uygulama içi geri
bildirim ve zincirde etkinlik kaydı (kullanım kanıtı) · zincirde işlem yapmış 10+ gerçek
kullanıcı cüzdanı · yayınlanmış geri bildirim özeti.

## M2 — Ajan altyapısı *(tamamlandı)* ✅

- **Leash oturumları** — kasa başına süreli, harcama sınırlı ajan anahtarları, açılır
  pencere olmadan imza, anında iptal; aktifken tek harcayan.
- **Yaşam döngüsü** — durdur/devam ettir, yönetici geri çekme, canlı sınır güncelleme, ajan
  değiştirme (kontrat bilerek upgrade edilemez kalır).
- **Treasury Registry** — sahibin cüzdanıyla zincirde bulma ve kurtarma.
- **Kayan 24 saatlik pencere** — sabit UTC gününün sınırındaki 2× harcamayı kapattı.

## M2.5 — Herkes başlayabilir, her ajan bağlanabilir *(tamamlandı)* ✅

- **Passkey ile başlama** — Face ID, parmak izi ya da cihaz PIN'iyle kasa aç ve yönet:
  kurulacak cüzdan yok, kurtarma kelimesi yok. Passkey bir Stellar akıllı cüzdanını
  yönetir ve ücretleri sponsor öder; custody el değiştirmez.
- **Tek imzalı kurulum** — treasury factory deploy eder, kuralları koyar, alıcıları onaylar,
  Leash'i başlatır, para yatırır ve kaydeder; hepsi atomik.
- **npm'de [`eunomia-mcp`](/tr/connect-your-agent)** — her MCP ajanı bütçesine bakar, öder,
  x402 gereksinimlerini karşılar ve sahipten istisna ister; retler kontratın kendi hata
  kodlarıyla gelir.
- **Kanıtlanmış bir SEP-6 fiat rampası**, sandbox bir anchor'a karşı (TRY girişi, kasaya
  USDC, ve geri çıkış). Production anchor gelene kadar mainnet geçişinde uygulamadan
  çıkarıldı.
- **Zincir durumuna bağlı kanıtlar** ve **üçüncü, tam kapsamlı bir güvenlik incelemesi**.

## M3 — Mainnet beta *(devam ediyor)*

Treasury v4 (aylık bütçe, alıcı sınırları, görev bütçeleri, yatırma üst sınırı) · factory,
`eunomia-mcp` ve relay'in incelemesi, yüksek ve orta bulgular kapatıldı · hız sınırı ve
günlük ücret bütçesiyle sınırlı bir relay · içinde anahtar olmayan, yalnızca mainnet'e
bakan bir uygulama · sahibin cüzdanından yatırılan Circle **USDC** · factory ve registry'nin
betanın yatırma üst sınırıyla **mainnet deploy**'u (2026-10-24), tamam. Sırada: ajan
hesapları için ücret sponsorluğu · sınır kalkmadan önce **harici denetim** · çok taraflı
bir **trusted setup töreni**, ardından mainnet'te ZK verifier'ı.

## M4 — Ekosistem entegrasyonları

Üretimde **ERC-8004 itibar sistemi** (trionlabs/stellar-8004), itibarla kabul edilen
alıcılar için daha düşük bir sınırla · **SEP-45'li production SEP-6 anchor'ı** · **ölçekte
x402**: kasadan, USDC fiyatlı gerçek ajan API'lerine ödeme · ajanın retlerinin sahibin karar
defterinde görünmesi · `eunomia-mcp` üstünde ajan platformu skill'leri (OpenClaw / ClawHub)
· ödeme akışına bağlı ZK uyum, OpenZeppelin Confidential Token'larla birlikte çalışacak
şekilde · daha fazla on-ramp: aynı SEP-6 istemcisi, başka para birimlerindeki anchor'lara
karşı.

## M5 — Büyüme ve sürdürülebilirlik

50+ aktif kullanıcı cüzdanı · gerçek kullanıcılarla doğrulanmış gelir modeli (varsayımla
değil kullanım verisiyle karara bağlanır) · ekosistem ortaklıklarının resmileşmesi.

---

**Neredeyiz:** M1, M2 ve M2.5 tamamlandı; M3 devam ediyor. Kontratlar mainnet'te, sınırlı
bir betada. İlerlemeyi
[commit geçmişinden](https://github.com/eunomia-finance/eunomia/commits/main) ve
[`CHANGELOG.md`](https://github.com/eunomia-finance/eunomia/blob/main/CHANGELOG.md)'den
takip edebilirsin.
