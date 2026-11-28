# Bir şey çalışmıyorsa

Geliştiricilerin ajan bağlarken ve kasa kullanırken takıldığı sorunlar burada: sebebi ve ne yapacağın. Uygulama ya da ajan tam bir mesaj gösteriyorsa tırnak içinde aynen verdik. Kurulum sorunları `docs/EVIDENCE-SOW2.md` dosyasında kayıtlı oturumlardan geliyor.

Kuralların kendisi ve hata kodları için [Kurallar](/tr/rules) sayfasına bak.

## Kurulum

### Claude Desktop'ta Eunomia araçları görünmüyor

`init --client claude-desktop` hatasız bitti ama sunucu Claude Desktop'ta yok.

- Sebep: Claude Desktop config'ini, eski `init`'in yazmadığı bir klasörde tutuyor ve kapanırken dosyayı yeniden yazıyor.
- Ne yapmalı: `init`'i çalıştırmadan önce Claude Desktop'ı tamamen kapat (Ajan sayfası da bunu söylüyor), `init`'i güncel sürümle yeniden çalıştır, sonra Claude Desktop'ı yeniden aç. 0.3.5'ten beri `init`, paketlenmiş Windows kurulumunun kendi klasörüne de yazıyor. `init` Claude Desktop'ın açık olup olmadığını henüz kontrol etmiyor. Araçlar hâlâ yoksa repodaki `scripts/fix-claude-desktop.js` dosyayı iki geliştiricide bulup düzeltti.

### Komutu sohbete yapıştırdım ya da `npx` bulunamıyor

