// Cálculo de vueltas a partir del GPS del celular. Sin pantalla: se prueba con `node test.js`.
// Un "punto" de GPS es { t (ms), lat, lon, acc (m), v (m/s o null), rumbo (grados o null) }.
const Motor = (() => {
  const RAD = Math.PI / 180, PASO = 3;
  const GPS_LEJOS = 20;      // m: más lejos que esto, no está en la pista
  const CORTE = 4000;        // ms sin GPS que cortan la vuelta
  const media = a => a.reduce((x, y) => x + y, 0) / a.length;
  const mediana = a => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };
  const mod = (a, n) => ((a % n) + n) % n;

  const aMetros = (o, p) => [(p.lon - o.lon) * 111320 * Math.cos(o.lat * RAD), (p.lat - o.lat) * 110540];

  // ---------- Pista ----------

  // puntos: la caminata, de largada a largada. marcas: [[tEmpieza, tTermina], ...]
  function crearPista(puntos, marcas) {
    const ps = puntos.filter(p => p.acc <= 20);
    if (ps.length < 20) throw new Error('El GPS no llegó a tomar la pista. Probá de nuevo a cielo abierto.');
    if (!marcas.length) throw new Error('No marcaste ninguna curva.');
    const o = { lat: ps[0].lat, lon: ps[0].lon };
    const xy = ps.map(p => aMetros(o, p));
    const ini = xy[0], fin = xy[xy.length - 1];
    const hueco = [fin[0] - ini[0], fin[1] - ini[1]];
    if (Math.hypot(...hueco) > 35) throw new Error('Terminaste lejos de la largada. Hay que dar la vuelta completa.');
    // Reparte el error de cierre a lo largo de la caminata y suaviza el temblor del GPS.
    const t0 = ps[0].t, dur = ps[ps.length - 1].t - t0;
    const cer = xy.map((q, i) => { const f = (ps[i].t - t0) / dur; return [q[0] - hueco[0] * f, q[1] - hueco[1] * f]; });
    const suave = cer.map((_, i) => {
      let w = 0, x = 0, y = 0;
      for (let j = 0; j < cer.length; j++) {
        let dt = Math.abs(ps[j].t - ps[i].t); dt = Math.min(dt, dur - dt) / 1000;
        if (dt > 8) continue;
        const k = Math.exp(-dt * dt / 12); w += k; x += k * cer[j][0]; y += k * cer[j][1];
      }
      return [x / w, y / w];
    });
    const q = [suave[0]], tq = [t0];
    suave.forEach((p, i) => { const u = q[q.length - 1]; if (Math.hypot(p[0] - u[0], p[1] - u[1]) >= PASO) { q.push(p); tq.push(ps[i].t); } });
    q.push(q[0]); tq.push(t0 + dur);
    const ac = [0];
    for (let i = 1; i < q.length; i++) ac.push(ac[i - 1] + Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]));
    const L = ac[ac.length - 1];
    if (L < 100) throw new Error('La vuelta dio menos de 100 metros. Hay que recorrer la pista entera.');
    const interp = (xs, ys, x) => {
      let i = 1; while (i < xs.length - 1 && xs[i] < x) i++;
      const f = Math.min(1, Math.max(0, (x - xs[i - 1]) / (xs[i] - xs[i - 1] || 1)));
      return ys[i - 1] + f * (ys[i] - ys[i - 1]);
    };
    const n = Math.round(L / PASO), xs = q.map(p => p[0]), ysq = q.map(p => p[1]);
    const pts = Array.from({ length: n }, (_, i) => [interp(ac, xs, i * L / n), interp(ac, ysq, i * L / n)]);
    const curvas = [];
    for (const [a, b] of marcas) {
      let s0 = interp(tq, ac, a), s1 = interp(tq, ac, b);
      const ant = curvas.length ? curvas[curvas.length - 1][1] : 0;
      if (s0 - ant < 5) s0 = ant;
      if (s1 - s0 >= 5) curvas.push([s0, s1]);
    }
    if (!curvas.length) throw new Error('Las curvas quedaron demasiado cortas. Marcá dónde empieza y dónde termina cada una.');
    return { lat: o.lat, lon: o.lon, L, pts, curvas };
  }

  // La pista entera como texto corto, para pasarla en un link.
  function pistaATexto(p) {
    let ax = 0, ay = 0;
    const d = p.pts.map(([x, y]) => { const X = Math.round(x * 10), Y = Math.round(y * 10), r = `${X - ax}.${Y - ay}`; ax = X; ay = Y; return r; });
    return [Math.round(p.lat * 1e6) + '.' + Math.round(p.lon * 1e6), Math.round(p.L * 10),
      p.curvas.map(c => c.map(s => Math.round(s * 10)).join('.')).join('_'), d.join('_')].join('~');
  }
  function textoAPista(txt) {
    const par = s => s.split('.').map(Number);
    const [o, L, cs, d] = txt.split('~');
    const [lat, lon] = par(o); let x = 0, y = 0;
    const p = { lat: lat / 1e6, lon: lon / 1e6, L: L / 10, curvas: cs.split('_').map(c => par(c).map(v => v / 10)),
      pts: d.split('_').map(par).map(([dx, dy]) => { x += dx; y += dy; return [x / 10, y / 10]; }) };
    const nums = [p.lat, p.lon, p.L, ...p.curvas.flat(), ...p.pts.flat()];
    if (!nums.every(Number.isFinite) || p.pts.length < 30 || p.L < 100 || p.curvas.some(c => c.length !== 2)) throw new Error('Pista inválida');
    return p;
  }

  // Cada curva se parte en entrada y salida; lo que queda entre curvas es recta.
  function tramos(p) {
    const r = [], n = p.curvas.length;
    p.curvas.forEach(([a, b], i) => {
      const m = (a + b) / 2, sig = i + 1 < n ? p.curvas[i + 1][0] : p.L;
      r.push({ tipo: 'entrada', curva: i, partes: [[a, m]] }, { tipo: 'salida', curva: i, partes: [[m, b]] });
      const partes = [[b, sig]];
      if (i === n - 1) partes.push([0, p.curvas[0][0]]);
      const reales = partes.filter(([x, y]) => y - x > 0.5);
      if (reales.length) r.push({ tipo: 'recta', curva: i, partes: reales });
    });
    return r;
  }

  // ---------- Ubicar el karting sobre la pista ----------

  // Busca el punto de la pista más cercano, contando también hacia dónde va
  // (hay tramos paralelos a pocos metros que se corren en sentido contrario).
  function proyectar(p, q, rumbo, desde, hasta) {
    const n = p.pts.length, h = p.L / n; let mejor = null;
    for (let k = Math.floor(desde / h); k <= Math.ceil(hasta / h); k++) {
      const a = p.pts[mod(k, n)], b = p.pts[mod(k + 1, n)], dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy || 1;
      const f = Math.min(1, Math.max(0, ((q[0] - a[0]) * dx + (q[1] - a[1]) * dy) / l2));
      const d = Math.hypot(a[0] + f * dx - q[0], a[1] + f * dy - q[1]);
      const costo = d * d + (rumbo == null ? 0 : 200 * (1 - Math.cos(rumbo - Math.atan2(dx, dy))));
      if (!mejor || costo < mejor.costo) mejor = { costo, d, s: (k + f) * h };
    }
    return mejor;
  }

  function pasadas(p, puntos) {
    const todas = []; let act = null, ant = null, cortes = 0;
    for (const f of puntos) {
      if (!(f.acc <= 25)) continue;
      const q = aMetros(p, f), dt = ant ? (f.t - ant.t) / 1000 : 0;
      if (ant && dt <= 0.05) continue;
      if (dt * 1000 > CORTE) { cortes++; act = null; }
      const mov = ant && dt * 1000 <= CORTE ? [q[0] - ant.q[0], q[1] - ant.q[1]] : null;
      const v = f.v ?? (mov ? Math.hypot(...mov) / dt : 0);
      const rumbo = v < 2.5 ? null : f.rumbo != null ? f.rumbo * RAD : mov ? Math.atan2(mov[0], mov[1]) : null;
      ant = { t: f.t, q };
      if (act) {
        const u = act[act.length - 1], paso = (f.t - u.t) / 1000 * (u.v + v) / 2;
        const m = proyectar(p, q, rumbo, u.s + paso - 15 - paso * 0.6, u.s + paso + 15 + paso * 0.6);
        if (m.d <= GPS_LEJOS) { act.push({ t: f.t, s: m.s, v, vGps: f.v != null }); continue; }
        if (f.t - u.t < CORTE) continue;
        act = null;
      }
      if (rumbo == null) continue; // para engancharse a la pista tiene que estar andando
      const m = proyectar(p, q, rumbo, 0, p.L - 0.01);
      if (m.d <= GPS_LEJOS && m.costo < 500) { act = [{ t: f.t, s: m.s, v, vGps: f.v != null }]; todas.push(act); }
    }
    return { todas: todas.filter(r => r.length > 5), cortes };
  }

  // Filtro de Kalman ida y vuelta: junta posición (floja) con velocidad del GPS (buena).
  function suavizar(r) {
    const RS = 16, RV = 0.5, QA = 12, F = [];
    let x = [r[0].s, r[0].v], P = [25, 0, 9];
    r.forEach((m, i) => {
      const dt = i ? (m.t - r[i - 1].t) / 1000 : 0;
      const xp = [x[0] + dt * x[1], x[1]];
      const Pp = [P[0] + 2 * dt * P[1] + dt * dt * P[2] + QA * dt ** 4 / 4, P[1] + dt * P[2] + QA * dt ** 3 / 2, P[2] + QA * dt * dt];
      x = [...xp]; P = [...Pp];
      let S = P[0] + RS, k0 = P[0] / S, k1 = P[1] / S, e = m.s - x[0];
      x = [x[0] + k0 * e, x[1] + k1 * e]; P = [P[0] * (1 - k0), P[1] * (1 - k0), P[2] - k1 * P[1]];
      if (m.vGps) {
        S = P[2] + RV; k0 = P[1] / S; k1 = P[2] / S; e = m.v - x[1];
        x = [x[0] + k0 * e, x[1] + k1 * e]; P = [P[0] - k0 * P[1], P[1] * (1 - k1), P[2] * (1 - k1)];
      }
      F.push({ x, P, xp, Pp, dt });
    });
    let xs = F[F.length - 1].x; const out = [{ t: r[r.length - 1].t, s: xs[0], v: xs[1] }];
    for (let i = F.length - 2; i >= 0; i--) {
      const { x, P } = F[i], { xp, Pp, dt } = F[i + 1];
      const a = P[0] + dt * P[1], b = P[1] + dt * P[2], det = Pp[0] * Pp[2] - Pp[1] ** 2;
      const C = [(a * Pp[2] - P[1] * Pp[1]) / det, (P[1] * Pp[0] - a * Pp[1]) / det, (b * Pp[2] - P[2] * Pp[1]) / det, (P[2] * Pp[0] - b * Pp[1]) / det];
      const d0 = xs[0] - xp[0], d1 = xs[1] - xp[1];
      xs = [x[0] + C[0] * d0 + C[1] * d1, x[1] + C[2] * d0 + C[3] * d1];
      out.unshift({ t: r[i].t, s: xs[0], v: Math.max(0, xs[1]) });
    }
    return out;
  }

  // Momento (s) y velocidad al pasar por el metro s.
  function cruce(r, s) {
    for (let i = 0; i + 1 < r.length; i++) {
      const a = r[i], b = r[i + 1];
      if (!(a.s <= s && b.s > s)) continue;
      const h = (b.t - a.t) / 1000; let lo = 0, hi = 1;
      for (let k = 0; k < 25; k++) {
        const u = (lo + hi) / 2, u2 = u * u, u3 = u2 * u;
        const y = (2 * u3 - 3 * u2 + 1) * a.s + (u3 - 2 * u2 + u) * h * a.v + (3 * u2 - 2 * u3) * b.s + (u3 - u2) * h * b.v;
        if (y < s) lo = u; else hi = u;
      }
      return { t: a.t / 1000 + lo * h, v: a.v + lo * (b.v - a.v) };
    }
    return null;
  }

  function vueltas(p, puntos) {
    const { todas, cortes } = pasadas(p, puntos), tr = tramos(p), res = [];
    for (const cruda of todas) {
      const r = suavizar(cruda), max = r[r.length - 1].s;
      for (let k = Math.ceil(r[0].s / p.L); (k + 1) * p.L < max; k++) {
        const c = s => cruce(r, k * p.L + s), ini = c(0), fin = c(p.L);
        if (!ini || !fin) continue;
        const t = tr.map(x => x.partes.reduce((a, [s0, s1]) => a + c(s1).t - c(s0).t, 0));
        const curvas = p.curvas.map(([a, b]) => ({ entra: c(a).v, sale: c(b).v }));
        res.push({ t0: ini.t, dur: fin.t - ini.t, tramos: t, curvas });
      }
    }
    if (res.length) { const m = mediana(res.map(v => v.dur)); res.forEach(v => { v.lenta = v.dur > 1.25 * m; }); }
    return { vueltas: res, cortes };
  }

  // Compara tus mejores pasadas por cada tramo con tu promedio.
  const MINIMO = 4;
  function analizar(p, vs) {
    const ok = vs.filter(v => !v.lenta), n = ok.length;
    if (n < MINIMO) return null;
    const k = Math.max(1, Math.round(n / 4));
    const pierde = f => { const o = ok.map(f).sort((a, b) => a - b); return media(o) - media(o.slice(0, k)); };
    const tr = tramos(p);
    return {
      tramos: tr.map((x, i) => ({ ...x, pierde: pierde(v => v.tramos[i]) })),
      curvas: p.curvas.map((_, c) => {
        const idx = tr.flatMap((x, i) => x.curva === c && x.tipo !== 'recta' ? [i] : []);
        const total = v => idx.reduce((a, i) => a + v.tramos[i], 0);
        const o = [...ok].sort((a, b) => total(a) - total(b)), bien = o.slice(0, k), resto = o.slice(k);
        const vel = (g, q) => media(g.map(v => v.curvas[c][q])) * 3.6;
        return { pierde: pierde(total), entra: vel(ok, 'entra'), sale: vel(ok, 'sale'),
          difEntra: vel(bien, 'entra') - vel(resto, 'entra'), difSale: vel(bien, 'sale') - vel(resto, 'sale') };
      }),
    };
  }

  return { crearPista, pistaATexto, textoAPista, tramos, vueltas, analizar, media, MINIMO };
})();
if (typeof module !== 'undefined') module.exports = Motor;
