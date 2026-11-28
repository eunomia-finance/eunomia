# Kurallar

Ajanın ödeme yaparken kasa kontratının uyguladığı bütün kurallar burada. Her kural için üç şeye bakıyoruz: neyi sınırlıyor, uygulamada nereden ayarlanıyor, kural bir ödemeyi durdurunca ajan ne görüyor. Kuralları kontrat kendisi uygular. Ajan hiçbirini atlayamaz, `eunomia-mcp` sunucusu da atlayamaz.

Uygulama da ajan da reddi bir kontrat hata koduyla gösterir. Aşağıdaki numaralar kontratın kendi numaraları. 13 numaralı kod kasada yok: o, USDC token'ının "trustline yok" hatası ([Bir şey çalışmıyorsa](/tr/troubleshooting) sayfasına bak).

## Kurallar

| Kural | Neyi sınırlıyor | Nereden ayarlanıyor | Çarpınca hata |
| --- | --- | --- | --- |
| Tek ödeme sınırı | Tek bir ödemenin en fazla ne kadar olabileceği. | Kurulum ekranı: *Ödeme başı sınır (USDC)*. Sonradan: **Ayarlar**, *Yeni ödeme başı sınır*, sonra *Sınırları güncelle*. | `3` ExceedsTaskLimit |
| Günlük sınır (son 24 saat) | Ajanın herhangi bir 24 saatte en fazla ne kadar harcayabileceği. | Kurulum ekranı: *Günlük sınır (USDC)*. Sonradan: **Ayarlar**, *Yeni günlük sınır*, sonra *Sınırları güncelle*. | `4` ExceedsDailyLimit |
| Onaylı alıcılar | Kime ödeme yapılabileceği. Listede olmayan reddedilir. | **Ödemeler**: *Alıcı onayla*, sonra *Alıcı ekle*. | `2` PayeeNotWhitelisted |
| Bir alıcıya aylık tavan | Bir alıcının UTC takvim ayında alabileceği en yüksek tutar. İsteğe bağlı. | **Ayarlar**: *Bir alıcıya aylık tavan koy*, sonra *Tavanı koy*. | `14` ExceedsPayeeCap |
| Aylık bütçe | Ajanın UTC takvim ayında, bütün alıcılar toplamında harcayabileceği en yüksek tutar. İsteğe bağlı. | **Ayarlar**: *Aylık sınırı koy*. | `15` ExceedsMonthlyLimit |
| Ajanın Leash'i | Ajanın anahtarına konan harcama tavanı ve bitiş süresi. | **Ajan**: *En fazla (USDC)*, *Saat (720 = 30 gün)*, sonra *Ajanı bağla*. İptal için *Ajanın yetkisini iptal et*. | `10` ExceedsSessionLimit |
| Görev bütçesi | Sadece adını verdiği alıcılara ödeyebilen bir Leash. | Ajan `request_budget` ile ister, sen **Ajan** sayfasında onaylarsın. | `17` PayeeOutsideTaskBudget (alıcı), `10` (tutar) |
| Yatırma tavanı | Bir kasanın para yatırıldıktan sonra tutabileceği en yüksek bakiye. Kasa açılırken sabitlenir. | Ayarlanamaz. **Ayarlar** bunu *Yatırma tavanı (beta, sabit)* olarak gösterir. | `16` ExceedsDepositCap |
| Durdurma | Bütün ödemeleri dondurur. | **Ayarlar**: *Harcamayı durdur*, *Harcamayı devam ettir*. | `9` Paused |

İki sınır birbiriyle uyumlu olmalı: tek ödeme sınırı sıfırdan büyük olmalı ve günlük sınırı geçmemeli. Günlük sınır da tek ödeme sınırının 16 katından fazla olamaz. Bu kurala uymayan bir çifti kontrat `11` InvalidLimits ile reddeder, uygulama da sen imzalamadan önce uyarır.

### Tek ödeme ve günlük sınır

İkisini de kasayı açarken koyarsın, istediğin zaman değiştirebilirsin. Değişiklik hemen geçerli olur. Günlük sınır takvim günü değil, kayan bir pencere: kontrat son 24 saatlik dilimlerle içinde bulunduğun dilimin harcamasını toplar. Yani harcama pencereden 24 ile 25 saat sonra düşer, daha erken değil. Günlük sınırı pencerede zaten duran tutarın altına çekersen, pencere boşalınca ödemeler yeniden başlar.

### Onaylı alıcılar

Alıcı, senin onayladığın bir adres. Onay, sen çıkarana kadar sürer: **Ödemeler** her alıcıyı bir *çıkar* düğmesiyle listeler. Ajanın kendi adresi de bir alıcıdır, çünkü float (ajanın kendi hesabındaki küçük bakiye) ona ödenir ([Ajanın neler satın alabileceği](/tr/services) sayfasına bak). Aylık tavan kimseyi onaylamaz. Sadece onaylı bir alıcının alabileceği tutarı daraltır.

### Aylık tavan ve aylık bütçe

