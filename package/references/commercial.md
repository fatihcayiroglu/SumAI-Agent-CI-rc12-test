# Ticari Planlar, Lisanslama ve Görev Muhasebesi (RC84)

Bu belge tek merkezdeki ticari modeli (`scripts/plans.mjs`), entitlement kapısını (`scripts/commercial-gate.mjs`), lisanslamayı (`scripts/license.mjs`), görev muhasebesini (`scripts/usage-accounting.mjs`) ve entegrasyon yolunu (`scripts/task-orchestrator.mjs`) özetler.

## Plan Kataloğu

| Plan | Fiyat | Kullanım | Billing |
|---|---:|---|---|
| SumAI Free | $0 | 100 görev/ay; bunun içinde 20 gelişmiş görev | `free` |
| SumAI Pro Monthly | $9.99/ay | Sınırsız standart ve gelişmiş görev | `monthly` |
| SumAI Pro Annual | $79.99/yıl | Sınırsız standart ve gelişmiş görev | `annual` |
| SumAI Founder Lifetime | $129.99 tek seferlik | Sınırsız; ilk 500 lisansla sınırlı | `one_time` |

Pro ve Founder planları aynı Pro özellik matrisine sahiptir; fark yalnızca faturalama süresi ve entitlement geçerliliğidir. Güvenlik, API anahtarı koruması, harcama kontrolleri ve temel güvenilirlik tüm planlarda mevcuttur; plan yükseltmesi için zayıflatılmaz.

Free plan şunları içerir: çoklu sağlayıcı, BYOK, yerel modeller, Agensi sınırı, hibrit orkestrasyon, otomatik model seçimi, temel yönlendirme, otomatik fallback, temel analitik, 20 gelişmiş görev kapsamında paralel yarış/AI judge/yanıt sentezi, temel ajan entegrasyonları.

Pro yalnızca özellikler: sınırsız görev, gelişmiş paralel yarış, sınırsız bağımsız judge, sınırsız sentez, özel judge rubrikleri, çok aşamalı doğrulama, gelişmiş yönlendirme/otomasyon/orkestrasyon profilleri, proje yapılandırmaları, ayrıntılı analitik ve dışa aktarma, gelişmiş ajan şablonları.

## Görev Muhasebesi Semantiği

- Bir mantıksal kullanıcı görevi, kaç model katılırsa katılsın **bir** görev sayılır. Sağlayıcı içi çağrılar ayrı kota tüketmez.
- Gelişmiş görev bir toplam ve bir gelişmiş kota tüketir.
- Rezervasyon önce atomik olarak alınır; başarılı tamamlanmada `commit`, başarısız/iptal/istisnalı görevde `release` yapılır. Başarısız görev yazılım kotasını tüketmez; ancak sağlayıcıya yapılan çağrılar harici ücret doğurabilir.
- `taskId` idempotenttir: commit edilmiş veya aktif rezerve görev yeniden yürütülmez; retry aynı görev için ikinci kez kota yazmaz.
- Eşzamanlı istekler dosya kilidi + süreç içi mutex ile serileştirilir; kota aşılamaz.
- Kesintiye uğrayan rezervasyonlar `leaseMs` sonrası `recover()` ile temizlenir. Bozuk durum dosyası sessizce sıfırlanmaz.
- Ay sınırı UTC'dir; saat geri alma kotayı sıfırlamaz. Çevrimdışı kullanımda görev kimliği ve rezervasyon defteri sonradan mutabakat için korunur.
- **Güvenlik notu:** Yerel istemci kotası kurcalamaya karşı kriptografik olarak kanıtlanamaz. Free limitleri cihazdaki kullanıcı tarafından değiştirilebilir; yetkili ticari denetim ve Founder 500 sınırı sunucu tarafı ticari backend'e aittir. Bu sınır belgelenmiştir, "aşılamaz" iddia edilmez.

## Lisanslama

- `ENTITLEMENT_SCHEMA_VERSION = 1`; imza algoritması Ed25519'dir.
- İstemci yalnızca açık anahtarla doğrulama yapar. Özel imza anahtarı kaynak kodda veya istemcide bulunmaz; testlerde geçici anahtarlar üretilir.
- Zarf; plan, `issuedAt`, `expiresAt`, cihaz bağlama, `keyId` (rotasyon), iptal listesi ve çevrimdışı `graceMs` destekler.
- Aboneliklerde sonlu `expiresAt` zorunludur; `founder_lifetime` için `expiresAt:null` zorunludur.
- Geçersiz, süresi dolmuş, iptal edilmiş, cihazı uyuşmayan veya planı uyuşmayan entitlement'lar rezervasyon öncesi fail-closed reddedilir.
- İstemci tarafı JavaScript lisans doğrulamasının kırılamaz olduğu iddia edilmez; gereksiz DRM, invaziv telemetri veya kalıcı donanım parmak izi kullanılmaz.

## Harcama Politikası ve Fiyat Sınırı

- `authorizeSpend` görev, günlük ve aylık limitleri uygular; limit aşımında `approved:true` olmadan çağrı reddedilir ve ihlaller raporlanır.
- `reconcileEstimate` gerçek maliyetle tahmini karşılaştırır; sağlayıcı raporlaması yoksa veya sapma eşiği aşılırsa uyarı verir.
- `task-orchestrator` planlardan tahmini maliyet türetir; bulut için fiyat belirlenemiyorsa `missing_price_estimate` ile rezervasyon öncesi reddeder.
- Tahminler fatura limiti değildir; paralel çağrılar için bütçe rezervasyonu ve açık onay gerekir.

## Ödeme Sınırı

- Webhook imzası HMAC-SHA256, zaman damgası toleransı ve olay kimliği dedupe ile doğrulanır.
- `checkout.completed`, `subscription.renewed`, `subscription.cancelled`, `payment.refunded`, `payment.chargeback` entitlement aksiyonlarına eşlenir.
- Founder Lifetime 500 lisans sınırı yalnızca yetkili backend `claimFounderEntitlement` çağrısıyla uygulanır; yerel sayaç reddedilir.
- `createPaymentGateway` yalnızca `testMode:true` ile çalışır. Canlı ödeme adaptörü, gerçek işlem veya sözleşme bu depoda etkin değildir.
