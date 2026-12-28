# SumAI Agent — web arayüzü

SumAI Agent'ı tarayıcıdan kullanmak için küçük bir sunucu ve sayfa. Motor bu depodaki [`../package`](../package) klasörüdür (1.0-rc103): kopyası çıkarılmaz, değiştirilmez ve yalnızca [`src/engine.mjs`](src/engine.mjs) üzerinden kullanılır. `package/` ve `agensi/` bu klasöre bağımlı değildir.

## Başlatma

Node.js 22.13 veya üstü gerekir.

```bash
cd web
npm ci
npm start
```

Sunucu `Open http://127.0.0.1:3000/#token=…` satırını yazar; o bağlantıyı aç. Anahtar `web/data/access-token` dosyasında durur; dosyayı silip yeniden başlatırsan yenisi üretilir. Ayarlar için `.env.example` dosyasını `.env` olarak kopyala.

## Neler yapar

- **Çalışma:** paralel, otomatik veya sıralı (yedekli); 10 sıralama kuralı; görev türü ve zorluk. `qualified-cost` ve `adaptive-cascade`, RC103'teki gibi yalnızca sıralı çalışır ve yeniden deneme kullanmaz.
- **Doğruluk:** yalnızca cevabı bilinen sorularla ölçülür ve %95 Wilson aralığıyla gösterilir. 10 örnekten az varsa “yeterli doğrulama verisi yok” yazar. Hız, oy ve cevap uzunluğu doğruluğa katılmaz.
- **Maliyet:** önce tahmin, sonra sağlayıcının bildirdiği token sayısından hesap; istek ve gün başına sınır. Hesap fatura değildir.
- **İzin:** her çağrı 2 dakika geçerli, tek kullanımlık bir plana bağlıdır. Bulut izni sağlayıcı bazındadır; yalnızca yerel modunda bulut çağrısı yapılmaz.
- **Anahtarlar:** tarayıcıya geri gönderilmez. `SUMAI_VAULT_KEY` varsa AES-256-GCM ile şifreli, yoksa en fazla 12 saat bellekte tutulur.
- Karşılaştırma, bağımsız değerlendirme, PDF/DOCX/PPTX/TXT ve resim, Türkçe/İngilizce, koyu/açık tema, mobil görünüm. Sayfa kendi sunucusu dışında hiçbir adrese bağlanmaz.

## Birden çok kullanıcı

`SUMAI_WEB_USERS` ile her kişiye ayrı ad ve erişim anahtarı ver. API anahtarları, bütçe, önbellek, planlar ve ölçümler kullanıcıya özeldir. `HOST`, ancak bu ayar varsa makinenin dışına açılabilir; o durumda önüne HTTPS ters vekil koy, `TRUST_PROXY=1` ve `SUMAI_LOCAL_MODELS=off` yap. Tek sunucu kopyası çalıştır: planlar ve hız sınırları bellektedir.

## Testler

| Komut | Ne doğrular |
| --- | --- |
| `npm run check` | motor bütünlüğü, lint, tipler, birim + HTTP + güvenlik testleri, üretim derlemesi |
| `npm run test:engine` | `package/` regresyon testleri |
| `npm run test:e2e` | gerçek tarayıcıda arayüz (`npx playwright install chromium` gerekir) |
| `npm run test:memory` | web katmanı üzerinden 6000 model çağrısında bellek artışı |

Testlerdeki sağlayıcı cevapları **sahtedir**; gerçek sağlayıcılarla çalıştığını kanıtlamaz.

## Sınırlar

- Resim analizi yalnızca Gemini ile yapılır, çünkü RC103 metin motorudur. Bütçe sınırı açıkken resim gönderilmez.
- `config/pricing.json` içindeki fiyatlar 90 gün sonra “bilinmiyor” sayılır; dosyayı düzenli gözden geçir.
- Ticari plan, lisans ve ödeme modülleri web'e bağlanmadı; web görev kotası uygulamaz.