İkisi de isteğe bağlı, sen koyana kadar kapalı. İkisini de `0` girerek kaldırırsın. UTC takvim aylarına göre sayarlar. Ayın toplamı ayın ilk ödemesinden itibaren sayılır; sınırı ay ortasında koysan bile.

### Leash

Bir Leash çalışırken tek harcayıcı odur: ajanın anahtarı imzalar, başka anahtar imzalayamaz. Bir tavanı var (*En fazla*, 25 ile başlar) ve bir bitiş süresi (*Saat*, 720 ile başlar, yani 30 gün). Süre dolunca ya da sen iptal edince ajanın anahtarı artık ödeme yapamaz. Yeni bir Leash başlatırsan harcanan tutar sıfırlanır ve eskisinin yerini alır.

### Görev bütçesi

Görev bütçesi, en fazla 16 alıcılık bir listesi olan Leash'tir. Ajan bunu `request_budget` ile ister: bir tutar, en fazla 720 saatlik bir süre, alıcılar ve görevi anlatan bir cümle. Sana 24 saat geçerli bir link gelir. **Ajan** sayfasında bir *Bütçe isteği* kartı çıkar ve *Bütçeyi onayla* ile imzalarsın. Bütçe, içindeki alıcıların hiçbirini onaylamaz: her biri zaten onaylı listende olmalı. Bir bütçeyi onaylamak, çalışan Leash'in yerini alır.

### Yatırma tavanı

Her kasa, tutabileceği en yüksek bakiye sınırıyla açılır. Betada XLM kasası için 500 XLM, USDC kasası için 100 USDC. Açılmış bir kasanın tavanını hiçbir şey yükseltemez. Bakiye artı yatırılan tutar tavanı aşacaksa `deposit` reddedilir. Tavan bakiyeyi sınırlar, parayı kimin yatırdığını değil: kasanın adresine doğrudan yapılan düz bir token transferini hiçbir kontrat reddedemez ve o da tavana sayılır.

### Durdurma

*Harcamayı durdur* bütün ajan ödemelerini `9` ile reddeder. Kasa durdurulmuşken geri çekme ve iptal yine çalışır.

## `pay` başka neye bakar

| Kontrol | Hata |
| --- | --- |
| Tutar sıfırdan büyük olmalı. | `1` InvalidAmount |
| Çağıran, çalışan Leash'in ajanı olmalı. Çalışan Leash yoksa sadece kasanın kendi ajan adresi ödeme yapabilir. Kasayı uygulama açtıysa bu adres senin sahip adresindir. | Hata kodu yok: çağrının yetkisi yok. |
| Kasada yeterli serbest bakiye olmalı. Escrow'a kilitlenen para sayılmaz. | `6` InsufficientFreeBalance |
| İtibar kapısı (isteğe bağlı): listende olmayan bir alıcıya, adını verdiğin bir kayıt defterindeki puanı yeterince yüksekse ödeme yapılabilir. Kontrat bunu destekliyor. Uygulamada bunun için bir kontrol yok ve varsayılan olarak kapalı. | `5` BelowReputationThreshold |

## Kontrollerin sırası

Kontrat başarısız olan ilk kontrolde durur ve sadece o kodu döndürür. Sıra şöyle: durdurma, tutar sıfırdan büyük mü, alıcı, tek ödeme sınırı, Leash tavanı, görev bütçesinin alıcı listesi, son 24 saat sınırı, alıcının aylık tavanı, aylık bütçe, serbest bakiye. Bunlardan sonra token hareket eder ve token da reddedebilir (mesela `13`).

`amount` ile çağrılan `check_budget` ve `pay`, bir ödemenin çiğneyeceği bütün kuralları tek seferde listeler; ajan birden fazla sebep görebilsin diye. Kontratın kendisi tek kod döndürür.

## İsteğe bağlı ve her zaman açık olanlar

Her zaman açık: tek ödeme sınırı, 24 saatlik sınır, onaylı alıcılar, durdurma ve ajan için bir Leash. İsteğe bağlı: aylık bütçe, alıcı tavanı, görev bütçesi ve itibar kapısı. Yatırma tavanı betadaki her kasanın parçası.

## Kuralların kapsamadığı yerler

- Float kontratın dışında. Servisler normal bir hesaptan ödeme alır; o yüzden ajan onlara kendi hesabındaki bir float'tan öder. Kontrat, o hesaba ne kadar para ulaşabileceğini ve ne zamana kadar kalabileceğini sınırlar. Ondan sonra para, harcanana ya da geri gönderilene kadar ajanındır.
- Hangi servisin satın alınacağı zincirin dışında belirlenir. Görev bütçesi adres sayar; katalogdaki servislerin hemen hepsi tek bir adrese öder. İzin verilen host'ları ve çağrı başına fiyat tavanını zincir değil, ajanın makinesindeki `eunomia-mcp` tutar.

Bilinen sınırlamaların tam listesi için [Güvenlik](/tr/security) sayfasına bak.
