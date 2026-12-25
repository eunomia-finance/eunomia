# Gerçek bir şey satın al

Ajanın hediye kartı, telefon kontörü ve eSIM alabilir; parası kasandaki USDC'den çıkar. Para hareket etmeden önce ürünü ve tam fiyatı görürsün, bir kez onaylarsın.

Satıcı Bitrefill, USDC'yi Base ağında alıyor. Ödemeyi Stellar'dan oraya ROZO taşıyor. Sen de ajan da Stellar dışında bir şey imzalamıyorsunuz, satıcıda hesap açmak da gerekmiyor.

Bu yolu 18 Aralık 2026'da elle denedik: 25 TL'lik Amazon.com.tr hediye kartı 0,53 USDC tuttu. Kod, Stellar'daki ödemeden 31 saniye sonra geldi. [Bütün kayıt (İngilizce)](https://github.com/eunomia-finance/eunomia/blob/main/docs/PURCHASE-TESTS.md).

## İlk alımdan önce

1. Ajan bağlı bir USDC kasası ve `eunomia-mcp` 0.4.0 ya da yenisi ([Ajanını bağla](/tr/connect-your-agent)).
2. Bir ROZO anahtarı. partners.rozo.ai adresinde kaydol, bir **Wallet** (cüzdan) uygulaması ve bir **Orders** (siparişler) anahtarı oluştur.
3. Ajanın çalıştığı bilgisayarda, ajanın ayarlarına şunlar:

| Ayar | Ne |
| --- | --- |
| `ROZO_API_KEY`, `ROZO_APP_ID` | 2. adımdaki anahtar ve uygulama. Anahtarı elle eklersin; hiçbir komut senin yerine yazmaz. |
| `EUNOMIA_RECEIPT_EMAIL` | Satıcının makbuzu göndereceği e-posta |
| `EUNOMIA_MAX_PURCHASE` | Bir alımın en çok tutabileceği USDC. Değiştirmezsen 10. Ajan bunu yükseltemez. |

4. Köprünün Stellar adresi bir kereliğine onaylı alıcın olmalı. Satın alma isteği bu adresi gösterir; yanında *listende değil* yazıyorsa önce **Ödemeler** sayfasında onayla.
5. Ödeme başı sınır toplamdan büyük olmalı. 25 TL'lik kart 0,53 USDC tuttu; sınır 0,5 olursa reddedilir.

## Nasıl ilerler

Kendi cümlenle iste: *"25 TL'lik Amazon hediye kartı al."*

| Adım | Kim | Ne olur |
| --- | --- | --- |
| 1 | Ajan | Ürünü bulur, fiyatını okur. Henüz hiçbir şey oluşturulmaz. |
| 2 | Ajan | Yalnız bu ürün için bütçe isteyen bir link verir |
| 3 | Sen | Linki açarsın. **Onaylar** ürünü, satıcının fiyatını, köprünün ücretini ve kasadan çıkacak tutarı gösterir. Tek imzayla onaylarsın. |
| 4 | Ajan | Parayı kendi hesabına alır ve öder |
| 5 | Ajan | Siparişi izler, kodu sana verir. Kontör doğrudan telefon numarasına gider. |
| 6 | Ajan | Harcanmayanı kasaya geri gönderir |

Bütçe, görünen toplamın yaklaşık %3 üstünde istenir, çünkü satıcının fiyatı kurla oynuyor.

## Senin istediğinin dışına çıkmaması için

- Paranın nereye ve ne kadar gideceğini ajan seçmez. İkisi de satıcının faturasından gelir; köprünün siparişi imzadan önce o faturayla karşılaştırılır. Farklıysa ödeme yapılmaz.
- Aynı ürün iki kez ödenmez. Ajan yeniden istese ya da yeniden başlasa bile aynı alıma kaldığı yerden devam eder.
- Para kasadan çıkarken [Kurallar](/tr/rules) sayfasındaki bütün sınırlar yine geçerlidir.

## Teslimat olmazsa

Ödeme Stellar'a yazıldıktan sonra iş köprüde ve satıcıda. Biri aksarsa `check_purchase` hangisi olduğunu söyler, siparişin sayfasını ve onlara vereceğin numaraları yazar. İade artık seninle onların arasındadır, kontrat bunu zorlayamaz. Küçük bir ürünle başla.