- Sebep: komut Claude sohbet penceresine değil, ajanın makinesindeki bir terminale ait. Ayrıca Node.js 20 ya da daha yeni bir sürüm lazım.
- Ne yapmalı: bir terminal aç (Windows'ta: Başlat, sonra PowerShell), Node.js'in kurulu olduğuna bak (nodejs.org) ve komutu oraya yapıştır.

### Gemini CLI sunucuyu listeliyor ama bağlanmıyor

- Sebep: Gemini CLI sunucuya sadece güvendiğin bir klasörde bağlanıyor.
- Ne yapmalı: o klasörde `gemini trust` çalıştır, sonra yeni bir oturum başlat.

### Claude Code `fund_float` çalıştırmıyor

- Sebep: auto modda Claude Code, sen izin verdiğini söyleyene kadar `fund_float`'ı riskli bir işlem sayıp engelliyor. Bu Claude Code'un kendi kontrolü, Eunomia'nın değil.
- Ne yapmalı: Claude Code'a izin verdiğini söyle. Ajan ne yazacağını söyler.

### "Bu passkey ile açılmış bir kasa yok…"

Cüzdanın var, giriş ekranındaki küçük *Daha önce passkey ile kasa açtım — gir* linkine bastın ve bu mesajı gördün.

- Sebep: o link passkey ile açılmış kasalar için. Bir cüzdan uygulamasıyla açılan kasa passkey ile açılamaz.
- Ne yapmalı: *Cüzdanım var* altındaki *Cüzdanı bağla*'yı kullan. Kasayı gerçekten passkey ile açtıysan bu sitede oluşturduğun passkey'i seç ya da kurtarma kodunla *Passkey'imi kaybettim — erişimi geri yükle*'yi kullan.

### Sınırlar koyarken reddediliyor

- "Tek ödeme sınırı günlük sınırı geçemez." Tek ödeme sınırını düşür ya da günlük sınırı yükselt.
- "Günlük sınır, tek ödeme sınırının 16 katından fazla olamaz — …" Tek ödeme sınırını yükselt ya da günlük sınırı düşür. Mesaj hangi sayıları kullanacağını söylüyor.

### Para yatırma reddediliyor

"Kasa mevcut tavanı aşardı — bu beta her kasada sınırlı tutar tutuyor." Beta bir kasayı 500 XLM ya da 100 USDC ile sınırlıyor. Tavan bakiyenin tamamını sayar ve açılmış bir kasada yükseltilemez. Daha az yatır ya da önce biraz para çek.

## Ajan ödeme yapamıyorsa

### Ajan ödeme yapamadığını söylüyor

Ajandan `check_budget` çalıştırmasını ve `blockers` alanını okumasını iste (ya da `npx -y eunomia-mcp@0.3.6 status --treasury <C…>` çalıştır). Her blocker tek bir sebebi söyler:

| `check_budget` diyor ki | Ne demek | Ne yapmalı |
| --- | --- | --- |
| "The treasury has no free balance — the owner must fund it." | Kasa boş. Ajan sayfası da "Kasan boş." diye uyarır. | **Genel bakış**, *Para yatır*. |
| "No active Leash for this treasury…" | Bu ajanın anahtarı için çalışan Leash yok. | **Ajan**, *Ajanı bağla*. |
| "The Leash expired at …" | Leash'in süresi doldu. | **Ajan**'dan yenisini başlat. |
| "The Leash's spending cap is used up…" | Leash'in tavanı bitti. | İptal et, sonra daha büyüğünü başlat. |
| "The active Leash belongs to another agent…" | Leash'in verildiği anahtar bu ajanın değil. | İptal et, sonra bu ajanın anahtarını bağla. |
| "Treasury is paused by its owner…" | Harcamayı sen durdurdun. | **Ayarlar**, *Harcamayı devam ettir*. |
| "The treasury's rolling 24h limit is reached…" | Günlük sınır doldu. | Harcamanın pencereden düşmesini bekle ya da sınırı yükselt. |
| "This month's budget is used up…" | Aylık bütçe bitti. | Ayın dönmesini bekle ya da bütçeyi yükselt. |

`check_budget` alıcıya bakmaz. `blockers` boş olduğu halde ödeme reddediliyorsa adres için `check_payee`'ye sor (hata `2`), ya da alıcının aylık tavanına (hata `14`) ve görev bütçesinin alıcı listesine (hata `17`) bak. Bir sınırı aşan ödeme [Kurallar](/tr/rules) sayfasındaki kodla reddedilir ve ajan sana `request_exception` ile sorabilir.

### Ödeme `#13` ile reddediliyor

- Sebep: alıcının, kasanın token'ı için trustline'ı yok, bu yüzden token kontratı reddediyor. Bu token'ın hatası, kasanın değil. Alıcıyı onaylamak ya da sınırları yükseltmek yardım etmez.
- Ne yapmalı: alıcının sahibi trustline ekler, ya da sen başka bir adrese ödersin. Ajanın kendi adresi de bu duruma bir örnek: `fund_float` bir tane ekleyene kadar hesabında USDC trustline'ı yok.

### Sweep `txInsufficientFee` ile reddedildi

- Sebep: 0.3.5'ten önce ajan en düşük işlem ücretini teklif ediyordu ve ağ yoğundu.
- Ne yapmalı: `init`'i güncel sürümle yeniden çalıştır. Ajanın anahtarı korunur, yani yeniden imzalanacak bir şey yok. Sonra `sweep_float`'ı tekrar çalıştır.

### `pay --record-rejection` reddin kaydedilemeyeceğini söylüyor

`--record-rejection` bir reddi ledger'a kaydeder. Bunun için önce aynı alıcıya yapılan bir stroop'luk ödemenin geçmesi gerekir. Bu deneme ödemesi de reddedilirse "probe simulation failed — the refusal cannot be recorded for this payee" diyerek durur.

- Yani sadece onaylı bir alıcıya yapılan reddi kaydedebilir, mesela bir sınırı aşan tutar. Listende olmayan bir alıcıya yapılan ödeme kaydedilemez.
- Alıcının aylık tavanı ya da aylık bütçe tamamen dolmuşsa deneme ödemesi bile reddedilir ve mesaj bunu söyler.
- Ne yapmalı: onaylı bir alıcı ve bir sınırı aşan tutar kullan.

## Servis satın alma

### Katalogdaki bir servis ödeme almıyor ya da hata veriyor

Listede olması doğrulandığı anlamına gelmez. Katalogdaki bir uç çalışmayabilir: 28 Kasım 2026'da bir geliştiricinin ajanı `stablephone_call`'ı denedi, servis aramayı tamamlamadı, hiçbir ödeme tahsil edilmedi ve float kasaya geri döndü. `call_service` `paymentHandedOver` döndürürse `collectableUntil` zamanına kadar yeniden deneme ve paranın çıkıp çıkmadığına `float_status` ile bak. Sonra `sweep_float` çalıştır.

### `call_service` reddediliyor

Ret, her ödeme seçeneğini ve neden geçmediğini listeler. Sık görülen sebepler: onaylı alıcı olmayan bir `payTo`, `maxPrice`'ı ya da `EUNOMIA_MAX_PRICE`'ı aşan fiyat, fazla küçük bir float (önce `fund_float`) ya da artık çalışmayan bir Leash. Alıcıları olmadan onaylanan bir görev bütçesi onları alıcı yapmaz: **Ödemeler**'den ekle.

## Hata değil, uyarı

Yeni bir hesaba para yatırılınca birkaç saniye sonra, benzer görünen adresler ona 0.0001 XLM gönderebilir. Bu adreslerin ilk ve son karakterleri gönderenin ve ajanının adresiyle aynıdır. Buna adres zehirlemesi (address poisoning) deniyor: işlem geçmişinden bir adres kopyalamanı umuyorlar. İşlem geçmişinden asla adres kopyalama. Adresi uygulamadan al ve uçlarına değil, adresin tamamına bak.
