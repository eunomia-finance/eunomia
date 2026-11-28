# Mimari

Eunomia, bir avuç küçük Soroban kontratı, bir web uygulaması ve ajanın tarafı için bir
paketten oluşuyor. Her yerde tasarım kuralı aynı: **kapı kontrat, geri kalan her şey ona
açılan bir pencere.**

## Parçalar

| Parça | Ne yapar |
| --- | --- |
| **Treasury** (kullanıcı başına) | Parayı ve kuralları tutar: onaylı alıcı listesi, tek ödeme sınırı, kayan 24 saatlik günlük sınır, aylık bütçe, alıcı sınırları. `pay()` her kuralı zincirde kontrol eder; kuralların dışındaki ödeme geri alınır, para yerinden oynamaz. Açılışta belirlenen tek bir token tutar (USDC ya da XLM) ve onu kendi sınırlı `deposit`'iyle alır. |
| **Treasury factory** | Tek sahip imzası bütün kurulumu yapar: deploy, kurallar, ilk alıcılar, Leash, yatırma, registry. Hepsi atomik. Yöneticisi yoktur; kasa oluştuktan sonra onun üzerinde yetkisi kalmaz. Kasanın adresi (ağ, factory, salt)'tan çıkar; uygulama bu yüzden kasa daha açılmadan ajana kasanın kimliğini söyleyebilir. |
| **`eunomia-mcp`** | Ajanın tarafı: bir MCP sunucusu + SDK. Ajan bütçesine bakar, öder, katalogdan ücretli servis bulup küçük bir float'tan satın alır, x402 gereksinimlerini karşılar, görev bütçesi ya da istisna ister; hepsini kendi makinesinde üretilen bir anahtarla yapar. Bkz. [Ajanını bağla](/tr/connect-your-agent). |
| **Leash oturumları** | Sahibin ajana verdiği, süreli ve harcama sınırlı bir oturum anahtarı. Bir Leash aktifken ödeme yapabilen *tek* anahtar odur; süresi dolunca kendiliğinden biter ve anında iptal edilebilir. |
| **Treasury Registry** | Zincirdeki yedek: `register(owner, treasury)` bir kasayı, sahibin cüzdanıyla her cihazdan bulunabilir yapar. Yalnızca istemcide duran durum yok. |
| **Compliance Verifier (ZK)** | Bir batch ödemenin kurallara uyduğunu, tutarları ve alıcıları açıklamadan attest eden sağlamlaştırılmış bir Groth16/BN254 verifier'ı. Mainnet betada yayında değil; bkz. [Gizli uyum](/tr/zk). |
| **Akıllı cüzdan** (passkey kullanıcıları) | Bir WebAuthn passkey'i Stellar akıllı cüzdanını yönetir ve kasanın sahibi tarayıcı eklentisi değil, o cüzdandır. Kasada hiçbir şey değişmez: sahip artık `G…` yerine bir `C…` adresidir. İşlem ücretlerini, hız sınırlı ve günlük bütçeyle kısıtlı bir relay öder. |

## Akış

1. **Oluştur: tek imza.** Sahip kendi kasasını factory üzerinden açar; ister tarayıcı
   cüzdanından, ister passkey'in yönettiği akıllı cüzdandan. Kurallar constructor
   argümanlarıdır: önüne geçilebilecek ayrı bir `initialize` yok, güvenmen gereken bir
   upgrade giriş noktası da yok. Politika sınırları açılışta doğrulanır
   (`0 < per-payment ≤ daily`). İlk alıcı ve ajanın Leash'i aynı imzayla gelebilir.
2. **Para yatır ve onayla.** Sahip, cüzdanından kasanın kendi token'ıyla yatırır; üst sınır
   betanın yatırma üst sınırı. Kasa kendi bakiyesinden öder ve yalnızca sahibin onayladığı
   alıcılara (ya da istenirse zincirdeki bir itibar eşiğini geçen adreslere) öder.
3. **Harcama: insan ya da ajan.** Leash yoksa her ödemeyi sahibin cüzdanı imzalar. Leash
   varsa ajanın anahtarı kendi başına imzalar; kontrat aynı kuralları, bir de oturumun kendi
   sınırını uygular.
4. **Çıkış yolları asla kilitlenmez.** `pause` harcamayı dondurur, `admin_withdraw`
   durdurulmuşken de çalışır, sınırlar canlı güncellenir ve ajan anahtarı değiştirilebilir.
   Sahibin her zaman bir çıkışı var.

## Bilmeye değer tasarım kararları

- **Bilerek upgrade edilemez.** Upgrade edilebilir bir kasa "kurallar uygulanıyor"u
  "yöneticiye güven"e çevirirdi. Çıkış yolu: durdur → geri çek → yeni bir kasa aç.
- **Kayan 24 saatlik pencere.** Günlük sınır, son 24 saat üzerinden saatlik bucket'lar
  kullanır; gece yarısı sınırında 2× sınırın sızabileceği bir an yok.
- **Checks-effects-interactions + taşma kontrollü aritmetik.** Muhasebe, token
  transferinden önce yazılır ve atomik olarak geri alınır; harcama hesabı sarmak yerine
  panic eder.
- **Engellenen ödeme ürünün işini yapması demek.** Retler zincirde, tipli hata kodlarıyla
  gerçekleşir (bkz. [Kontratlar ve adresler](/tr/contracts)) ve etkinlik akışında görünür.
  "Ajanım beni boşaltamaz" söz verilmiş bir şey değil, doğrulanabilir.
