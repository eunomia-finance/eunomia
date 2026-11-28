# Güvenlik modeli

Eunomia Stellar mainnet'te **beta olarak** çalışıyor. Kod iç incelemelerden geçti, harici
denetimden geçmedi; bu yüzden her kasanın, açılırken belirlenen bir yatırma üst sınırı var.
Kaybetmeyi göze alabileceğin tutarlarla kullan. Sınır kalkmadan önce neler geldiğini
[Yol haritası](/tr/roadmap)'nda bulursun.

## Model

- **Non-custodial.** Para sahibin kendi kontratında durur. Eunomia kodu, zincirdeki
  kuralların dışında değer oynatamaz; ihlalleri kontrat zincirde reddeder.
- **Başlatmada araya girilemez.** Kurallar constructor'da tek seferde konur. Önüne
  geçilebilecek ayrı bir `initialize` yok.
- **Checks-effects-interactions.** Muhasebe, token transferinden önce yazılır; transfer
  başarısız olursa bütün çağrı geri alınır. Soroban ayrıca host seviyesinde reentrancy'yi
  yasaklar.
- **Taşma kontrollü aritmetik.** Harcama hesabı sarmak yerine panic eder (geri alınır).
- **Sponsorlu ücret custody değildir.** Passkey kullanıcısında XLM yoktur, işlem ücretini
  başkası öder. O hesap ödemeyi başka yere yönlendiremez, değiştiremez: yetki, kendi
  passkey'inden gelen ve akıllı cüzdanının adresine bağlı bir imzadır; kontrat bunu,
  işlemi kimin gönderdiğine bakmadan kendisi kontrol eder.
- **Bilerek upgrade edilemez.** Upgrade giriş noktası yok, böylece "kurallar uygulanıyor"
  hiçbir zaman "yöneticiye güven"e dönüşmez. Çıkış yolu: durdur → geri çek → yeni kasa aç.
- **ZK verifier'ı zincir durumuna bağlı.** Verifier'ın kendine ait bir politikası yok:
  sınırları, alıcı kökünü ve dönemin toplamını çağrıda adı geçen kasadan yeniden okur ve
  devre, kanıtlanan batch'in bu toplama eşit olmasını zorlar. Yalnızca kasanın yöneticisi
  attest edebilir, dönemler kapanmış ve kesin olarak ileri gidiyor olmalı, kanonik olmayan
  kodlamalar reddedilir. Uydurma bir batch da bir replay de zincirde reddedildi. (Mainnet
  betada yayında değil.)
- **Tek imzalı kurulum factory'ye kalıcı yetki vermez.** Factory kasayı sahibi yönetici
  olarak deploy eder ve kurulumu, sahibin imzaladığı tek çağrının alt çağrıları olarak
  yapar. Sonrasında hiçbir rolü yoktur, para tutmaz ve kasa üzerinde işlem yapamaz.
- **Ajanın kimlik bilgileri ajanın makinesinde kalır.** `eunomia-mcp` Leash anahtarını
  yerelde üretir; uygulamaya yalnızca açık yarısı ulaşır ve yapabildikleri, sahip yetkiyi
  iptal ettiğinde biter.

## Denetim geçmişi

Ajan destekli beş iç inceleme: 2026-06-03 (ZK öncesi), 2026-07-07 (M2'den sonra, taze
gözle), 2026-08-05 (tam kapsam: kontratlar, veri katmanı, web, CI/CD, tedarik zinciri, git
geçmişi), 2026-10-20 → 22 (mainnet öncesi: factory, `eunomia-mcp`, relay, passkey imza
yolu) ve 2026-11-14 (deploy edilen haliyle kontratlar ve zincir dışındaki her şey, ilk
gerçek para çalıştırmalarından önce). **Kritik bulgu yok; ele geçirilmiş bir ajan
anahtarının, kötü niyetli bir alıcının ya da üçüncü bir tarafın bir kasayı boşaltabileceği
bir yol bulunmadı.** Bunların hiçbiri harici denetim değil; yol haritasında, sınır
kalkmadan önce bir tane var. Kapatılanlardan öne çıkanlar:

