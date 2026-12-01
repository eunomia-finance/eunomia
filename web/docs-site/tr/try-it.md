# 5 dakikada dene

*English version: [Try it in 5 minutes](/try-it)*

**Eunomia nedir?** Stellar üzerinde, bir yapay zekâ ajanına gerçek harcama yetkisini güvenle
vermeni sağlayan sınırlı bir kasa. Günlük sınır, tek ödeme sınırı ve onaylı alıcı listesini
**kontrat** uygular. Model ne kadar "ikna edilirse" edilsin, para politikanın dışına
çıkamaz.

Eunomia **Stellar mainnet'te, beta olarak** çalışıyor: para gerçek ve beta sürdüğü sürece
her kasanın bir yatırma üst sınırı var. Küçük başla. Sahip olarak yaptığın her işlemi sen
imzalarsın. Non-custodial: para baştan sona senin kontrolünde kalır.

**Uygulama:** [eunomia.finance](https://eunomia.finance)

![Genel bakış: kasadaki para ve Stellar'daki kurallar, ajanın daha ne kadar harcayabileceği ve bir çağrının fiyatı, kuralların verdiği kararların defteri](https://raw.githubusercontent.com/eunomia-finance/eunomia/main/docs/screenshots/overview-tr.png)

*Varacağın yer: ajanı servis satın almış bir kasa — mainnet, 1 Aralık 2026.*

## İki giriş yolu

**Passkey ile (en hızlısı).** Face ID, parmak izi ya da cihaz PIN'i. Cüzdan kurmak da
kurtarma kelimesi yazmak da yok. Passkey bir Stellar akıllı cüzdanını yönetir, işlem
ücretlerini sponsor öder. Telefonda da aynı şekilde çalışır.

**Cüzdan ile.** Zaten bir cüzdanın varsa: masaüstünde Varial (eski adıyla Freighter), xBull, Albedo, LOBSTR, Rabet
ya da Hana; telefonda WalletConnect destekleyen herhangi bir Stellar cüzdanı. İşlem
ücretleri için biraz XLM, bir de kasanın tutmasını istediğin USDC ya da XLM lazım.

## Adımlar

1. **Giriş yap.** Cüzdanın yok mu? *Passkey ile başla*, sonra yüzünle, parmak izinle ya da
   PIN'inle onayla. (Cüzdanın var mı? *Cüzdanı bağla* → kendininkini seç. Telefonda
   **WalletConnect**'i seçip QR'ı okut.)
2. **Kuralları koy ve oluştur: tek imza.** Kasa varsayılan olarak **USDC** tutar, istersen
   **XLM**'e çevirirsin. Günlük sınırı ve tek ödeme sınırını gir → *Kasayı aç* → bir kez
   onayla. İki isteğe bağlı seçenek aynı imzaya katılır: *+ Şimdi bir alıcı onayla* ve
   *+ Şimdi bir ajan bağla* (7. adım).

   ![Kurulum: kasanın tuttuğu para birimi, iki sınır, isteğe bağlı iki seçenek, tek düğme](https://raw.githubusercontent.com/eunomia-finance/eunomia/main/docs/screenshots/setup-tr.png)

3. **Para yatır.** **Genel bakış**'ta *Para yatır* → tutar → *Yatır* → onayla. Para, kasanın
   kendi token'ıyla cüzdanından gelir. Form, imzalamadan önce cüzdanında ne kadar USDC
   olduğunu gösterir.
4. **Bir alıcı onayla.** **Ödemeler**'de ödeme yapılabilecek bir adres ekle. *(USDC kasada
   G… ile başlayan bir alıcının USDC alabilmesi için USDC trustline'ı olmalı; passkey
   cüzdanı için bir şey gerekmez.)*
5. **Ödeme gönder.** *Elle öde* → onayladığın adres, sınırlar içinde bir tutar → zincire
   düşer ✓ ve kanıtıyla birlikte defterde görünür.
6. **Şimdi asıl gösteriyi izle.** Tek ödeme sınırının **üstünde** bir tutar dene, ya da hiç
   onaylamadığın bir adrese ödeme yap: kontrat bunu **reddeder**, para yerinden oynamaz. O ret,
   ürünün çalıştığı an. 🔴

7. **Ajana devret (artık açılır pencere yok).** **Ajan** sayfasının yazdığı komutu kopyala:
   `npx -y eunomia-mcp@0.3.6 init --treasury <kasa kimliğin> --client claude-code`
   ve ajanın çalıştığı makinede çalıştır. Yazdırdığı açık anahtarı yapıştır, bir üst sınır
   ve süre gir, **Ajanı bağla**'ya bas. Cüzdanın art arda birkaç imza ister (ajanın hesabı,
   alıcı onayları, Leash). Ajanın gizli anahtarı kendi makinesinden hiç çıkmaz. Komut
   sunucuyu MCP istemcine kendisi ekler. Bundan sonra ajanın elinde `check_budget`, `pay`,
   `find_services`, `call_service` ve diğer araçlar olur. Retler ona kontratın kendi hata
   kodlarıyla döner. *Ajanın yetkisini iptal et* kontrolü anında geri alır.

   ![Ajan: bağlı bir ajan, üst sınırından ne kaldığı ve yetkisinin ne kadar süreceği, başka bir program ya da yeni sürüm için komut](https://raw.githubusercontent.com/eunomia-finance/eunomia/main/docs/screenshots/agent-leash-tr.png)

8. **Sahip kontrolleri.** **Ayarlar**'da: *Harcamayı durdur* (ajanı dondurur, para çekme yine
   çalışır), *Çek* ile parayı bir adrese geri çek, *Sınırları güncelle* ile sınırları canlı
   değiştir. Sahibin her zaman bir çıkışı var. Kasan Stellar'da yedeklenir; başka bir
   cihazdan aynı passkey ya da cüzdanla girdiğinde kendiliğinden açılır.

## Bir şey ters giderse

- Hatalar uygulamanın içinde sade bir dille gösterilir (yetersiz bakiye, imza reddedildi
  gibi).
- Sağ alttaki **Görüş bildir** düğmesi kısa bir form açar. Oraya yazacağın iki cümle yol
  haritasını doğrudan şekillendirir. 🙏

## Daha fazlası

- Ana [README](https://github.com/eunomia-finance/eunomia/blob/main/README.md): mimari ve kontratlar
- [`eunomia-mcp`](/tr/connect-your-agent): ajanın eline geçen bütün araçlar
