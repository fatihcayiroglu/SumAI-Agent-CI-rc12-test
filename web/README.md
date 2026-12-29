# SumAI Agent — web arayüzü

SumAI Agent'ı tarayıcıdan kullanmak için küçük bir sunucu ve sayfa. Motor bu depodaki [`../package`](../package) klasörüdür (1.0-rc115): kopyası çıkarılmaz, değiştirilmez ve yalnızca [`src/engine.mjs`](src/engine.mjs) üzerinden kullanılır. `package/` ve `agensi/` bu klasöre bağımlı değildir.

## Başlatma

1. [Node.js](https://nodejs.org) LTS sürümünü kur (22.13 veya üstü).
2. Bu depoyu indir: GitHub'da **Code → Download ZIP**, sonra arşivi aç. `web` klasörü `package` klasörüyle yan yana kalmalı.
3. `web` klasöründe `SumAI-Agent.cmd` (Windows) veya `SumAI-Agent.command` (macOS) dosyasına çift tıkla. Linux'ta `npm run app` çalıştır.

İlk açılış paketleri kurar; sonra tarayıcı kendiliğinden açılır. macOS dosyayı engellerse sağ tıklayıp **Aç**'ı seç. Sayfada **Ayarlar → API anahtarları** bölümüne kendi anahtarını gir veya [Ollama](https://ollama.com) ile ücretsiz yerel model kullan. API çağrılarını sağlayıcı senin hesabına faturalar.

İlk açılış, anahtarlarını şifreleyen gizli değeri `web/.env` dosyasına yazar; bu dosyayı ve `web/data` klasörünü paylaşma. Uygulama açıkken dosyaya yeniden çift tıklarsan ikinci bir kopya başlamaz, açık olan sayfa gelir. Yarım kalan kurulum bir sonraki açılışta tamamlanır.

**Güncelleme:** Git ile indirdiysen `web` klasöründe `npm run update` çalıştır. ZIP ile indirdiysen yeni ZIP'i ayrı bir klasöre aç ve yeni `web` klasöründe `npm run update -- "ESKİ web KLASÖRÜ"` çalıştır; anahtarların, ayarların ve ölçümlerin kopyalanır, eski klasöre dokunulmaz. İkisinden önce uygulamayı kapat. Sohbetler tarayıcıda durur; adres ve port değişmedikçe kaybolmaz.

Sunucuyu elle çalıştırmak için `npm ci && npm start` yeterlidir: `Open http://127.0.0.1:3000/#token=…` bağlantısını yazar. Diğer ayarlar `.env.example` dosyasındadır.

## Neler yapar

- **Çalışma:** paralel, otomatik veya sıralı (yedekli); 10 sıralama kuralı; görev türü ve zorluk. `qualified-cost` ve `adaptive-cascade`, RC103'teki gibi yalnızca sıralı çalışır ve yeniden deneme kullanmaz.
- **Doğruluk:** yalnızca cevabı bilinen sorularla ölçülür ve %95 Wilson aralığıyla gösterilir. 10 örnekten az varsa “yeterli doğrulama verisi yok” yazar. Hız, oy ve cevap uzunluğu doğruluğa katılmaz.
- **Maliyet:** önce tahmin, sonra sağlayıcının bildirdiği token sayısından hesap; istek ve gün başına sınır. Hesap fatura değildir.
- **İzin:** her çağrı 2 dakika geçerli, tek kullanımlık bir plana bağlıdır. Bulut izni sağlayıcı bazındadır; yalnızca yerel modunda bulut çağrısı yapılmaz.
- **Anahtarlar:** tarayıcıya geri gönderilmez. `SUMAI_VAULT_KEY` varsa AES-256-GCM ile şifreli, yoksa en fazla 12 saat bellekte tutulur.
- **Cevap denetimi:** cevaplar iddia iddia karşılaştırılır; çelişen sayılar ve ifadeler, hesaplar ve kod yazımı ücretsiz denetlenir. Modellerin aynı şeyi söylemesi kanıt sayılmaz. İkinci bir modelin görüşü ayrıca onaylanır.
- **Kaynaklar:** izin verdiğin siteler okunur; iddialar kaynak metniyle eşleştirilir, uydurma bağlantılar ve çelişen kaynaklar gösterilir. İnternet yokken diğer her şey çalışır. Birim ve tarih farkları, bağlamından koparılmış alıntılar ve aynı kökenden kopyalanmış sayfalar ayrı gösterilir. İstersen bir model senin izninle kaynak arar veya anlamca karşılaştırır.
- **Görev ekibi:** büyük iş adımlara bölünür (planlayıcı, araştırmacı, uygulayıcı, eleştirmen, doğrulayıcı). Bütün ekip tek onay, tek bütçe ve tek token sınırıyla çalışır; durdurulabilir ve kaldığı yerden sürer.
- **Tercihler:** oylarından yerel bir sıralama çıkarır; doğruluk ölçümüne karışmaz, kapatılıp silinebilir.
- **Hafıza:** kapalı başlar. Notlar proje ve sohbete göre ayrılır; görülebilir, düzeltilebilir, dışa aktarılabilir. Şifre ve kart numarası gibi bilgiler reddedilir.
- **Araçlar ve iş akışları:** hesap, tablo, JSON, metin ve kod araçları dışarıya veri göndermez. Sayfa okuma, modele sorma, kod çalıştırma ve MCP sunucuları her seferinde içeriği gösterip onay ister. İş akışları kaydedilir ve zamanlanır; zamanlama onay yerine geçmez.
- **Araç kullanan görevler:** bir model, seçtiğin araçları kendisi çağırıp sonuçlarla cevap yazar (kapalı, her seferinde onaylı veya otomatik). Otomatik modda da dosya değiştirme, kod çalıştırma, ücretli çağrı, dış sunucular ve adını vermediğin siteler ayrıca sorulur. Görev özel bir dosyanı okuduysa izin verdiğin sitelere gitmeden önce de sorar. Çağrı, araç, süre, token ve maliyet sınırlıdır; her çağrı ve sonucu görülebilir.
- **Otomasyon:** iş akışları bir kez, saatlik, günlük, haftalık, aylık, SumAI başlayınca, klasöre dosya gelince veya başka bir akış bitince başlayabilir. Kaçırılan zaman atlanır ya da açılınca bir kez çalışır; seçim sizindir. Ücretli veya veri gönderen adımlar her zaman onay bekler.
- **Arka plan servisi (isteğe bağlı, tek kullanıcı):** `npm run service -- install` ya da İş akışları sekmesindeki **Kur** düğmesi. Yönetici hakkı gerekmez. `--no-autostart` ile oturum açılışında başlamaz; `stop`, `start`, `status`, `uninstall` komutları vardır. Kaldırınca verileriniz kalır. Bilgisayar kapalı veya uykudayken hiçbir iş çalışmaz. Linux'ta oturum açmadan çalışması için `loginctl enable-linger` gerekir.
- **MCP sunucuları:** HTTP (güncel ve eski SSE biçimi) ile bu bilgisayardaki programlar bağlanır; araçlar, kaynaklar ve istemler kullanılır. Bağlantı denenebilir, düzenlenebilir, her sunucunun izni ayrı seçilir. Claude Desktop, Cursor ve VS Code ayarlarındaki sunucular bulunabilir.
- Karşılaştırma, bağımsız değerlendirme, PDF/DOCX/PPTX/TXT ve resim, Türkçe/İngilizce, koyu/açık tema, 320 pikselden 8K'ya kadar ekranlar. Cevaplardaki tablo, liste, kod ve LaTeX formülleri ([KaTeX](https://katex.org), bu sunucudan) güvenli biçimde gösterilir; HTML hiçbir zaman çalıştırılmaz. Sayfa kendi sunucusu dışında hiçbir adrese bağlanmaz.

## Birden çok kullanıcı

`SUMAI_WEB_USERS` ile her kişiye ayrı ad ve erişim anahtarı ver. API anahtarları, bütçe, önbellek, planlar ve ölçümler kullanıcıya özeldir. `HOST`, ancak bu ayar varsa makinenin dışına açılabilir; o durumda önüne HTTPS ters vekil koy, `TRUST_PROXY=1` ve `SUMAI_LOCAL_MODELS=off` yap. Tek sunucu kopyası çalıştır: planlar ve hız sınırları bellektedir.

## Testler

| Komut | Ne doğrular |
| --- | --- |
| `npm run check` | motor bütünlüğü, lint, tipler, birim + HTTP + güvenlik testleri, üretim derlemesi |
| `npm run test:engine` | `package/` regresyon testleri |
| `npm run test:e2e` | gerçek tarayıcıda arayüz, ekran boyutları ve erişilebilirlik (`npx playwright install chromium` gerekir; `SUMAI_E2E_BROWSER=firefox` veya `webkit` ile diğerleri) |
| `npm run test:memory`, `test:memory:long`, `test:memory -- 50004`, `test:memory -- 100002` | web katmanı üzerinden 6000, 12000, 50004 ve 100002 model çağrısında bellek artışı |
| `npm run test:memory:workspace` | araç, iş akışı, hafıza ve görev ekibi kullanımında bellek ve dosya büyümesi |
| `npm run test:memory:automation` | araç kullanan görevler, kaynak denetimi ve zamanlanmış işlerde bellek ve dosya büyümesi |
| `npm run test:idle` | arka plan servisinin boştayken kullandığı işlemci ve bellek (Linux) |
| `npm run test:startup` | açılış süresi ve bellek; başka bir `web` klasörü verilirse onunla karşılaştırır |
| `npm run test:launcher` | çift tıklama dosyasıyla ilk kurulum, ikinci açılış, yeniden başlatma ve güncelleme (ağ gerekir) |

Testlerdeki sağlayıcı cevapları **sahtedir**; gerçek sağlayıcılarla çalıştığını kanıtlamaz. Gerçek sunucularla ayrıca elle denenenler ve denenmeyenler [`providers.md`](../package/references/providers.md) içindedir.

## Sınırlar

- Resim analizi yalnızca Gemini ile yapılır, çünkü motor metin içindir. Bütçe sınırı açıkken resim gönderilmez.
- `config/pricing.json` içindeki fiyatlar 90 gün sonra “bilinmiyor” sayılır; dosyayı düzenli gözden geçir.
- “Cevap başına en fazla token” en çok 2048 olabilir (motorun sınırı). Uzun düşünen modeller bu sınıra cevap yazmadan ulaşabilir; o durumda sayfa bunu söyler. xAI modellerinde düşünme bu sınıra girmez, bu yüzden gerçek maliyet tahmini aşabilir.
- Yerel MCP programları yalnızca yalıtılmış çalışır: Linux'ta `bubblewrap`, macOS'ta yerleşik kum havuzu, Windows'ta (ve ötekiler yoksa) Node.js 25+ izin modeli. Hiçbiri yoksa program başlatılmaz. Node.js izin modeli kötü niyetli koda karşı kesin koruma değildir. Çok kullanıcılı sunucuda programlar kapalıdır; `SUMAI_LOCAL_PROGRAMS=off` tek kullanıcıda da kapatır.
- Zamanlanmış işler yalnızca bilgisayar açık ve SumAI (ya da arka plan servisi) çalışırken işler; gecikenlerin atlanmasını veya sonradan bir kez çalışmasını sen seçersin.
- Kod çalıştırma Node.js izin modelini kullanır. Bu sürümlerin bir kısmı ağ erişimini kapatamaz; sayfa bunu onaydan önce söyler.
- Kaynak denetimi sözcük, sayı, birim, tarih, ad, olumsuzluk ve yakın bağlamı karşılaştırır. Serbest anlatımı, örtük anlamı ve ironiyi çoğu zaman tanımaz; “bulunamadı” yanlış demek değildir. “Kaynakta var” o metnin bunu söylediğini belirtir, bilginin doğru olduğunu değil; kaynak sayısı da kanıt sayılmaz.
- Ticari plan, lisans ve ödeme modülleri web'e bağlanmadı; web görev kotası uygulamaz.
