// Simula una pista, un GPS de celular con error y tandas de vueltas.
const assert = require('assert'), M = require('./motor.js');
let sem = 7; const rnd = () => (sem = (sem * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
const px = [[600,342],[660,342],[750,340],[795,370],[795,410],[740,417],[660,424],[590,430],[530,430],[503,460],[505,520],[480,565],[440,575],[395,560],[365,510],[335,460],[285,438],[235,445],[190,475],[150,505],[100,512],[60,490],[45,450],[70,405],[120,382],[200,372],[270,375],[320,395],[360,435],[400,460],[440,445],[465,405],[500,365]];
const curvasIdx = [[2, 5], [8, 10], [10.2, 14], [15, 17], [19, 24], [26, 28], [28.3, 31]];
const fino = [];
px.forEach((_, i) => { const g = k => px[(i + k + px.length) % px.length], [a, b, c, d] = [g(-1), g(0), g(1), g(2)];
  for (let j = 0; j < 50; j++) { const u = j / 50; fino.push([0, 1].map(e => 0.5 * (2 * b[e] + (c[e] - a[e]) * u + (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e]) * u * u + (3 * b[e] - a[e] - 3 * c[e] + d[e]) * u ** 3))); } });
let per = 0; const acum = fino.map((p, i) => { const q = fino[(i + 1) % fino.length], a = per; per += Math.hypot(q[0] - p[0], q[1] - p[1]); return a; });
const esc = 510 / per, N = 1020, ds = 0.5; // un punto real cada medio metro
let j = 0; const real = Array.from({ length: N }, (_, i) => { while (j + 1 < acum.length && acum[j + 1] * esc <= i * ds) j++; return [fino[j][0] * esc, -fino[j][1] * esc]; });
const metro = i => acum[Math.round(i * 50)] * esc, curvasReal = curvasIdx.map(c => c.map(metro));
const LAT = -35, LON = -60;
function gps() { let ex = 3 * gauss(), ey = 3 * gauss();
  return (t, i, v) => { const r = Math.exp(-1 / 30), w = 3 * Math.sqrt(1 - r * r); ex = ex * r + w * gauss(); ey = ey * r + w * gauss();
    const a = real[(i + N) % N], b = real[(i + 4) % N], x = a[0] + ex + 0.5 * gauss(), y = a[1] + ey + 0.5 * gauss();
    return { t: Math.round(t * 1000), lat: LAT + y / 110540, lon: LON + x / (111320 * Math.cos(LAT * Math.PI / 180)), acc: 5,
      v: Math.max(0, v + 0.3 * gauss()), rumbo: (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180 / Math.PI + 360) % 360 }; }; }
function caminar() { const g = gps(), ps = []; for (let t = 0; t * 1.4 <= 510; t++) ps.push(g(t, Math.round(t * 1.4 / ds), 1.4));
  return M.crearPista(ps, curvasReal.map(c => c.map(s => s / 1.4 * 1000))); }
// factor(vuelta, curva): 1 = al límite; menos = más lento en esa curva
function correr(nV, factor) {
  const curvatura = real.map((_, i) => { const a = real[(i + N - 8) % N], b = real[i], c = real[(i + 8) % N];
    let d = Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]); d = Math.atan2(Math.sin(d), Math.cos(d)); return Math.abs(d) / 4; });
  const T = N * nV + 200, v = Array.from({ length: T }, (_, i) => { const s = (i % N) * ds, c = curvasReal.findIndex(([a, b]) => s >= a && s <= b);
    return Math.min(17, Math.sqrt(7 / Math.max(curvatura[i % N], 0.01))) * (c < 0 ? 1 : factor(Math.floor(i / N), c)); });
  v[0] = 3; for (let i = 1; i < T; i++) v[i] = Math.min(v[i], Math.sqrt(v[i - 1] ** 2 + 2 * 2.5 * ds));
  for (let i = T - 2; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[i + 1] ** 2 + 2 * 4 * ds));
  const tt = [0]; for (let i = 1; i < T; i++) tt.push(tt[i - 1] + ds / ((v[i] + v[i - 1]) / 2));
  const g = gps(), ps = []; let i = 0; for (let t = 0; t < tt[T - 1]; t++) { while (tt[i + 1] < t) i++; ps.push(g(t, i % N, v[i])); }
  return { ps, durs: Array.from({ length: nV }, (_, k) => tt[(k + 1) * N] - tt[k * N]) };
}
module.exports = { caminar, correr, rnd };
if (require.main === module) {
  const rms = a => Math.sqrt(M.media(a.map(x => x * x))), errV = [], falsa = [], acierto = []; let largo = [];
  for (let rep = 0; rep < 40; rep++) {
    const p = caminar(); largo.push(p.L); assert.equal(p.curvas.length, 7);
    const ida = M.textoAPista(M.pistaATexto(p)); assert(Math.abs(ida.L - p.L) < 0.1 && ida.pts.length === p.pts.length);
    // Piloto parejo: todo lo que "pierda" es error del GPS.
    const a = correr(12, () => 0.9), ra = M.vueltas(ida, a.ps);
    assert.equal(ra.cortes, 0); assert(ra.vueltas.length >= 11 && ra.vueltas.length <= 12, 'vueltas ' + ra.vueltas.length);
    const des = a.durs.length - ra.vueltas.length; ra.vueltas.slice(1).forEach((v, i) => errV.push(v.dur - a.durs[i + 1 + des]));
    falsa.push(...M.analizar(ida, ra.vueltas).curvas.map(c => c.pierde));
    // Piloto que falla seguido en una curva.
    const mala = rep % 7, b = correr(12, (v, c) => c === mala && v % 3 ? 0.6 : 0.9), rb = M.analizar(ida, M.vueltas(ida, b.ps).vueltas);
    acierto.push(rb.curvas.map((c, i) => [c.pierde, i]).sort((x, y) => y[0] - x[0])[0][1] === mala);
    // Un corte de GPS se avisa y no inventa una vuelta.
    const c = M.vueltas(ida, a.ps.filter(q => q.t < 100000 || q.t > 115000)); assert.equal(c.cortes, 1); assert(c.vueltas.length < ra.vueltas.length);
  }
  falsa.sort((a, b) => a - b);
  console.log('largo', Math.min(...largo).toFixed(0), '-', Math.max(...largo).toFixed(0), 'm | vuelta', M.media(errV).toFixed(2), '±', rms(errV).toFixed(2), 's');
  console.log('pérdida falsa por curva: media', M.media(falsa).toFixed(2), 'p95', falsa[Math.floor(falsa.length * .95)].toFixed(2), '| acierta la curva mala', acierto.filter(Boolean).length, '/', acierto.length);
  console.log('duraciones', correr(3, () => .9).durs.map(x => x.toFixed(1)).join(' '));
  assert(rms(errV) < 0.5); assert(acierto.filter(Boolean).length >= 36);
}
