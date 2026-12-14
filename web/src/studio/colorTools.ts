/*
 * Réglages avancés repris de Lightroom : courbes de tonalité, TSL (couleur par couleur),
 * étalonnage des couleurs (ombres / tons moyens / hautes lumières) et calibration.
 */
export type Pt = [number, number];
export type Curves = { m?: Pt[]; r?: Pt[]; g?: Pt[]; b?: Pt[] };
/** TSL : 8 couleurs dans l'ordre de Lightroom (rouge, orange, jaune, vert, aqua, bleu, violet, magenta), −100 à 100. */
export type Hsl = { h: number[]; s: number[]; l: number[] };
export type Grade = { sh?: [number, number]; mid?: [number, number]; hi?: [number, number] }; // [teinte 0–360, saturation 0–100]
export type Calib = { rh?: number; rs?: number; gh?: number; gs?: number; bh?: number; bs?: number };

export const HSL_COLORS = [
  { k: "rouge", c: "#d9443b" }, { k: "orange", c: "#e8873a" }, { k: "jaune", c: "#e8cf3a" }, { k: "vert", c: "#5cae4c" },
  { k: "aqua", c: "#4cb8b0" }, { k: "bleu", c: "#3d6fd1" }, { k: "violet", c: "#8a55c9" }, { k: "magenta", c: "#cf4fa6" },
];
export const HSL_CENTERS = [0, 30, 60, 120, 180, 240, 270, 300, 360];
export const emptyHsl = (): Hsl => ({ h: Array(8).fill(0), s: Array(8).fill(0), l: Array(8).fill(0) });

/** Courbe passant par des points (0–255), lissée sans dépassement (spline monotone, comme Lightroom). */
function spline(pts: Pt[] | undefined): (x: number) => number {
  const p = (pts && pts.length >= 2 ? [...pts] : [[0, 0], [255, 255]] as Pt[]).sort((a, b) => a[0] - b[0]);
  const n = p.length, d: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / Math.max(1e-6, p[i + 1][0] - p[i][0]));
  m.push(d[0]);
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], s = a * a + b * b;
    if (s > 9) { const t = 3 / Math.sqrt(s); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (x: number) => {
    if (x <= p[0][0]) return p[0][1];
    if (x >= p[n - 1][0]) return p[n - 1][1];
    let i = 0; while (x > p[i + 1][0]) i++;
    const h = p[i + 1][0] - p[i][0], t = (x - p[i][0]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * m[i + 1];
  };
}
/** Table 256 × RVB : courbe générale puis courbe de chaque canal. */
export function curveLut(c?: Curves): Uint8Array {
  const fm = spline(c?.m), fr = spline(c?.r), fg = spline(c?.g), fb = spline(c?.b);
  const out = new Uint8Array(256 * 4);
  const cl = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  for (let i = 0; i < 256; i++) {
    const m = fm(i);
    out[i * 4] = cl(fr(m)); out[i * 4 + 1] = cl(fg(m)); out[i * 4 + 2] = cl(fb(m)); out[i * 4 + 3] = 255;
  }
  return out;
}
export const hasCurves = (c?: Curves) => !!c && (["m", "r", "g", "b"] as const).some((k) => (c[k] ?? []).some(([x, y]) => Math.abs(x - y) > 0.5));

function hueRgb(h: number): [number, number, number] {
  const f = (n: number) => { const k = (n + h / 60) % 6; return 1 - Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5), f(3), f(1)];
}
/** Couleur ajoutée aux ombres / tons moyens / hautes lumières (déjà dosée). */
export function gradeVec(g?: [number, number]): [number, number, number] {
  if (!g || !g[1]) return [0, 0, 0];
  const c = hueRgb(g[0]), l = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], k = (g[1] / 100) * 0.3;
  return [(c[0] - l) * k, (c[1] - l) * k, (c[2] - l) * k];
}

/** Calibration : on fait tourner (teinte) et on dose (saturation) les trois couleurs primaires. Le blanc reste blanc. */
export function calibMatrix(c?: Calib): Float32Array {
  const id = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  if (!c || !Object.values(c).some((v) => v)) return id;
  const g = 1 / 3, ax = 1 / Math.sqrt(3);
  const prim: [number, number, number][] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const hs = [c.rh ?? 0, c.gh ?? 0, c.bh ?? 0], ss = [c.rs ?? 0, c.gs ?? 0, c.bs ?? 0];
  const cols = prim.map((p, i) => {
    const v = [p[0] - g, p[1] - g, p[2] - g];
    const th = (hs[i] * 0.2 * Math.PI) / 180, co = Math.cos(th), si = Math.sin(th);
    const dot = (v[0] + v[1] + v[2]) * ax;
    const cr = [ax * (v[2] - v[1]), ax * (v[0] - v[2]), ax * (v[1] - v[0])];
    const rv = v.map((x, k) => x * co + cr[k] * si + ax * dot * (1 - co));
    const s = 1 + (ss[i] / 100) * 0.4;
    return [g + rv[0] * s, g + rv[1] * s, g + rv[2] * s];
  });
  // Normalisation : chaque ligne somme à 1 (le blanc et les gris ne changent pas)
  const M = [0, 1, 2].map((r) => [cols[0][r], cols[1][r], cols[2][r]]);
  M.forEach((row) => { const t = row[0] + row[1] + row[2]; row.forEach((_, k) => (row[k] /= t)); });
  return new Float32Array([M[0][0], M[1][0], M[2][0], M[0][1], M[1][1], M[2][1], M[0][2], M[1][2], M[2][2]]); // colonnes
}
