# Senin kontrollerin

Kasa açıldıktan sonra neler yapabileceğin burada: her kontrol uygulamanın neresinde, adı ne, hangi kontrat fonksiyonunu çağırıyor. Buradaki her işlemi sen imzalarsın. Ajan bunların hiçbirini yapamaz ve hiçbiri ajanın anahtarına ihtiyaç duymaz.

Her sınırın ne demek olduğunu ve sınıra çarpınca ajanın ne gördüğünü görmek için [Kurallar](/tr/rules) sayfasına bak.

## Para

| Ne yapmak istiyorsun | Nerede | Neye basıyorsun | Kontrat fonksiyonu |
| --- | --- | --- | --- |
| Para yatırmak | **Genel bakış** | *Para yatır*, tutarı gir, sonra *Yatır* | `deposit` |
| Para çekmek | **Ayarlar**, *Sahibin çıkış yolları* | *Çek* (alanlar: *Kime*, varsayılanı cüzdanın, ve *Tutar*) | `admin_withdraw` |

Bakiye betadaki yatırma tavanını (500 XLM ya da 100 USDC) aşacaksa `deposit` `16` hatasıyla reddedilir. Geri çekme sadece serbest bakiyeyi alır ve kasa durdurulmuşken de çalışır. USDC kasasında bir `G...` hesabı, geri çekmeyi ancak USDC trustline'ı olduktan sonra alabilir. Passkey cüzdanının buna ihtiyacı yok.

## Sınırlar

| Ne yapmak istiyorsun | Nerede | Neye basıyorsun | Kontrat fonksiyonu |
| --- | --- | --- | --- |
| Günlük ve tek ödeme sınırını değiştirmek | **Ayarlar**, *Sınırlar* | *Yeni günlük sınır*, *Yeni ödeme başı sınır*, sonra *Sınırları güncelle* | `set_limits` |
| Aylık bütçe koymak ya da kaldırmak | **Ayarlar**, *Aylık* | *Aylık sınırı koy* (`0` kaldırır) | `set_monthly_limit` |
| Bir alıcıya aylık tavan koymak | **Ayarlar**, *Bir alıcıya aylık tavan koy* | *Tavan konacak alıcı*, tavan, sonra *Tavanı koy* (`0` kaldırır) | `set_payee_cap` |

Sınır değişiklikleri hemen geçerli olur. Sınır güncellemeleri gelmeden önce açılmış bir kasada "Bu eski bir kasa — sınırı değiştirmek için yeni kasa gerekir." yazar ve sınırlar değiştirilemez: değiştiriciden yeni bir kasa aç.

## Alıcılar

| Ne yapmak istiyorsun | Nerede | Neye basıyorsun | Kontrat fonksiyonu |
| --- | --- | --- | --- |
| Alıcı onaylamak | **Ödemeler** | *Alıcı onayla*, adresi yapıştır, sonra *Alıcı ekle* | `add_payee` |
| Alıcıyı çıkarmak | **Ödemeler**, *Onaylı alıcılar* | Adresin yanındaki *çıkar* | `remove_payee` |

USDC kasasında bir adresin USDC trustline'ı yoksa uygulama uyarır, çünkü token o adrese yapılan her ödemeyi reddeder (`13` hatası). Yine de onaylamak istersen *Alıcı ekle*'ye bir daha bas. Onaylı alıcı, sen çıkarana kadar onaylı kalır.

## Durdurma ve devam ettirme

**Ayarlar**'da *Harcamayı durdur* bütün ajan ödemelerini reddeder (`set_paused`). Aynı düğme sonra *Harcamayı devam ettir* olur. Durdurulmuşken geri çekme ve iptal yine çalışır.

## Ajanın

| Ne yapmak istiyorsun | Nerede | Neye basıyorsun | Kontrat fonksiyonu |
| --- | --- | --- | --- |
| Ajan bağlamak | **Ajan** | Yazılan komutu ajanın makinesinde çalıştır, *Ajan adresi*'ni yapıştır, *En fazla* ve *Saat*'i ayarla, sonra *Ajanı bağla* | `add_payee` (ajanın adresi; kutu işaretliyse kataloğun iki adresi de), sonra `set_session` |
| Kasayı açarken ajan bağlamak | Kurulum ekranı | *+ Şimdi bir ajan bağla* | Aynısı, kasayı açan tek imzanın içinde |
| Ajanın yetkisini iptal etmek | **Ajan** | *Ajanın yetkisini iptal et* | `revoke_session` |
| Aynı ajanı başka bir istemcide ya da yeni sürümden sonra kullanmak | **Ajan**, *Aynı ajan, başka program ya da yeni sürüm* | Yazılan komutu ajanın makinesindeki terminalde yeniden çalıştır | Yok. `init` ajanın anahtarını korur. |

