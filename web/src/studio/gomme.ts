/*
 * Gomme : efface ce qu'on a peint et reconstruit la zone avec la photo elle-même.
 * Tout se calcule sur l'appareil (aucun service extérieur). Méthode « par morceaux » (exemplar) : la zone effacée
 * est comblée petit morceau par petit morceau, en copiant le morceau voisin le plus ressemblant de la photo (texture,
 * contours, couleurs). Un reste isolé est lissé par la méthode Telea.
 */
export type Stroke = { x: number; y: number }[]; // coordonnées 0–1 dans la photo d'origine
export type Erase = { s: Stroke; r: number }[]; // r : rayon du pinceau, en fraction de la largeur

export function paintMask(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, e: Erase, w: number, h: number, color = "#fff") {
  ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineCap = "round"; ctx.lineJoin = "round";
  for (const { s, r } of e) {
    if (!s.length) continue;
    ctx.lineWidth = r * 2 * w;
    ctx.beginPath(); ctx.moveTo(s[0].x * w, s[0].y * h);
    for (const p of s.slice(1)) ctx.lineTo(p.x * w, p.y * h);
    if (s.length === 1) { ctx.arc(s[0].x * w, s[0].y * h, r * w, 0, Math.PI * 2); ctx.fill(); } else ctx.stroke();
  }
}

/** File de priorité (plus petite distance d'abord) pour la marche rapide */
class Queue {
  idx: number[] = []; key: number[] = [];
  get size() { return this.idx.length; }
  push(i: number, k: number) {
    const I = this.idx, K = this.key; I.push(i); K.push(k);
    let c = I.length - 1;
    while (c > 0) { const p = (c - 1) >> 1; if (K[p] <= K[c]) break; [I[p], I[c]] = [I[c], I[p]]; [K[p], K[c]] = [K[c], K[p]]; c = p; }
  }
  pop(): { i: number; k: number } {
    const I = this.idx, K = this.key;
    const top = { i: I[0], k: K[0] };
    const li = I.pop()!, lk = K.pop()!;
    if (I.length) {
      I[0] = li; K[0] = lk;
      let p = 0;
      for (;;) {
        const l = 2 * p + 1, r = l + 1; let m = p;
        if (l < I.length && K[l] < K[m]) m = l;
        if (r < I.length && K[r] < K[m]) m = r;
        if (m === p) break;
        [I[m], I[p]] = [I[p], I[m]]; [K[m], K[p]] = [K[p], K[m]]; p = m;
      }
    }
    return top;
  }
}

