/*
 * Gomme : efface ce qu'on a peint et le remplace par ce qui l'entoure.
 * Tout se calcule sur l'appareil (aucun service extérieur). Méthode « tirer-pousser » : on remplit
 * d'abord une version très réduite de la photo, puis on remonte en affinant, ce qui donne un raccord doux.
 * Idéal pour un fil, une tache, un passant au loin ; moins net pour un gros objet au premier plan.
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

function fill(rgb: Float32Array, known: Uint8Array, w: number, h: number) {
  let missing = 0;
  for (let i = 0; i < w * h; i++) if (!known[i]) missing++;
  if (!missing) return;
  if (w <= 4 || h <= 4) {
    let s = [0, 0, 0], n = 0;
    for (let i = 0; i < w * h; i++) if (known[i]) { s[0] += rgb[i * 3]; s[1] += rgb[i * 3 + 1]; s[2] += rgb[i * 3 + 2]; n++; }
    if (n) s = s.map((v) => v / n);
    for (let i = 0; i < w * h; i++) if (!known[i]) { rgb[i * 3] = s[0]; rgb[i * 3 + 1] = s[1]; rgb[i * 3 + 2] = s[2]; }
    return;
  }
  // Niveau inférieur : moyenne des pixels connus
  const w2 = Math.ceil(w / 2), h2 = Math.ceil(h / 2);
  const r2 = new Float32Array(w2 * h2 * 3), k2 = new Uint8Array(w2 * h2);
  for (let y = 0; y < h2; y++) for (let x = 0; x < w2; x++) {
    let s0 = 0, s1 = 0, s2 = 0, n = 0;
    for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
      const X = x * 2 + dx, Y = y * 2 + dy; if (X >= w || Y >= h) continue;
      const i = Y * w + X; if (!known[i]) continue;
      s0 += rgb[i * 3]; s1 += rgb[i * 3 + 1]; s2 += rgb[i * 3 + 2]; n++;
    }
    const j = y * w2 + x;
    if (n) { r2[j * 3] = s0 / n; r2[j * 3 + 1] = s1 / n; r2[j * 3 + 2] = s2 / n; k2[j] = 1; }
  }
  fill(r2, k2, w2, h2);
  // Remontée : les pixels effacés prennent la valeur interpolée du niveau inférieur
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x; if (known[i]) continue;
    const fx = Math.min(w2 - 1, Math.max(0, (x - 0.5) / 2)), fy = Math.min(h2 - 1, Math.max(0, (y - 0.5) / 2));
    const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(w2 - 1, x0 + 1), y1 = Math.min(h2 - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
    for (let c = 0; c < 3; c++) {
      const a = r2[(y0 * w2 + x0) * 3 + c] * (1 - tx) + r2[(y0 * w2 + x1) * 3 + c] * tx;
      const b = r2[(y1 * w2 + x0) * 3 + c] * (1 - tx) + r2[(y1 * w2 + x1) * 3 + c] * tx;
      rgb[i * 3 + c] = a * (1 - ty) + b * ty;
    }
  }
  // Lissage du raccord avec les pixels voisins
  for (let it = 0; it < 6; it++) for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x; if (known[i]) continue;
    for (let c = 0; c < 3; c++) rgb[i * 3 + c] = (rgb[(i - 1) * 3 + c] + rgb[(i + 1) * 3 + c] + rgb[(i - w) * 3 + c] + rgb[(i + w) * 3 + c]) / 4;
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
  const pad = Math.round(Math.max(x1 - x0, y1 - y0) * 0.6) + 8;
  x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const rgb = new Float32Array(bw * bh * 3), known = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const s = ((y + y0) * w + x + x0) * 4, j = y * bw + x;
    rgb[j * 3] = img.data[s]; rgb[j * 3 + 1] = img.data[s + 1]; rgb[j * 3 + 2] = img.data[s + 2];
    known[j] = md[s + 3] > 20 ? 0 : 1;
  }
  fill(rgb, known, bw, bh);
  // Léger grain pour que la zone ne paraisse pas trop lisse
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    const j = y * bw + x; if (known[j]) continue;
    const s = ((y + y0) * w + x + x0) * 4, n = (Math.random() - 0.5) * 6;
    for (let k = 0; k < 3; k++) img.data[s + k] = Math.max(0, Math.min(255, rgb[j * 3 + k] + n));
  }
  ctx.putImageData(img, 0, 0);
  return await createImageBitmap(c);
}
