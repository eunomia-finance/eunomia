# Ajanın ne satın alabilir

Ajan, ücretli servislerden oluşan bir katalogdan web API'leri için ödeme yapabilir: bir sayfayı okumak, görsel üretmek gibi. Bu sayfada bir alışverişin nasıl işlediğini, ajanın neden kendi hesabındaki küçük bir bakiyeden (float) ödeme yaptığını ve `call_service`'in imzalamadan önce neleri kontrol ettiğini anlatıyoruz. Bir de kendimizin ödediği fiyatlarla sadece okuduklarımızı listeliyoruz.

Servis satın almak, [Ajanını bağla](/tr/connect-your-agent) sayfasındaki araçları kullanır. Kasanın ajana gönderebileceği tutarın sınırları [Kurallar](/tr/rules) sayfasında.

## Katalog

Katalog ROZO MPP Router: Stellar mainnet'te USDC kabul eden ücretli HTTP API'leri. Ajan kataloğu `find_services` ile arar (ücretsiz). `query`, `category` ve `verifiedOnly` ile filtreleyebilir, 1 ile 25 arası sonuç isteyebilirsin. Her sonuçta çağrılacak `url` ve `method`, fiyat, ödemenin gittiği adres (`payTo`) ve ROZO'nun o rotadan kendisinin ödeme yapıp yapmadığı var.

Rotaların hemen hepsi tek bir router adresine öder. Uygulama, Stellar veri rotaları için ikinci bir adres de biliyor. Ajan bir rotaya ancak `payTo` adresi kasanda onaylı bir alıcıysa ödeme yapabilir.

## Float neden var

Stellar'ın x402 ve MPP ödeme servisleri normal bir hesaptan ödeme alır. Kontrat kasası ödeyen taraf olamaz. O yüzden ajan, kendi hesabındaki küçük bir bakiyeden öder; buna "float" diyoruz. Float hareket ettikten sonra kontratın korumasında değil, bu yüzden küçük ve kısa ömürlü tutulur.

| Adım | Araç | Ne yapar |
| --- | --- | --- |
| 1 | `fund_float` | Kasadan ajanın kendi hesabına bir tutar taşır. Ajan adresine yapılan sıradan bir `pay()` bu, yani [Kurallar](/tr/rules) sayfasındaki her sınır geçerli. O adrese koyduğun aylık tavan da dahil. |
| 2 | `call_service` | Bir servise tek istek atar ve onun `402` cevabını float'tan öder. |
| 3 | `sweep_float` | Kalanı kasaya geri gönderir. Tutar vermezsen hepsini gönderir. |
| İstediğin an | `float_status` | Float'ın bakiyesini ve `call_service`'in neler aldığını gösterir: servis, fiyat, alıcı, işlem hash'i. |

Ajanın hesabının ilk `fund_float`'tan önce yaklaşık 3 XLM'e ihtiyacı var: hesap rezervi, USDC trustline'ı ve işlem ücretleri. **Ajanı bağla** bunu cüzdanından gönderir. Passkey sahibi herhangi bir cüzdandan gönderir. USDC trustline'ını ajan, ilk float'ı doldururken kendisi ekler ve bu, hesaba 0,5 XLM rezerv maliyeti getirir.

XLM kasasında float ile hesabın kendi XLM'i aynı bakiye. Orada tutar vermeden `sweep_float` reddedilir; ajanın tutarı söylemesi gerekir.

Float'ı sınırlamak için ajanın kendi adresine aylık tavan koy: **Ayarlar**, *Bir alıcıya aylık tavan koy*. Sayfa şunu söylüyor: "Cap your agent's own address to bound what it can hold outside the treasury." (Ajanın kasanın dışında tutabileceği parayı sınırlamak için kendi adresine tavan koy.)

## `call_service` imzalamadan önce neye bakar

Aşağıdakilerin hepsi doğru değilse hiçbir şey imzalanmaz.

**İstek**

- URL `https` kullanır, `localhost`, `*.localhost` ya da `*.internal` değildir ve sadece herkese açık adreslere çözülür. Loopback, özel ağ, link-local ve benzeri aralıklar reddedilir.
- Host, operatörün izin verdiği bir host'tur. Varsayılan, kataloğun host'u. Başka host'ları `EUNOMIA_SERVICE_HOSTS` ile virgülle ayırarak verirsin; her host'a izin vermek için `*` yaz.
- Yönlendirmeler (redirect) hiçbir zaman takip edilmez.
- Servis `402` olmadan cevap verirse hiçbir şey ödenmez ve cevap olduğu gibi döner.

