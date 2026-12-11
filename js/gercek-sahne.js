/* Gerçek zamanlı whiteprint sahnesi (Hut 8 yöntemi)
   - Geometri: Draco sıkıştırılmış GLB (blender/rt_disa.py). Işık ve gölge Blender'da dokulara pişmiş; tarayıcıda ışık hesabı yok
     (MeshBasicMaterial) → zayıf ekran kartında da hafif, her ekran yoğunluğunda keskin.
   - Zemin noktaları kodla (her çözünürlükte keskin) çizilir, pişmiş zemin gölgesiyle çarpılır.
   - Enerji hatları: tüp ağları; yanma oranı kaydırmaya bağlı (Blender'daki anahtar karelerle aynı zamanlama).
   - Kamera: Blender kamera yolu (kare başına hedef + yön), kaydırmayla kareler arasında yumuşak ara değer.
   - Yalnız kaydırma değişince ya da canlı bir şey varken çizer; boşta GPU kullanmaz.
   Kullanım: const s = new GercekSahne({ tuval, klasor: 'assets/3b/eko', bitti(s){} }); s.kare(f) → f: Blender karesi (1..son, ondalıklı)
*/
import * as THREE from 'three';
import { GLTFLoader } from './../assets/vendor/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from './../assets/vendor/jsm/loaders/DRACOLoader.js';

const B2T = (p) => new THREE.Vector3(p[0], p[2], -p[1]);   // Blender (Z yukarı) → three (Y yukarı)
const yum = (t) => t * t * (3 - 2 * t);

function anahtarDeger(k, f) {          // Blender anahtar kareleri (Bezier'e yakın yumuşak geçiş)
  if (!k || !k.length) return 1;
  if (f <= k[0][0]) return k[0][1];
  for (let i = 1; i < k.length; i++) if (f <= k[i][0]) { const a = k[i - 1], b = k[i]; return a[1] + (b[1] - a[1]) * yum((f - a[0]) / Math.max(1e-6, b[0] - a[0])); }
  return k[k.length - 1][1];
}

