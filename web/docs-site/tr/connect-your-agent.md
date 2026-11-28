# Ajanını bağla

[`eunomia-mcp`](https://www.npmjs.com/package/eunomia-mcp) her MCP ajanını bir Leash'e
bağlar: Claude, Codex ve ChatGPT masaüstü uygulaması, Gemini, Cursor, VS Code ya da yerel
bir model. Ajan bütçesine kendi bakabilir ve kasandan kendi başına ödeyebilir. Kuralların
dışındaki her şeyi kontrat reddeder, ajanın kibarlığı değil.

Ajanın anahtarı **ajanın kendi makinesinde üretilir ve oradan hiç çıkmaz**. Sahip olarak sen
tek bir şey imzalarsın: o anahtarın açık yarısı için bir harcama sınırı ve bir bitiş zamanı.

## Üç adım

**1 · Ajanın makinesinde: anahtarını üret.**

```bash
npx -y eunomia-mcp@0.3.6 init --treasury <your treasury id> --client claude-code
```

`--client`, ajanının içinde çalıştığı programın adı; komut sunucuyu oraya kendisi ekler.
Sonra yeniden çalıştırırsan (yeni bir sürüm ya da başka bir istemci için) ajanın anahtarını
korur, yani yeniden imza atman gerekmez.

| `--client` | Ne kurar |
| --- | --- |
| `claude-code` · `claude-desktop` | Claude Code · Claude Desktop |
| `codex` | Codex CLI, Codex IDE eklentisi ve ChatGPT masaüstü uygulaması, hepsi aynı ayarı kullanır |
| `gemini` | Gemini CLI (güvendiğin bir klasörde bağlanır: `gemini trust`) |
| `cursor` · `windsurf` · `kiro` | Cursor · Windsurf · Kiro |
| `vscode` | GitHub Copilot'lu VS Code |
| `qwen` | Qwen Code |
| `opencode` | [opencode](https://opencode.ai): **yerel ya da açık kaynak bir modeli** (Ollama, LM Studio) ajan olarak çalıştırmanın olağan yolu |

**Başka bir şey mi kullanıyorsun?** Sunucu stdio üzerinden düz MCP, yani MCP konuşan her
program onu başlatabilir. `--client`'ı boş bırakırsan `init` yapıştırman için bir blok
yazdırır. `eunomia-mcp config --client zed` (ya da `goose`, `codex`, `vscode`, `opencode`,
`json`) aynı bloğu o programın kendi yazımıyla verir. `json`, Cline, LM Studio ve JetBrains
asistanlarının okuduğu biçim.

**Çalışmayanlar:** yalnızca *uzak* MCP sunucusu alan istemciler, yani web'deki ChatGPT ya da
`mcpo` köprüsü olmayan Open WebUI. Sunucu bilerek ajanın makinesinde çalışıyor, çünkü
ajanın anahtarı orada duruyor. Ollama modelleri çalıştırır ama MCP istemcisi değil; modeli
opencode üzerinden çalıştır.

`EUNOMIA_RPC_URL` başka bir mainnet RPC göstermedikçe ajan Stellar'la
`https://eunomia.finance/api/rpc` üzerinden konuşur.

Kimliği elle yazmak zorunda değilsin: uygulama bu komutu kimliği doldurulmuş halde yazdırır.
**Ajan** sayfasında ve kurulum ekranında *+ Şimdi bir ajan bağla* altında bulursun. (Kurulum
sırasında kasa henüz yok. Adresi, form açılırken çekilen bir salt'tan çıkıyor; uygulama onu
önceden söyleyebiliyor. Böylece tek imza hem kasayı açar *hem de* ajanı Leash'e koyar.)

Komut **ajanın açık anahtarını** yazdırır.

**2 · Uygulamada: bağla.** **Ajan** sayfasında açık anahtarı yapıştır, bir üst sınır ve süre
gir, **Ajanı bağla**'ya bas. Cüzdanın art arda birkaç imza ister; anahtarın ihtiyaç duyduğu
her şey için bir tane. Sayfa yaptıkça listeler, zaten tamam olanı atlar:

- ajanın hesabını cüzdanından 3 XLM ile aç (passkey sahibi XLM'i başka bir cüzdandan
  gönderir, çünkü akıllı cüzdan hesap açamaz);
- kasanın ajanın kendi adresine ödeme yapmasına izin ver; görev parası ajana böyle ulaşır;
- kutu işaretliyse servis kataloğunun ödeme adreslerini alıcı olarak onayla;
- Leash'i başlat.

Bir imzayı reddedersen düğmeye yeniden bas: kaldığı adımdan devam eder. Ajan, ajanın kendi
hesabındaki küçük bakiye olan float'u ilk doldurduğunda kendi USDC trustline'ını ekler. Aynı
sayfadaki *Ajanın yetkisini iptal et* her şeyi anında bitirir.

**3 · Sunucuyu MCP istemcine ekle.** En kolayı: `eunomia-mcp init`'in 1. adımda yazdırdığı
bloğu kopyala, kasa kimliğin içinde hazır. Elle yazacaksan `<C…>` yerine kasa kimliğini koy
(56 karakter, C ile başlar).

```bash
# Claude Code
claude mcp add eunomia -e EUNOMIA_TREASURY=<C…> -- npx -y eunomia-mcp@0.3.6
```

```json
{ "mcpServers": { "eunomia": { "command": "npx", "args": ["-y", "eunomia-mcp@0.3.6"],
  "env": { "EUNOMIA_TREASURY": "<C…>" } } } }
```

Bu JSON, çoğu istemcinin okuduğu yazım. Codex TOML ister, VS Code `servers` ister, opencode
tek bir `command` dizisi ister. Hangisi lazımsa `eunomia-mcp config --client <name>` onu
yazar.

Kontrol et: `npx -y eunomia-mcp@0.3.6 status --treasury <C…>`. `canSpend: true` ve
`session.isThisAgent: true` görüyorsan el sıkışma tamam.

## Ajan ne alır

| Araç | |
| --- | --- |
| `check_budget` | Şu an ne harcayabileceği: tek ödeme sınırı, kayan 24 saatten kalan, Leash (sınır, harcanan, bitiş), serbest bakiye ve her tutarın cinsi olan `unit` (`"USDC"`, `"XLM"`). Bir `amount` verirsen sonucu önceden, **kontratın kendi ret kodlarıyla** söyler. |
| `list_allowed_payees` · `check_payee` | Kasanın kime ödeyeceği: kontratın event'lerinden yeniden kurulur ve zincirde yeniden doğrulanır; ya da tek bir adres için kesin cevap. |
| `pay` | `to` + `amount`, ya da bir **x402** ödeme isteği (bir `402` cevabındaki `accepts[]` girdilerinden biri, kasanın varlığı cinsinden). Leash anahtarıyla imzalanır, onay penceresi yok. Ret bir hata değil: hangi aşamada reddedildiğiyle ve kontratın koduyla birlikte döner. |
| `find_services` | ROZO MPP Router kataloğundaki ücretli API'ler (Stellar mainnet USDC): her birinin ne yaptığı, çağrı başına fiyatı, ödemenin gittiği adres ve ROZO'nun onu kendisinin kullanıp ödeyip ödemediği. Sormak ücretsiz. |
| `fund_float` · `float_status` · `sweep_float` | Servisler, ajanın kendi hesabındaki küçük bir **float**'tan ödenir. `fund_float` oraya kasadan para taşır; bu sıradan bir `pay()`, yani bütün sınırlar geçerli. `float_status` içinde ne olduğunu ve ne alındığını gösterir, `sweep_float` kalanı kasaya geri yollar. |
| `call_service` | Ücretli bir servise tek istek. Onun `402`'si float'tan ödenir; yalnızca Leash'in çalıştığı sürece, ajanın belirttiği fiyat tavanı, tek ödeme sınırı ve float içinde, ve yalnızca onayladığın bir alıcıya. Servisin cevabını ve ödemenin işlem hash'ini döner. |
| `request_budget` | Leash'in izin verdiğinden fazlasına ihtiyaç duyan bir görev için: uygulamada açıp tek imzayla onayladığın bir link; bir tutar, bir bitiş zamanı ve ulaşabileceği alıcılar. |
| `request_exception` · `check_exception` | Kurallar hayır dediğinde ajan sana sorar. İstek, ajanın kendi Stellar hesabındaki bir veri kaydı; arada sunucu yok ve **Ajan** sayfanda görünür. Sıradan bir zincir işlemiyle çözersin (alıcıyı onayla, sınırı yükselt, daha büyük bir Leash başlat). Ajan `approved` görür ve öder. |

## Ret neye benzer

```json
{
  "paid": false,
  "amount": "1", "unit": "USDC",
  "stage": "simulation",
  "reasons": [{ "code": 2, "name": "PayeeNotWhitelisted", "detail": "payee is not on the owner's whitelist" }],
  "nextStep": "request_exception",
  "note": "This refusal is the treasury's policy working — the same rule the contract enforces on-chain."
}
```

Bu, gerçek bir çalıştırmanın çıktısı: yayınlanmış paketle boş bir klasörden başlayan bir
ajan, onaylı alıcıya giden ve geçen bir ödeme, bir de bir yabancıya giden ve geçmeyen bu
ödeme.

Tam başvuru (ortam değişkenleri, CLI, SDK):
[`packages/mcp/README.md`](https://github.com/eunomia-finance/eunomia/blob/main/packages/mcp/README.md).