| Bulgu | Kapanış |
| --- | --- |
| Günlük sınır UTC takvim gününde sıfırlanıyordu (sınırda 2× harcama) | Kayan 24 saatlik pencere, saatlik bucket'lar |
| `pay()` içinde CEI sırası | Etkiler transferden önce kaydedilir |
| Ajan anahtarı kaybolursa sahibin çıkışı yok | `admin_withdraw` + `set_paused` + `set_agent` |
| Ele geçirilmiş ajan parayı escrow'larda kilitleyebiliyordu | `admin_cancel_escrow` (sahip imzalı, durdurulmuşken de çalışır) |
| Storage TTL: boştaki kayıtlar arşivlenebiliyordu | Her değişiklik instance TTL'ini otomatik uzatır (v3.2) |
| Cüzdan seçimi yeniden yüklemede Freighter'a dönüyordu | Seçilen cüzdan saklanır |
| Kayan pencere harcamayı 23 saat sonra serbest bırakıyordu (günlük sınırın 2 katına ulaşılabiliyordu) | 25 saatlik bucket, hiçbir zaman 24 saatin altında kalmaz |
| Harcanmış bir kanıt `periodId + r` altında yeniden oynatılabiliyordu | Her public signal kanonik olmalı |
| ZK attestation kasaya bağlı değildi | Verifier sınırları, alıcı kökünü ve dönem toplamını zincirden yeniden okur |
| CI trace'leri, fonlu test anahtarını herkese açık repodan sızdırabilirdi | CI'da trace kapalı; Actions sabitlendi; token kapsamları daraltıldı |

**Hâlâ açık olanlar.** Bulunmayı beklemesinler diye buraya yazıyoruz: registry doğrulanmamış
bir sahiplik iddiasını saklıyor (uygulama, zincirdeki yöneticisi sen olmayan her kasayı
reddediyor; kontrat tarafındaki kontrol açık) · etkinlik telemetrisi sağlamlaştırıldı ama
sunucu tarafında henüz ledger'a karşı doğrulanmıyor, o sayıları kanıt değil telemetri say ·
itibar geçidi açıkken registry'nin kontrolcüsü alıcıları tam sınırlarla kabul edebilir
(daha düşük bir sınır lazım) · **float kontratın dışında**: servisler ajanın kendi
hesabından ödenir (float, ajanın kendi hesabındaki küçük bakiye). Zincir ona ne kadarının
ve ne zamana kadar ulaşabileceğini sınırlar; hangi servisin alındığını ise `eunomia-mcp`
ajanın makinesinde tutar. En kötü durum: onayladığın bütçenin, kastetmediğin bir şeye
harcanması · ajanın anahtarı ajanın makinesindeki bir dosya ve ücretini kendisi öder:
onu eline geçiren, sen iptal edene kadar Leash'in sınırına kadar harcayabilir · yatırma
üst sınırı bakiyeyi sınırlar, kimin gönderebileceğini değil: herkes bir kasaya token
yollayabilir, sen de yer açmak için fazlasını geri çekersin. Her bulgu ve durumu:
[`SECURITY.md`](https://github.com/eunomia-finance/eunomia/blob/main/SECURITY.md).

## Bilinen sınırlar (dürüst kapsam)

- **Ajanın anahtarı ajanın makinesindeki bir dosya.** Tasarım gereği sınırlı (sınır + süre +
  anında iptal), yani sızıntıdan sağ çıkılır; ama onu eline geçiren, sahip iptal edene kadar
  Leash'in sınırına kadar harcayabilir.
- **ZK katmanı olaydan sonra attest ediyor ve dökümü değil toplamı kanıtlıyor.** `pay()`
  henüz kanıt şart koşmuyor ve trusted setup tek taraflı; verifier'ın mainnet betada
  yayında olmamasının sebebi bu ([Gizli uyum](/tr/zk)'a bak).
- **İtibar oracle'ı geçici bir yedek.** Mainnet'te yayında değil; üretimde hedef
  stellar-8004 registry'leri.

## Güvenlik açığı bildirme

Tercih edilen yol: repodaki GitHub **özel açık bildirimi** (Security → Report a
vulnerability) ya da **l3ekirerdem@gmail.com**'a e-posta. Bildirimler olabildiğince hızlı
karşılanır; düzeltmeler yeni özelliklerden önce gelir.