/** Telea : remplit les pixels inconnus (known = 0) depuis leur bord vers l'intérieur. rgb est modifié sur place. */
function telea(rgb: Float32Array, known: Uint8Array, w: number, h: number) {
  const N = w * h, INF = 1e9, R = 5;
  const T = new Float32Array(N);
  const st = new Uint8Array(N); // 0 = connu, 1 = front, 2 = à remplir
  for (let i = 0; i < N; i++) { st[i] = known[i] ? 0 : 2; T[i] = known[i] ? 0 : INF; }
  const q = new Queue();
  const nb = (i: number, f: (j: number) => void) => {
    const x = i % w, y = (i - x) / w;
    if (x > 0) f(i - 1); if (x < w - 1) f(i + 1); if (y > 0) f(i - w); if (y < h - 1) f(i + w);
  };
  // Front initial : les pixels à remplir qui touchent une zone connue
  for (let i = 0; i < N; i++) {
    if (st[i] !== 2) continue;
    let touch = false; nb(i, (j) => { if (st[j] === 0) touch = true; });
    if (touch) { st[i] = 1; T[i] = 0; q.push(i, 0); }
  }
  // Distance estimée (équation eikonale 2D) d'un pixel à remplir, d'après ses voisins déjà calculés
  const solve = (i: number): number => {
    const x = i % w, y = (i - x) / w;
    const tl = x > 0 && st[i - 1] !== 2 ? T[i - 1] : INF, tr = x < w - 1 && st[i + 1] !== 2 ? T[i + 1] : INF;
    const tu = y > 0 && st[i - w] !== 2 ? T[i - w] : INF, td = y < h - 1 && st[i + w] !== 2 ? T[i + w] : INF;
    const a = Math.min(tl, tr), b = Math.min(tu, td);
    if (a >= INF && b >= INF) return INF;
    if (a >= INF) return b + 1;
    if (b >= INF) return a + 1;
    const d = a - b;
    if (Math.abs(d) >= 1) return Math.min(a, b) + 1;
    return (a + b + Math.sqrt(2 - d * d)) / 2;
  };
  // Couleur d'un pixel du front : moyenne pondérée des voisins connus, en privilégiant ceux dans la direction des contours
  const inpaint = (i: number) => {
    const x = i % w, y = (i - x) / w;
    let sr = 0, sg = 0, sb = 0, sw = 0;
    for (let dy = -R; dy <= R; dy++) {
      const yy = y + dy; if (yy < 0 || yy >= h) continue;
      for (let dx = -R; dx <= R; dx++) {
        const xx = x + dx; if (xx < 0 || xx >= w) continue;
        const j = yy * w + xx;
        if (st[j] !== 0 || j === i) continue;
        const d2 = dx * dx + dy * dy; if (d2 > R * R) continue;
        const dist = Math.sqrt(d2);
        // gradient de la distance au voisin : les contours qui arrivent sur le pixel comptent davantage
        const gx = (xx + 1 < w ? T[j + 1] : T[j]) - (xx > 0 ? T[j - 1] : T[j]);
        const gy = (yy + 1 < h ? T[j + w] : T[j]) - (yy > 0 ? T[j - w] : T[j]);
        const dir = Math.abs((-dx * gx - dy * gy) / (2 * dist + 1e-9)) + 0.01;
        const lev = 1 / (1 + Math.abs(T[j] - T[i]));
        const wt = (1 / (d2 + 1e-9)) * lev * dir;
        sr += rgb[j * 3] * wt; sg += rgb[j * 3 + 1] * wt; sb += rgb[j * 3 + 2] * wt; sw += wt;
      }
    }
    if (sw > 0) { rgb[i * 3] = sr / sw; rgb[i * 3 + 1] = sg / sw; rgb[i * 3 + 2] = sb / sw; }
  };
  while (q.size) {
    const { i, k } = q.pop();
    if (st[i] === 0 || k > T[i] + 1e-6) continue; // entrée périmée
    inpaint(i);
    st[i] = 0;
    nb(i, (j) => {
      if (st[j] === 2) { st[j] = 1; T[j] = solve(j); q.push(j, T[j]); }
      else if (st[j] === 1) { const t = solve(j); if (t < T[j]) { T[j] = t; q.push(j, t); } }
    });
  }
}