**Senin iznin**

- Kasa durdurulmamıştır ve durdurma durumu okunabilmiştir.
- Bu ajan için çalışan bir Leash vardır. Leash bittiyse, sen iptal ettiysen ya da başka bir ajana aitse float harcanamaz. O zaman ajan `sweep_float` çalıştırmalı.

**Servisin sunduğu her ödeme seçeneği** (bunların hepsini geçen en ucuz seçenek imzalanır)

- Şema `exact`, ağ kasanın ağı ve varlık kasanın token'ı.
- Tutar pozitif bir tam sayı.
- Fiyat `maxPrice` içinde; bu, ajanın o çağrı için söylediği tutar.
- Fiyat `EUNOMIA_MAX_PRICE` içinde; bu, operatörün çağrı başına tavanı.
- Fiyat kasanın tek ödeme sınırı içinde.
- Fiyat float'ta olandan fazla değil.
- `payTo` kasanın onaylı bir alıcısı ve görev bütçesi varsa bütçenin adını verdiği alıcılardan biri.
- Servis, ödemenin en fazla 300 saniye boyunca tahsil edilebilir kalmasını istiyor ve bu tam sayı.
- Aynı servise ve aynı adrese yapılmış önceki bir ödeme, tahsilat bildirilmeden hâlâ tahsil edilebilir durumda değil.

`call_service` günlük sınıra, aylık bütçeye ve alıcı tavanına bakmaz. Bunlar float doldurulurken uygulanır.

Servis imzalı bir ödemeyi alıp tahsilat bildirmezse sonuçta `paymentHandedOver` ve bir `collectableUntil` zamanı yazar. Ajan o zamandan önce yeniden denememeli. Paranın çıkıp çıkmadığını `float_status` gösterir.

### Çağrı başına tavan

`EUNOMIA_MAX_PRICE`, tek bir `call_service`'in kasanın token'ıyla ödeyebileceği en yüksek tutar. Varsayılan `1`. Model bunu değiştiremez, çünkü sunucu bunu kendi ortamından okur. `init` çalıştırırken ayarla; `init --client` bunu istemcinin config'ine yazar. Tavana kadar ücret isteyen bir servis yine de ödenir, o yüzden float'ları küçük tut.

## Ajan sayfasındaki servis kataloğu seçeneği

**Ajanı bağla**'ya bastığında *Servis kataloğundan alışveriş yapabilsin (sayfa okuma, arama, görsel, Stellar verisi).* kutusu varsayılan olarak işaretli gelir. Bu, kataloğun iki ödeme adresini alıcı olarak onaylayan bir imza ekler. İstediğin an **Ödemeler**'den çıkarabilirsin. İşareti kaldırırsan ajan yine bağlanır ama her servisin `payTo` adresini kendin onaylayana kadar `call_service` reddedilir.

## Kendimizin ödediği fiyatlar

Ajanlar bu rotalardan mainnet'te ödeme yaptı ve çağrılar tamamlandı. İşlemler repodaki `docs/EVIDENCE-SOW2.md` dosyasında.

| Rota | Ne yapar | Çağrı başı fiyat (USDC) |
| --- | --- | --- |
| `firecrawl_scrape` | Bir web sayfasını okur | 0.002 |
| `fal_flux_schnell` | Görsel üretir | 0.003 |
| `mercury_txs_by_contract` | Soroban işlem geçmişi | 0.001 |

## Katalogda var, bizim almadıklarımız

| Rota | Çağrı başı fiyat (USDC) |
| --- | --- |
| `stablephone_call` | 0.54 |
| `stabletravel_flights_search` | 0.054 |
| `stableemail_send` | 0.02 |
| `suno_suno_generate-music` | 0.105 |

Bu fiyatlar 28 Kasım 2026'da katalogdan okundu. Katalogda o gün, 83 sağlayıcıdan Stellar'da ödenebilen 445 rota listeleniyordu.

Listede olması çalıştığı anlamına gelmez. 28 Kasım 2026'da bir geliştiricinin ajanı telefon arama rotasını denedi. Servis aramayı tamamlamadı, hiçbir ödeme tahsil edilmedi ve float'ın tamamı kasaya geri döndü.

Bitrefill üzerinden hediye kartı almak planlandı ama henüz canlı değil.
