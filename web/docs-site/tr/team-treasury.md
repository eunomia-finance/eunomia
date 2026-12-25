# Ekip kasası

Bir kasa birkaç ajana ve iki kişiye birden hizmet edebilir. Her ajanın kendi bütçesi olur, hangi ödemelerin sana sorulacağını sen seçersin, bir ekip arkadaşın da bunların bir kısmını senin yerine cevaplayabilir.

Bu sayfa 25 Aralık 2026'dan sonra açılan kasaları anlatıyor (treasury v5). Daha eski bir kasa, açıldığı kodla çalışmaya devam eder: aynı anda tek ajan, bekletilen ödeme yok. Buradakiler için yeni bir kasa aç.

## Kasayı aç

Kurulum ekranında günlük sınırı ve ödeme başı sınırı koy, sonra sana gereken bölümleri aç:

| Bölüm | Ne ayarlar |
| --- | --- |
| *+ Şimdi bir alıcı onayla* | Kasanın ödeyebileceği ilk adres |
| *+ Şimdi bir ajan bağla* | İlk ajan ve bütçesi: *En fazla* ve *Süre (saat)* |
| *+ Bazı ödemeleri bana sor* | Hangi tutarın üstünün sorulacağı, onaylamadığın alıcının sorulup sorulmayacağı ve *İkinci onaylayıcı* |

*Kasayı aç* hepsini tek imzayla yapar. Bir parçası reddedilirse kasa hiç açılmaz. Üçü de bekleyebilir: sonradan **Ajan** ve **Onaylar** sayfalarından ayarlarsın.

## Birkaç ajan, her birine ayrı bütçe

Sonraki ajanı **Ajan** sayfasındaki *Bir ajan daha bağla* ile eklersin. Her ajanın anahtarı kendi bilgisayarında oluşur. İki ajan aynı bilgisayarda çalışıyorsa her birine `EUNOMIA_HOME` ile ayrı klasör ver, yoksa aynı anahtarı kullanırlar.

**Ajan** sayfası ajanları listeler. Her biri için bütçesinden ne kaldığını, daha ne kadar ödeyebileceğini, kime ödeyebildiğini ve seni bekleyen ödemesi olup olmadığını görürsün.

| Ne yapmak istiyorsun | Neye basıyorsun |
| --- | --- |
| Bir ajana yeni bütçe vermek | *Yeni bütçe ver* |
| Bir ajanı durdurmak | *Bütçeyi geri al* |
| Hepsini durdurmak | *Hepsinin bütçesini geri al* |

- Bir kasada en çok 8 ajan olur.
- Bir ajanın bütçesi ötekine dokunmaz. Birini yenilemek ya da geri almak diğerlerini değiştirmez.
- Günlük sınır, aylık bütçe ve alıcı tavanları kasanındır. Bütün ajanlar bunları paylaşır.
- Açık bütçesi olmayan ajan ödeyemez. Bütçesiz ödeyebilen tek anahtar seninki, o da kasanın sınırları içinde.

## İkinci onaylayıcı

İkinci onaylayıcı bir ekip arkadaşının cüzdanıdır. Senin adresin ya da bir ajanın adresi olamaz. Kurulumda ya da sonradan **Onaylar** sayfasındaki *Kuralları değiştir* ile atarsın, sonra *Onaylayıcının linkini kopyala* ile aldığın linki ona gönderirsin.

| İkinci onaylayıcı yapabilir | İkinci onaylayıcı yapamaz |
| --- | --- |
| Onayladığın bir alıcıya giden bekleyen ödemeyi onaylamak | Yeni bir alıcıya giden ödemeyi onaylamak |
| Bekleyen ödemeyi reddetmek | Alıcı eklemek |
| Kasayı durdurmak | Durmuş kasayı yeniden başlatmak |
| | Para çekmek, sınır değiştirmek, bir ajanın bütçesini değiştirmek |

Bu tabloyu uygulama değil, kontrat uygular.

Bekleyen bir ödemeye ne olduğu [Onaylar](/tr/approvals) sayfasında.
