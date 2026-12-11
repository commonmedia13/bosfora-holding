/* Kaydırmaya bağlı kare oynatıcı — düşük bellek, takılmasız
   - Ekran oranına göre doğru kare setini seçer (yatay / kare / dikey).
   - Kareler fetch → Blob → createImageBitmap ile ana iş parçacığının dışında çözülür ve ÇÖZÜLÜRKEN tuvalin boyutuna
     ölçeklenir: çizim, ölçeklemesiz düz bir kopya olur (zayıf işlemcide en pahalı iş buydu).
   - Bellekte yalnız o anki karenin çevresindeki küçük bir pencere tutulur (ileri yön öncelikli); uzaklaşan kareler bırakılır.
   - Yalnız kare değişince çizer; boşta işlemci kullanmaz.
   Kullanım: new KareOynatici({ bolum, tuval, setler: { yatay: {adres(i), adet}, ... }, harita, guncelle(i, set, p, olcek, pHam) })
*/
(function () {
  "use strict";
  var bellek = navigator.deviceMemory || 4;
  var DUSUK = bellek <= 2 || !!(navigator.connection && navigator.connection.saveData) || (navigator.hardwareConcurrency || 8) <= 2;
  var BMP = !!(window.createImageBitmap && window.fetch);
  // küçültme kalitesi: "medium" büyük oranda küçültürken (telefon) ana iş parçacığını kilitliyor → orana göre seçilir
  function kalite(sk) { return window.KO_KALITE || (sk < 0.8 ? "low" : "medium"); }
  function KareOynatici(o) {
    this.o = o;
    this.ileri = DUSUK ? 6 : 10;     // kaydırma yönünde hazır tutulan kare
    this.geri = DUSUK ? 2 : 4;       // ters yönde
    this.onYukle = DUSUK ? 2 : 3;    // aynı anda en çok çözme
    this.bmp = new Map(); this.yukleniyor = new Set();
    this.set = null; this.setAdi = ""; this.i = 0; this.yon = 1; this.cizilen = -1; this.bekliyor = false;
    this.kw = 0; this.kh = 0;        // kaynak kare boyutu (ilk kareden)
    var s = this;
    this.ciz = function () { s.bekliyor = false; s._ciz(); };
    this.iste = function () { if (!s.bekliyor) { s.bekliyor = true; requestAnimationFrame(s.ciz); } };
    addEventListener("scroll", this.iste, { passive: true });
    addEventListener("resize", function () { s._setSec(); s.cizilen = -1; s.iste(); });
    this._setSec(); this.iste();
  }
  KareOynatici.prototype._birak = function () {
    this.bmp.forEach(function (b) { if (b.close) b.close(); }); this.bmp.clear(); this.cizilen = -1;
  };
  KareOynatici.prototype._setSec = function () {
    var t = this.o.tuval, oran = t.clientWidth / Math.max(1, t.clientHeight);
    // yatay ≥ 0,9 (masaüstü) · kare 0,62–0,9 (dikey tablet) · dikey < 0,62 (telefon)
    var ad = oran >= 0.9 ? "yatay" : (oran >= 0.62 ? "kare" : "dikey");
    if (!this.o.setler[ad]) ad = ad === "kare" ? (this.o.setler.dikey ? "dikey" : "yatay") : Object.keys(this.o.setler)[0];
    if (ad !== this.setAdi) { this._birak(); this.setAdi = ad; this.set = this.o.setler[ad]; this.kw = this.kh = 0; }
    // kareler en çok 1600 px: tuvali daha büyük açmak yalnız işi artırır
    // telefonda tuval 1,25 yoğunlukla açılır: kaynak kare 900 px, daha yüksek çözünürlük görüntüye bir şey katmıyor ama çizimi ağırlaştırıyor
    var dpr = Math.min(devicePixelRatio || 1, DUSUK ? 1 : (t.clientWidth < 700 ? 1.25 : 1.5));
    if (t.clientWidth * dpr > 1600) dpr = 1600 / t.clientWidth;
    var w = Math.round(t.clientWidth * dpr), h = Math.round(t.clientHeight * dpr);
    if (t.width !== w || t.height !== h) { t.width = w; t.height = h; this.ctx = null; this._birak(); }
  };
  KareOynatici.prototype._olcu = function () {   // kaynak kareyi tuvale "cover" oturtan ölçek
    var t = this.o.tuval, sk = Math.max(t.width / this.kw, t.height / this.kh);
    return { sk: sk, w: Math.round(this.kw * sk), h: Math.round(this.kh * sk) };
  };
  KareOynatici.prototype._yukle = function (i) {
    if (i < 0 || i >= this.set.adet || this.bmp.has(i) || this.yukleniyor.has(i) || this.yukleniyor.size >= this.onYukle) return false;
    var s = this, set = this.set, t = this.o.tuval, tw = t.width, th = t.height; this.yukleniyor.add(i);
    var is;
    if (BMP) {
      is = fetch(set.adres(i)).then(function (r) { if (!r.ok) throw 0; return r.blob(); }).then(function (bl) {
        if (!s.kw) return createImageBitmap(bl).then(function (b) { s.kw = b.width; s.kh = b.height; var m = s._olcu(); b.close && b.close(); return createImageBitmap(bl, { resizeWidth: m.w, resizeHeight: m.h, resizeQuality: kalite(m.sk) }); });
        var m = s._olcu(); return createImageBitmap(bl, { resizeWidth: m.w, resizeHeight: m.h, resizeQuality: kalite(m.sk) });
      });
    } else {
      is = new Promise(function (ok, hata) { var img = new Image(); img.decoding = "async"; img.onload = function () { if (!s.kw) { s.kw = img.naturalWidth; s.kh = img.naturalHeight; } ok(img); }; img.onerror = hata; img.src = set.adres(i); });
    }
    is.then(function (b) {
        if (set === s.set && t.width === tw && t.height === th) { s.bmp.set(i, b); if (i === s.i || s.cizilen === -1) s.iste(); }
        else if (b.close) b.close();
      })
      .catch(function () {})
      .then(function () { s.yukleniyor.delete(i); s._doldur(); });
    return true;
  };
  KareOynatici.prototype._doldur = function () {   // önce o anki kare, sonra kaydırma yönü, sonra ters yön
    var i = this.i, y = this.yon, a = this.adim || 1;
    if (!this._yukle(i) && this.yukleniyor.size >= this.onYukle) return;
    // hızlı kaydırmada zaten atlanacak ara kareler çözülmez: kaydırma hızı kadar adımla ileri yüklenir
    for (var k = 1; k <= this.ileri; k++) { this._yukle(i + y * k * a); if (this.yukleniyor.size >= this.onYukle) return; }
    for (k = 1; k <= this.geri; k++) { this._yukle(i - y * k); if (this.yukleniyor.size >= this.onYukle) return; }
  };
  KareOynatici.prototype._ciz = function () {
    var o = this.o, r = o.bolum.getBoundingClientRect();
    if (r.bottom < -innerHeight || r.top > innerHeight * 2) { if (this.bmp.size) this._birak(); return; }   // uzaktayken bellek boşalır
    var p = Math.max(0, Math.min(1, -r.top / (r.height - innerHeight))), pHam = p;
    // hız haritası (isteğe bağlı): [[kaydırma oranı, kare oranı], ...]; yeniden render gerekmez
    if (o.harita) { var h = o.harita, k = 1; while (k < h.length - 1 && p > h[k][0]) k++;
      var a = h[k - 1], b2 = h[k]; p = a[1] + (b2[1] - a[1]) * Math.max(0, Math.min(1, (p - a[0]) / Math.max(1e-6, b2[0] - a[0]))); }
    var i = Math.round(p * (this.set.adet - 1));
    if (i !== this.i) this.yon = i > this.i ? 1 : -1;
    // kare başına ilerleme (yumuşatılmış): 1 = yavaş kaydırma, 3+ = hızlı
    var simdi = performance.now(), dt = Math.max(8, simdi - (this.sonT || simdi - 16)); this.sonT = simdi;
    var hz = Math.abs(i - this.i) * 16 / dt; this.hiz = (this.hiz || 0) * 0.8 + hz * 0.2;
    this.adim = Math.max(1, Math.min(4, Math.round(this.hiz)));
    this.i = i;
    this._doldur();
    var s = this;
    this.bmp.forEach(function (bm, j) { var d = (j - i) * s.yon; if (d > s.ileri * (s.adim || 1) + 2 || d < -(s.geri + 2)) { if (bm.close) bm.close(); s.bmp.delete(j); } });
    // istenen kare henüz yoksa, eldeki en yakın kare (önce geride kalan) çizilir
    var bm = this.bmp.get(i), d = 0;
    while (!bm && d < this.ileri + 2) { d++; bm = this.bmp.get(i - this.yon * d) || this.bmp.get(i + this.yon * d); }
    if (bm && this.kw && (this.cizilen !== i || d)) {
      var t = o.tuval, c = this.ctx || (this.ctx = t.getContext("2d", { alpha: false })), m = this._olcu();
      var x = Math.round((t.width - m.w) / 2), y = Math.round((t.height - m.h) / 2);
      if (bm.width === m.w && bm.height === m.h) c.drawImage(bm, x, y); else c.drawImage(bm, x, y, m.w, m.h);
      this.cizilen = d ? -1 : i;
      var oc = t.width / t.clientWidth;
      this.olcek = { sk: m.sk / oc, ox: x / oc, oy: y / oc, bw: this.kw, bh: this.kh };
    }
    if (o.guncelle) o.guncelle(i, this.setAdi, p, this.olcek, pHam);   // pHam: hız haritasından önceki kaydırma oranı
  };
  window.KareOynatici = KareOynatici;
})();
