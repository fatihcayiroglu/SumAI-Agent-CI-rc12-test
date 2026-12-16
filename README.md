# SumAI RC12 — özel GitHub Actions uyumluluk testi

Orijinal RC12 satış adayı ZIP'i payload/ altında, değiştirilmeden saklanıyor. GitHub Actions matrisi Windows, Linux ve macOS üzerinde Node.js 22.24.0, 24.24.0, 26.15.0 ile toplam dokuz iş çalıştırır. Node 27 kapsam dışıdır. Her iş platformu, tam Node sürümünü, SHA-256 özetini ve 343 testin geçmesini doğrular. Bu testler canlı API ve agent testleri değildir.

## Özel test deposunu başlatma (Windows PowerShell / Linux / macOS)

Gereksinimler: Node.js 22+, Git ve GitHub CLI (gh), Git kimliği ve GitHub Actions kullanım hakkı. Özel depoda Actions dakika kotası veya ücret uygulanabilir; çalıştırmadan önce hesabınızın kotasını kontrol edin. GitHub CLI ile giriş yapın (`gh auth login --hostname github.com`).

Arşivi açın, bu dizine geçin. Önce yalnızca plan:

```
node start-private-ci.mjs fatihcayiroglu/SumAI-Agent-CI-rc12
```

Yeni özel depo oluşturup kodu yüklemeyi ve Actions kullanımını kabul ediyorsanız:

```
node start-private-ci.mjs fatihcayiroglu/SumAI-Agent-CI-rc12 --execute
```

Var olan depoyu yeniden kullanmaz; açık depoya yükleme yapmaz. Yüklemeden önce özel görünürlüğü iki kez denetler. GitHub'da Actions sayfasındaki dokuz işin tamamını ve artifact raporlarını inceleyin. Başlatıcı mevcut SumAI web deposuna dokunmaz. Başlatıcı yalnızca dry-run modunda yerel olarak sınanmıştır; gerçek GitHub yazma işlemi henüz yapılmamıştır. Başarısız oluşturma sonrası boş özel depo kalabilir; kullanıcı incelemelidir. Ticari kaynak kodunu herkese açık depoya yüklemeyin.

## Zorunlu toplu kabul kapısı

`acceptance` işi dokuz matris işinin tamamının başarıyla bitmesini ve her artifact içindeki `archive.json` ile `result.json` raporlarının doğru platform, tam Node sürümü, arşiv özeti, 343/343 sonuç ve sıfır atlanan/iptal edilen/todo test içermesini zorunlu kılar. Tek bir eksik veya başarısız rapor matrisi reddeder. Raporlar imzasızdır; gerçek CI provenance için GitHub Actions run ve job kayıtları da incelenmelidir.

Yerel kontrol: `node --test --test-reporter=tap matrix-gate.test.mjs` (sentetik raporlar, gerçek Windows/macOS testi değildir). GitHub'dan indirilen artifact klasörleri için: `node matrix-gate.mjs ARTIFACT_DIRECTORY`. Bu sürüm yalnızca CI sarmalayıcısını değiştirir; RC12 ürün ZIP'i aynıdır.