*Ajanı bağla* ayrıca ajanın hesabını, cüzdanından 3 XLM göndererek açar (passkey sahibi XLM'i herhangi bir cüzdandan gönderir). Bu sıradan bir Stellar ödemesi, kasa çağrısı değil. Her adım için bir kez imzalarsın. Birini reddedersen düğmeye yeniden bas, kaldığın adımdan devam eder.

Yeni bir Leash başlatmak çalışanın yerini alır ve harcananı sıfırlar. İptal hemen geçerli olur. Bütün adımlar için [Ajanını bağla](/tr/connect-your-agent) sayfasına bak.

## Ajan sana sorunca

**Bir istisna isteği.** Kurallar bir ödemeyi reddedince ajan istek açabilir. İstek **Onaylar** sayfasında görünür: tutar, alıcı, kontrat hatası ve durum (*bekliyor* ya da *artık ödenebilir*). Ne yapacağın hataya bağlı:

| Hata | Sayfa ne sunuyor |
| --- | --- |
| `2` veya `5` (alıcı) | Adresi kendi kaynağından *Ödemek istediğin adres*'e yapıştır, sonra *Bu alıcıyı onayla* (`add_payee`). Düğme, yapıştırdığın adres ajanın verdiğiyle aynıysa çalışır. |
| `9` (durdurulmuş) | *Kasayı devam ettir* (`set_paused`) |
| `3`, `4` | Bir not: sınırları **Ayarlar**'dan yükselt |
| `10` | Bir not: iptal et, sonra daha büyük bir Leash başlat |
| `6` | Bir not: kasayı **Genel bakış**'tan doldur |
| `14`, `15` | Bir not: aylık sınırı ya da alıcı tavanını **Ayarlar**'dan yükselt |
| `17` | Bir not: adı bu alıcıyı içeren bir bütçeyi onayla |

Bir istek ancak kontrat ödemeyi kabul edeceği zaman *artık ödenebilir* olur. Ayrı bir onay bayrağı yok, "reddet" düğmesi de yok.

**Bir görev bütçesi isteği.** Ajan sana bir link verir. Link, isteği **Onaylar** sayfasında açar: tutar (*En fazla*), süre (*Süre*), ajanın anahtarı ve alıcılar (*Sadece şunlara ödeyebilir*). Anahtar bu kasa için yeniyse önce onu yapıştır. Sonra *Onayla*'ya bas (`set_budget`; 25 Aralık 2026'dan önce açılan kasada `set_task_budget`) ya da *Reddet*'e. Bütçe hiçbir alıcıyı onaylamaz: önce her birini **Ödemeler**'den ekle. Onaylamak o ajanın eski bütçesinin yerini alır; öteki ajanların bütçesi değişmez. Link 24 saat geçerli.

**Bekleyen bir ödeme.** [Ekip kasasında](/tr/team-treasury), koyduğun tutarın üstündeki ya da onaylamadığın bir alıcıya giden ödeme de aynı sayfada bekler. [Onaylar](/tr/approvals) sayfasına bak.

## Passkey sahipleri

Kasayı passkey ile açınca uygulama bir kez *Save your recovery code* ekranını gösterir. *Copy* ya da *Download .txt* ile al, internetten uzak bir yerde sakla, sonra *I saved it — finish setup*'a bas. Bu kod kasandan para harcayamaz, ama elinde olan herkes hesabının anahtarını değiştirebilir.

Passkey'ini kaybedersen giriş ekranında *Passkey'imi kaybettim — erişimi geri yükle*'yi kullan, kodu yapıştır ve *Restore with a new passkey*'e bas. Yedekleme adımı iki kez başarısız olursa uygulama yedeksiz devam etmeni önerir ve yedeği sonradan henüz ekleyemeyeceğini söyler.

Kasayı başka bir cihazda açmak için aynı cüzdan ya da passkey ile gir. **Ayarlar**'da *Stellar'da yedekli* bunun mümkün olup olmadığını gösterir; değilse *Stellar'da yedekle* düzeltir.

## Yapamadıkların

- Kasa kontratını upgrade etmek. Bilerek upgrade giriş noktası yok. Çıkış yolu: *Harcamayı durdur*, *Çek* ve yeni bir kasa. [Güvenlik](/tr/security) sayfasına bak.
- Açılmış bir kasanın yatırma tavanını yükseltmek. Kasa açılırken sabitlenir.