/** Reconstruction par morceaux : comble les pixels à remplir (known = 0) en copiant le morceau le plus proche de la photo. */
function exemplar(rgb: Float32Array, known: Uint8Array, w: number, h: number) {
  const R = 4, S = 70, STEP = 2; // morceau de 9 × 9 px, recherche dans un rayon de 70 px
  let hole: number[] = [];
  for (let i = 0; i < w * h; i++) if (!known[i]) hole.push(i);
  const knownNb = (i: number) => {
    const x = i % w, y = (i - x) / w; let c = 0;
    if (x > 0 && known[i - 1]) c++; if (x < w - 1 && known[i + 1]) c++;
    if (y > 0 && known[i - w]) c++; if (y < h - 1 && known[i + w]) c++;
    return c;
  };
  while (hole.length) {
    hole = hole.filter((i) => !known[i]);
    // Front : le pixel à remplir qui touche le plus de pixels connus
    let best = -1, bc = 0;
    for (const i of hole) { const c = knownNb(i); if (c > bc) { bc = c; best = i; if (c === 4) break; } }
    if (best < 0) break;
    const px = best % w, py = (best - px) / w;
    // Meilleur morceau source (seuls les pixels déjà connus du morceau cible comptent)
    let bsx = -1, bsy = -1, bd = Infinity;
    for (let sy = Math.max(R, py - S); sy <= Math.min(h - 1 - R, py + S); sy += STEP) {
      for (let sx = Math.max(R, px - S); sx <= Math.min(w - 1 - R, px + S); sx += STEP) {
        let d = 0, n = 0, ok = true;
        for (let dy = -R; dy <= R && ok; dy++) {
          const ty = py + dy; if (ty < 0 || ty >= h) continue;
          for (let dx = -R; dx <= R; dx++) {
            const tx = px + dx; if (tx < 0 || tx >= w) continue;
            const si = (sy + dy) * w + sx + dx;
            if (!known[si]) { ok = false; break; }
            const ti = ty * w + tx;
            if (!known[ti]) continue;
            const a = ti * 3, b = si * 3;
            const dr = rgb[a] - rgb[b], dg = rgb[a + 1] - rgb[b + 1], db = rgb[a + 2] - rgb[b + 2];
            d += dr * dr + dg * dg + db * db; n++;
          }
        }
        if (ok && n > 0 && d / n < bd) { bd = d / n; bsx = sx; bsy = sy; }
      }
    }
    if (bsx < 0) break; // rien de ressemblant : le reste sera lissé par Telea
    // Copie du morceau source dans les pixels à remplir du morceau cible
    for (let dy = -R; dy <= R; dy++) {
      const ty = py + dy; if (ty < 0 || ty >= h) continue;
      for (let dx = -R; dx <= R; dx++) {
        const tx = px + dx; if (tx < 0 || tx >= w) continue;
        const ti = ty * w + tx;
        if (known[ti]) continue;
        const si = (bsy + dy) * w + bsx + dx;
        rgb[ti * 3] = rgb[si * 3]; rgb[ti * 3 + 1] = rgb[si * 3 + 1]; rgb[ti * 3 + 2] = rgb[si * 3 + 2];
        known[ti] = 1;
      }
    }
  }
}

/** Photo avec les zones peintes effacées (même taille que `bmp`). */
export async function applyErase(bmp: ImageBitmap, e: Erase | undefined): Promise<ImageBitmap> {
  if (!e?.length) return bmp;
  const w = bmp.width, h = bmp.height;
  const c = new OffscreenCanvas(w, h), ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  const img = ctx.getImageData(0, 0, w, h);
  const m = new OffscreenCanvas(w, h), mctx = m.getContext("2d", { willReadFrequently: true })!;
  paintMask(mctx, e, w, h);
  const md = mctx.getImageData(0, 0, w, h).data;
  // On ne traite que le rectangle autour des zones effacées (rapide même en haute définition)
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (md[(y * w + x) * 4 + 3] > 20) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 < 0) return bmp;
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.3) + 12;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const rgb = new Float32Array(bw * bh * 3), known = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const s = ((y + y0) * w + x + x0) * 4, j = y * bw + x;
    rgb[j * 3] = img.data[s]; rgb[j * 3 + 1] = img.data[s + 1]; rgb[j * 3 + 2] = img.data[s + 2];
    known[j] = md[s + 3] > 20 ? 0 : 1;
  }
  // Reconstruction par morceaux, puis Telea pour les restes isolés (known garde le masque d'origine)
  const kn = known.slice();
  exemplar(rgb, kn, bw, bh);
  telea(rgb, kn, bw, bh);
  // Grain très léger pour que la zone ne paraisse pas lisse
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const j = y * bw + x; if (known[j]) continue;
    const s = ((y + y0) * w + x + x0) * 4, n = (Math.random() - 0.5) * 3;
    for (let k = 0; k < 3; k++) img.data[s + k] = Math.max(0, Math.min(255, rgb[j * 3 + k] + n));
  }
  ctx.putImageData(img, 0, 0);
  return await createImageBitmap(c);
}
