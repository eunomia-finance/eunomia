---
title: Eunomia nedir?
---

# Ajanına bütçe ver, cüzdanını değil.

Eunomia, Stellar üzerindeki otonom ajanlar için **sınırlı bir kasa**. Kuralları bir kez
koyarsın: günlük sınır, tek ödeme sınırı, onaylı alıcı listesi. Her ödeme Stellar üzerinde
kontrol edilir ve uygulanır. Kuralların dışındaki her şey otomatik olarak durdurulur.

Eunomia Stellar mainnet'te, beta olarak çalışıyor: para gerçek, beta sürdüğü sürece her
kasanın bir yatırma üst sınırı var.

## Nasıl çalışır

1. **Kasa oluştur.** Passkey (Face ID, parmak izi ya da cihaz PIN'i) ya da zaten kullandığın
   bir Stellar cüzdanıyla. Tek imza yeter; kurallar kasa açılırken içine işlenir.
2. **Para yatır.** Cüzdanından USDC ya da XLM yatır. Kasa kendi bakiyesinden öder, senin
   cüzdanından asla.
3. **Alıcıları onayla.** Ödeme yalnızca onayladığın adreslere gidebilir.
4. **Ajanına bir Leash ver.** Bir harcama sınırı ve bir süre. Her MCP ajanı tek komutla
   bağlanır (`npx eunomia-mcp`); kendi başına öder, açılır pencere yok. Her ödeme yine
   kurallarına göre kontrol edilir ve yetkiyi istediğin an geri alırsın.
5. **Ondan bir şey iste.** Ajan ücretli bir servisi katalogda bulur (sayfa okuma, görsel
   üretme, arama), o tek çağrının parasını kasadan öder ve ne ödediğini söyler. API
   anahtarı yok, abonelik yok.

Passkey ile girmek için cüzdan da kurtarma kelimesi de gerekmez: passkey bir Stellar akıllı
cüzdanını yönetir ve işlem ücretlerini sponsor öder. Yine de paran sende kalır: ücreti
ödeyen hesap paranı oynatamaz, bir ödemeyi başka yere de yönlendiremez.

Bir ödeme kuralları çiğnerse ağ onu reddeder. Bu bir arıza değil, ürünün işini yapması.
Kurallar zincirde herkese açık; yani "ajanım beni soyamaz" diye güvenmene gerek yok, bunu
kendin doğrulayabilirsin.

## Farkı ne

- **Kurallar söz verilerek değil, Stellar üzerinde uygulanır.** Bizim hiçbir backend'imiz
  bunları ezemez.
- **Self-custodial.** Para senin kendi kasa kontratında durur. Ne bizde ne ajanda.
- **Duraklat, geri çek, yetkiyi iptal et.** Sahibin çıkış yolları her zaman çalışır,
  harcama dondurulmuş olsa bile.
- **Gizli uyum (ZK), betadan sonra.** Harcamanın kurallara uyduğu, tutarları ve alıcıları
  açıklamadan *kanıtlanır*; Groth16 kanıtları zincirde doğrulanır.

## Buradan başla

- [5 dakikada dene](/tr/try-it): küçük başla, para gerçek.
- [Ajanını bağla](/tr/connect-your-agent): tek komut; Claude, Codex, Gemini, Cursor, VS Code
  ya da yerel bir model.
- [Kurallar](/tr/rules): kontratın uyguladığı her sınır ve onu nereden koyduğun.
- [Ajanın ne satın alabilir](/tr/services): servis kataloğu, fiyatlar, bir satın almanın nasıl işlediği.
- [Senin kontrollerin](/tr/controls): para yatır, geri çek, durdur, yetkiyi iptal et; ne yapabilirsin, nerede.
- [Bir şey çalışmıyorsa](/tr/troubleshooting): builder'ların takıldığı yerler ve çıkış yolu.
- [Güvenlik modeli](/tr/security): ne uygulanıyor, ne incelendi, ne hâlâ açık.

*This documentation in English: [English](/).*

## Geliştiriciler için

- [Mimari](/tr/architecture): kontratlar ve birbirine nasıl oturdukları.
- [Kontratlar ve adresler](/tr/contracts): neyin yayında olduğu ve hata kodları.
- [Gizli uyum (ZK)](/tr/zk): kuralların tuttuğunu kanıtla, başka hiçbir şey gösterme.
- [Playbook](/tr/playbook): Stellar'da politikayla sınırlı ajan harcamasını nasıl kurarsın,
  Eunomia'yla da Eunomia'sız da.
- [Ekosistem karşılaştırması](/tr/comparison): aynı problemi çözen platform parçaları,
  fonlanmış projeler ve 2026 hackathon işleri arasında Eunomia nerede duruyor, kaynaklarıyla.
- [Yol haritası](/tr/roadmap)
