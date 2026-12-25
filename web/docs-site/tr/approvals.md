# Onaylar

Küçük ödemeler için sana gerek olmamalı. Büyük olanlar ve hiç görmediğin bir adrese gidenler için belki olmalı. [Ekip kasasında](/tr/team-treasury) bu çizgiyi sen çekersin; çizgiyi geçen ödeme **Onaylar** sayfasında cevabını bekler.

## Sana neler sorulabilir

| Ayar | Hangi ödeme bekler |
| --- | --- |
| *Bir tutarın üstünü bana sor* | Yazdığın tutardan büyük ödeme. `0` yazarsan her ödeme sorulur. |
| *Yeni alıcıyı bana sor* | Onaylamadığın bir adrese giden ödeme. Bu kapalıyken o ödeme reddedilir. |

İkisini de kurulumda ya da sonradan **Onaylar** sayfasında *Onay kuralların*, *Kuralları değiştir* ile ayarlarsın.

Önce sınırların geçerlidir. Ödeme başı sınırı, günlük sınırı ya da ajanın bütçesini aşan ödeme beklemez, reddedilir. Yani kimse onu yanlışlıkla onaylayamaz.

Tutar ödeme başınadır. Hemen altında kalan birkaç ödeme sorulmaz; onların toplamını ajanın bütçesi ve günlük sınır tutar.

## Bekleyen ödemeye ne olur

1. Ajan ödeme ister. Kontrat isteği kaydeder, para göndermez. Ajana ödemenin bekletildiği söylenir.
2. **Onaylar**'ı açınca tutarı, adresi, ajanı, neden beklediğini ve onaylarsan sınırlarının ne olacağını görürsün.
3. Tek imzayla cevaplarsın.

| Neye basıyorsun | Ne olur |
| --- | --- |
| *Onayla · tek imza* | Ödeme çıkar, isteyen ajanın bütçesinden düşer |
| *Reddet* | İstek silinir. Hiçbir şey harcanmamış olur. |

Ödeme beklerken sınırlarından yemez. Onayladığın an bütün sınırlar yeniden denetlenir; arada günlük sınır dolduysa ödeme çıkmaz.

İstek yedi gün sonra düşer. Aynı anda en çok 16 istek bekleyebilir, bir ajandan en çok 4.

## Yeni bir alıcı

Onaylamadığın bir adres için sayfa, ödemek istediğin adresi kendi kaynağından yapıştırmanı ister. Düğme ancak iki adres aynıysa açılır. Adresi işlem geçmişinden kopyalama: oraya benzer görünen sahte adresler bırakılıyor.

Sonra seç:

- *Yalnız bu ödeme*: adres listene eklenmez. Ona giden sonraki ödeme de bekler.
- *Bu ödeme + adresi tanı*: adres onaylı alıcın olur.

Bunları yalnız sen cevaplayabilirsin, ikinci onaylayıcı cevaplayamaz.

## Buraya başka ne düşer

Bütçe istekleri ve satın alma istekleri de bu sayfada açılır. Satın almada ürünü, satıcının fiyatını, köprünün ücretini ve toplamı imzadan önce görürsün: [Gerçek bir şey satın al](/tr/buy-a-real-thing).

## Ajan tarafında

Ajanın `pay` çağrısı `held` cevabını ve isteğin numarasını verir. `check_hold` isteği `paid` (ödendi), `declined` (reddedildi) ya da `expired` (süresi doldu) olana kadar izler. Ödeme beklerken ajan onu yeniden göndermemeli. `check_hold`, `withdraw` ile isteği geri çeker.