function tup(noktalar, r, seg = 8) {    // hat boyunca u = 0..1 (yanma oranı için)
  const P = noktalar.map(B2T), n = P.length, uz = [0];
  for (let i = 1; i < n; i++) uz.push(uz[i - 1] + P[i].distanceTo(P[i - 1]));
  const L = uz[n - 1] || 1, pos = [], uv = [], idx = [];
  const up = new THREE.Vector3(0, 1, 0), t = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    t.copy(P[Math.min(n - 1, i + 1)]).sub(P[Math.max(0, i - 1)]).normalize();
    a.copy(up).cross(t); if (a.lengthSq() < 1e-6) a.set(1, 0, 0); a.normalize(); b.copy(t).cross(a).normalize();
    for (let j = 0; j < seg; j++) {
      const q = j / seg * Math.PI * 2, c = Math.cos(q) * r, s = Math.sin(q) * r;
      pos.push(P[i].x + a.x * c + b.x * s, P[i].y + a.y * c + b.y * s, P[i].z + a.z * c + b.z * s); uv.push(uz[i] / L, j / seg);
    }
  }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < seg; j++) {
    const a0 = i * seg + j, a1 = i * seg + (j + 1) % seg, b0 = a0 + seg, b1 = a1 + seg; idx.push(a0, b0, a1, a1, b0, b1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}

const HAT_VS = `varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;
const HAT_FS = `uniform float p; uniform vec3 renk; uniform float guc; uniform float alfa; varying vec2 vUv;
  void main(){ if(vUv.x>p) discard; float bas=smoothstep(.06,0.,p-vUv.x); gl_FragColor=vec4(renk*(guc+bas*.6),alfa); }`;

export class GercekSahne {
  constructor(o) {
    this.o = o; this.f = 1; this.cizildi = -1; this.hazir = false;
    this.r = new THREE.WebGLRenderer({ canvas: o.tuval, antialias: true, alpha: false, powerPreference: 'high-performance' });
    // ekran kartı sınıfı: dahili/mobil kartta hafif dokular ve düşük çizim yoğunluğu
    let gpu = ''; try { const g = this.r.getContext(), di = g.getExtension('WEBGL_debug_renderer_info'); gpu = di ? g.getParameter(di.UNMASKED_RENDERER_WEBGL) : ''; } catch (e) {}
    this.zayif = /Intel|UHD|Iris|Radeon\(TM\)|Vega|Mali|Adreno|Apple GPU|PowerVR|SwiftShader|llvmpipe/i.test(gpu) || (navigator.deviceMemory || 8) <= 4;
    this.dprUst = Math.min(window.devicePixelRatio || 1, this.zayif ? 1.25 : 1.5); this.dpr = this.dprUst;
    // sahne yüklenene kadar ve tuval her yeniden ayrıldığında zemin rengi görünsün (varsayılan siyah "patlama" yapıyordu)
    this.r.setClearColor(0xeff0ef, 1); o.tuval.style.backgroundColor = '#eff0ef'; this.r.clear();
    this.r.setPixelRatio(this.dpr); this.olcum = { n: 0, t: 0, son: 0 }; this.r.outputColorSpace = THREE.SRGBColorSpace; this.r.toneMapping = THREE.NoToneMapping;
    this.s = new THREE.Scene(); this.k = new THREE.PerspectiveCamera(30, 1, 0.5, 900);
    this.hatlar = []; this.rotorlar = []; this.bekle = false; this.gorunur = true; this.t0 = performance.now();
    new IntersectionObserver((l) => { this.gorunur = l[0].isIntersecting; if (this.gorunur) this.iste(); }).observe(o.tuval);
    this.ciz = () => { this.bekle = false; this._ciz(); };
    addEventListener('resize', () => { this.boyut(); this.iste(); });
    this._yukle();
  }
  iste() { if (!this.bekle) { this.bekle = true; requestAnimationFrame(this.ciz); } }
  kare(f) { this.f = f; this.iste(); }
  boyut() {
    const c = this.o.tuval, w = c.clientWidth || innerWidth, h = c.clientHeight || innerHeight;
    this.r.setSize(w, h, false); this.W = w; this.H = h; if (!this.hazir) this.r.clear();
    const oran = w / h; this.bicim = oran >= 0.9 ? 'yatay' : (oran >= 0.62 ? 'kare' : 'dikey');
    const v = this.v; if (!v) return;
    const yar = v.kamera.sensor / 2 / v.kamera.lens;           // Blender: sensör geniş kenara uygulanır
    this.k.fov = THREE.MathUtils.radToDeg(2 * Math.atan(w >= h ? yar * h / w : yar)); this.k.aspect = oran;
    this.k.updateProjectionMatrix();
    if (this.M) { this.P0 = this.k.projectionMatrix.elements.slice(); this.kay = null; this.cizildi = -1; return; }   // kayma kare başına (_kamera)
    const bc = v.kamera.bicim[this.bicim], s = Math.max(w, h);
    this.k.projectionMatrix.elements[8] += 2 * bc.kayma[0] * s / w; this.k.projectionMatrix.elements[9] += 2 * bc.kayma[1] * s / h;
    this.k.projectionMatrixInverse.copy(this.k.projectionMatrix).invert();
    this.cizildi = -1;
  }
  async _yukle() {
    const k = this.o.klasor.replace(/\/$/, '');
    this.v = await (await fetch(k + '/veri.json')).json();
    const v = this.v, M = this.M = !!v.kamera.ornek, zr = v.zemin_renk || [0.94, 0.945, 0.94];   // M: hareketli sahne (rt_disa2)
    const arka = new THREE.Color().setRGB(zr[0], zr[1], zr[2], THREE.SRGBColorSpace);
    this.s.background = arka; this.s.fog = new THREE.Fog(arka, 140, 420);
    const draco = new DRACOLoader().setDecoderPath(new URL('../assets/vendor/draco/', import.meta.url).href);
    const gl = await new GLTFLoader().setDRACOLoader(draco).loadAsync(k + '/sahne.glb');
    const tl = new THREE.TextureLoader(), kucuk = this.zayif || Math.min(this.W || innerWidth, this.H || innerHeight) < 700, maxA = this.r.capabilities.getMaxAnisotropy();
    const onb = {};   // aynı doku bir kez yüklenir (ör. 164 hareketli düğüm tek atlası paylaşır)
    const doku = (ad) => onb[ad] || (onb[ad] = new Promise((ok) => tl.load(k + '/' + ad + (kucuk ? '-k' : '') + '.jpg', ok, undefined,
      () => tl.load(k + '/' + ad + '.png', ok, undefined, () => ok(null)))).then((t) => {   // doku yoksa düz beyaz kalır (sahne yine açılır)
        if (t) { t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = Math.min(8, maxA); t.generateMipmaps = true; } return t; }));
    const isler = []; let arazi = null; this.dyn = [];
    gl.scene.traverse((m) => {
      if (!m.isMesh) return; const ad = m.name.replace(/\.\d+$/, '');
      if (ad === 'zemin') { m.visible = false; return; }
      if (M && ad === 'arazi') { arazi = m; return; }
      m.material = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: true });
      const dad = M ? (ad.startsWith('dyn_') ? 'dinamik' : 'statik') : (ad.startsWith('rotor') ? 'rotor' : ad);
      if (dad === 'rotor') this.rotorlar.push({ m, q0: m.quaternion.clone(), faz: this.rotorlar.length * 1.3 });
      if (M && v.hareket[ad]) this.dyn.push({ o: m, K: v.hareket[ad] });
      isler.push(doku(dad).then((t) => { if (!t) return; m.material.map = t; m.material.needsUpdate = true; }));
    });
    this.s.add(gl.scene);
    if (arazi) {   // tepeli arazi: pişmiş ışık (UV) × dünya koordinatından kodla çizilen noktalar; kenarda ve uzakta zemine erir
      const at = (await doku('arazi')) || new THREE.DataTexture(new Uint8Array([236, 237, 236, 255]), 1, 1);
      at.needsUpdate = true;
      if (at.image && at.image.width > 1) {   // zemin rengi = pişmiş arazinin kenar ortalaması (dikiş görünmesin)
        const cv = document.createElement('canvas'); cv.width = cv.height = 32; const cx = cv.getContext('2d'); cx.drawImage(at.image, 0, 0, 32, 32);
        const d = cx.getImageData(0, 0, 32, 32).data; let r = 0, g = 0, b = 0, n = 0;
        for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) if (x < 2 || y < 2 || x > 29 || y > 29) { const i = (y * 32 + x) * 4; r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
        arka.setRGB(r / n / 255, g / n / 255, b / n / 255, THREE.SRGBColorSpace); this.s.background = arka; this.s.fog.color = arka;
      }
      this.aU = { g: { value: at }, arka: { value: arka }, nokta: { value: new THREE.Vector3(0.67, 0.688, 0.703) }, sis: { value: new THREE.Vector2(140, 420) } };
      arazi.material = new THREE.ShaderMaterial({ uniforms: this.aU,
        vertexShader: `varying vec2 vUv; varying vec3 w; varying float d; void main(){ vUv=uv; vec4 p=modelMatrix*vec4(position,1.); w=p.xyz; vec4 mv=viewMatrix*p; d=-mv.z; gl_Position=projectionMatrix*mv; }`,
        fragmentShader: `uniform sampler2D g; uniform vec3 arka; uniform vec3 nokta; uniform vec2 sis; varying vec2 vUv; varying vec3 w; varying float d;
          void main(){
            vec3 c = texture2D(g, vUv).rgb;
            c = mix(arka, c, smoothstep(.5,.43,max(abs(vUv.x-.5),abs(vUv.y-.5))));
            vec2 f = fract(w.xz/0.55)-.5; float r = length(f)*0.55; float aa = fwidth(r)*1.2;
            float m = (1.-smoothstep(0.055-aa, 0.055+aa, r)) * (1.-smoothstep(0.35,1.0,aa/0.055));
            c *= mix(vec3(1.), nokta, m);
            c = mix(c, arka, smoothstep(sis.x, sis.y, d));
            gl_FragColor = vec4(c,1.);
            #include <colorspace_fragment>
          }` });
    }
    // zemin: pişmiş gölge × kodla çizilen nokta deseni (keskin), dışarıda düz renge ve sise yumuşak geçiş
    if (!M) { const R = v.zemin.yaricap, zt = (await doku('zemin')) || new THREE.DataTexture(new Uint8Array([240, 241, 240, 255]), 1, 1); zt.needsUpdate = true; zt.flipY = false; zt.colorSpace = THREE.SRGBColorSpace; zt.anisotropy = Math.min(8, maxA);
    const zm = new THREE.ShaderMaterial({
      uniforms: { g: { value: zt }, R: { value: R }, arka: { value: arka.clone() }, nokta: { value: new THREE.Vector3(0.67, 0.688, 0.703) },
        sis: { value: new THREE.Vector2(140, 420) } },
      vertexShader: `varying vec3 w; varying float d; void main(){ vec4 p=modelMatrix*vec4(position,1.); w=p.xyz; vec4 mv=viewMatrix*p; d=-mv.z; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: `uniform sampler2D g; uniform float R; uniform vec3 arka; uniform vec3 nokta; uniform vec2 sis; varying vec3 w; varying float d;
        void main(){
          vec2 uv=vec2((w.x+R)/(2.*R), 1.-(-w.z+R)/(2.*R));
          vec3 c = texture2D(g, uv).rgb;
          float kenar = smoothstep(.5,.44,max(abs(uv.x-.5),abs(uv.y-.5)));
          c = mix(arka, c, kenar);
          vec2 q = w.xz/0.55; vec2 f = fract(q)-.5; float r = length(f)*0.55; float aa = fwidth(r)*1.2;
          float m = 1.-smoothstep(0.055-aa, 0.055+aa, r);
          m *= 1.-smoothstep(0.35,1.0,aa/0.055);   /* uzakta nokta kaybolur, titreşmez */
          c *= mix(vec3(1.), nokta, m);   /* nokta = zemin albedosuna oran (Blender: 0.62 / 0.925) */
          float s = smoothstep(sis.x, sis.y, d); c = mix(c, arka, s);
          gl_FragColor = vec4(c,1.);
          #include <colorspace_fragment>
        }`
    });
    const zg = new THREE.PlaneGeometry(900, 900); zg.rotateX(-Math.PI / 2);
    const zmesh = new THREE.Mesh(zg, zm); zmesh.position.y = 0; zmesh.renderOrder = -1; this.s.add(zmesh); }
    // enerji hatları: ışık hattı = çekirdek + hale; çizim hattı (ölçü, çit teli, kablo) = düz renk ince tüp
    const altin = new THREE.Color().setRGB(1.0, 0.74, 0.34, THREE.SRGBColorSpace), cekirdek = new THREE.Color().setRGB(1.0, 0.93, 0.74, THREE.SRGBColorSpace);
    v.hatlar.forEach((h) => {
      const n = h.kapali ? h.n.concat([h.n[0]]) : h.n;
      if (h.tip === 'ciz') {
        const rk = h.renk || [0.6, 0.62, 0.64], c = new THREE.ShaderMaterial({ uniforms: { p: { value: 0 }, renk: { value: new THREE.Color().setRGB(rk[0], rk[1], rk[2], THREE.SRGBColorSpace) }, guc: { value: 1.0 }, alfa: { value: 1 } },
          vertexShader: HAT_VS, fragmentShader: HAT_FS.replace('guc+bas*.6', 'guc') });
        const m1 = new THREE.Mesh(tup(n, Math.max(0.018, h.r || 0.02), 6), c); this.s.add(m1); this.hatlar.push({ k: h.acil, u: [c.uniforms.p], m: [m1] }); return;
      }
      const r = h.r || 0.05;
      const c = new THREE.ShaderMaterial({ uniforms: { p: { value: 0 }, renk: { value: cekirdek }, guc: { value: 1.0 }, alfa: { value: 1 } }, vertexShader: HAT_VS, fragmentShader: HAT_FS });
      const hl = new THREE.ShaderMaterial({ uniforms: { p: { value: 0 }, renk: { value: altin }, guc: { value: 0.85 }, alfa: { value: 0.32 } }, vertexShader: HAT_VS, fragmentShader: HAT_FS,
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
      const m1 = new THREE.Mesh(tup(n, r), c), m2 = new THREE.Mesh(tup(n, r * 3.4), hl);
      this.s.add(m1, m2); this.hatlar.push({ k: h.acil, u: [c.uniforms.p, hl.uniforms.p], m: [m1, m2] });
    });
    // kulenin feneri (eko: halka tamamlanınca yanar; yatırım modeli: hep yanık)
    if (v.fener) {
      const fm = new THREE.MeshBasicMaterial({ color: altin, transparent: true, opacity: 0, depthWrite: false }), fk = v.fener_konum || [0, 0, 0];
      const fb = new THREE.Mesh(new THREE.BoxGeometry(2.86, 1.84, 2.86), fm); fb.position.copy(B2T([fk[0], fk[1], fk[2] + 20.4 + 0.9])); this.s.add(fb); this.fener = { k: v.fener, m: fm };
    }
    await Promise.all(isler);
    this.son = M ? v.son : v.kamera.hedef.length; this.boyut();
    const bos = window.requestIdleCallback || ((f) => setTimeout(f, 30)), dokular = [];
    this.s.traverse((m) => { if (m.material && m.material.map) dokular.push(m.material.map); if (m.material && m.material.uniforms && m.material.uniforms.g) dokular.push(m.material.uniforms.g.value); });
    for (const t of dokular) await new Promise((ok) => bos(() => { this.r.initTexture(t); ok(); }, { timeout: 400 }));
    await new Promise((ok) => bos(() => { this._kamera(1); this.r.compile(this.s, this.k); ok(); }, { timeout: 400 }));
    this.hazir = true; this.cizildi = -1; this._ciz();
    if (this.o.bitti) this.o.bitti(this);
  }
  /* o anki görüntü (önceki bölümün büyüyen çerçevesi için): çizimin hemen ardından okunur */
  goruntu(f = 1) { const e = this.f; this.f = f; this.cizildi = -1; this._ciz(); const u = this.r.domElement.toDataURL('image/jpeg', 0.86); this.f = e; this.cizildi = -1; this.iste(); return u; }
  /* bir dünya noktasının ekran konumu (işaret kartları için): [x, y, görünür] */
  ekran(ad) {
    const p = this.v && this.v.isaret[ad]; if (!p) return null;
    const q = B2T(p).project(this.k); return [(q.x + 1) / 2 * this.W, (1 - q.y) / 2 * this.H, q.z < 1 && q.z > -1];
  }
  _kamera(f) {
    if (this.M) {   // her biçim için Blender'da örneklenmiş kamera: konum, hedef, objektif kayması (kare başına)
      const o = this.v.kamera.ornek[this.bicim], n = o.poz.length, x = Math.min(n - 1, Math.max(0, f - 1)), i = Math.floor(x), t = x - i, j = Math.min(n - 1, i + 1);
      const L = (A, k) => A[i][k] + (A[j][k] - A[i][k]) * t;
      const p = B2T([L(o.poz, 0), L(o.poz, 1), L(o.poz, 2)]), h = B2T([L(o.hedef, 0), L(o.hedef, 1), L(o.hedef, 2)]);
      this.k.position.copy(p); this.k.up.set(0, 1, 0); this.k.lookAt(h);
      const kx = L(o.kayma, 0), ky = L(o.kayma, 1);
      if (!this.kay || this.kay[0] !== kx || this.kay[1] !== ky) {
        this.kay = [kx, ky]; const e = this.k.projectionMatrix.elements, s = Math.max(this.W, this.H);
        for (let q = 0; q < 16; q++) e[q] = this.P0[q];
        e[8] += 2 * kx * s / this.W; e[9] += 2 * ky * s / this.H; this.k.projectionMatrixInverse.copy(this.k.projectionMatrix).invert();
      }
      const d = p.distanceTo(h), sn = d * 1.25, su = d * 3.4;   // sis kamera uzaklığına göre: ufuk yumuşakça zemine erir
      this.s.fog.near = sn; this.s.fog.far = su; if (this.aU) this.aU.sis.value.set(sn, su);
      return;
    }
    const v = this.v.kamera, n = this.son, x = Math.min(n - 1, Math.max(0, f - 1)), i = Math.floor(x), t = x - i, j = Math.min(n - 1, i + 1);
    const lerp = (A, k) => A[i][k] + (A[j][k] - A[i][k]) * t, uz = v.bicim[this.bicim].uz;
    const h = B2T([lerp(v.hedef, 0), lerp(v.hedef, 1), lerp(v.hedef, 2)]), d = B2T([lerp(v.fark, 0) * uz, lerp(v.fark, 1) * uz, lerp(v.fark, 2) * uz]);
    this.k.position.copy(h).add(d); this.k.up.set(0, 1, 0); this.k.lookAt(h);
  }
  /* hareketli düğümler: Blender'da kare kare örneklenmiş dünya dönüşümü (yalnız değiştiği karelerde kayıt); kareler arası ara değer */
  _hareket(f) {
    const n = Math.floor(f), t = f - n, qa = this._qa || (this._qa = new THREE.Quaternion()), qb = this._qb || (this._qb = new THREE.Quaternion());
    for (const d of this.dyn) {
      const K = d.K; let lo = 0, hi = K.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (K[m][0] <= n) lo = m; else hi = m - 1; }
      const a = K[lo], b = (K[lo + 1] && K[lo + 1][0] <= n + 1) ? K[lo + 1] : a, L = (k) => a[k] + (b[k] - a[k]) * t, o = d.o;
      const sx = L(8), sy = L(9), sz = L(10), g = (t < 0.5 ? a : b)[11] && Math.min(Math.abs(sx), Math.abs(sy), Math.abs(sz)) > 1e-4;
      o.visible = !!g; if (!g) continue;
      o.position.set(L(1), L(3), -L(2));                          // Blender (x, y, z) → three (x, z, −y)
      qa.set(a[4], a[6], -a[5], a[7]); if (b !== a) { qb.set(b[4], b[6], -b[5], b[7]); qa.slerp(qb, t); }
      o.quaternion.copy(qa); o.scale.set(sx, sz, sy);
    }
  }
  _ciz() {
    if (!this.hazir) return;
    const f = Math.round(this.f * 100) / 100, canli = this.rotorlar.length && this.gorunur && !document.hidden && !GercekSahne.azHareket;
    if (f === this.cizildi && !canli) return;
    // yalnız pervaneler dönüyorsa (kaydırma yok) saniyede ~30 kare yeter: ekran kartı boşta kalır, kaydırmaya yer açar
    if (f === this.cizildi && performance.now() - (this.sonCizim || 0) < 32) { this.iste(); return; }
    this.cizildi = f; this.sonCizim = performance.now();
    if (this.rotorlar.length) {   // pervaneler kendi ekseninde (yerel X = rüzgâr yönü) sürekli döner
      const a = GercekSahne.azHareket ? 0 : (performance.now() - this.t0) / 1000 * 0.9, q = new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0);
      for (const r of this.rotorlar) r.m.quaternion.copy(r.q0).multiply(q.setFromAxisAngle(X, a + r.faz));
    }
    this._kamera(f);
    if (this.dyn.length) this._hareket(f);
    for (const h of this.hatlar) { const p = anahtarDeger(h.k, f); for (const u of h.u) u.value = p; for (const m of h.m) m.visible = p > 0.001; }
    if (this.fener) this.fener.m.opacity = 0.85 * anahtarDeger(this.fener.k.map((a) => [a[0], Math.min(1, a[1] / (this.M ? 1 : 3.5))]), f);
    this.r.render(this.s, this.k);
    const sim = performance.now(), d = sim - this.olcum.son; this.olcum.son = sim;
    if (d < 100) { this.olcum.n++; this.olcum.t += d;
      if (this.olcum.n >= 40) { const ort = this.olcum.t / this.olcum.n; this.olcum.n = this.olcum.t = 0;
        // yalnız düşer (tuvalin yeniden ayrılması kendisi takılma yapar; inip çıkmaz), en çok iki kez
        if (ort > 22 && this.dpr > 1 && (this.dustu = (this.dustu || 0) + 1) <= 2) { this.dpr = Math.max(1, this.dpr - 0.25); this.r.setPixelRatio(this.dpr); this.boyut(); this.iste(); } } }   // tuval yeniden ayrılınca temizlenir: hemen yeniden çiz (yoksa siyah kalır)
    if (this.o.cizildi) this.o.cizildi(f);
    if (canli) this.iste();
  }
}
GercekSahne.azHareket = matchMedia('(prefers-reduced-motion: reduce)').matches;
window.GercekSahne = GercekSahne;
