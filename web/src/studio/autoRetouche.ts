import type { Adjust } from "./PhotoEditor";

const clamp = (v: number, a: number, b: number) => Math.round(Math.min(b, Math.max(a, v)));

/** Retouche automatique (comme « Auto » sur iPhone) : analyse la photo et propose des réglages doux, à ajuster ensuite. */
export function autoLook(bmp: ImageBitmap): Partial<Adjust> {
  const k = Math.min(1, 240 / Math.max(bmp.width, bmp.height));
  const w = Math.max(1, Math.round(bmp.width * k)), h = Math.max(1, Math.round(bmp.height * k));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const lum: number[] = [];
  let r = 0, g = 0, b = 0, n = 0, clipped = 0;
  for (let i = 0; i < d.length; i += 4) {
    const R = d[i] / 255, G = d[i + 1] / 255, B = d[i + 2] / 255;
    const l = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    lum.push(l);
    if (l > 0.97) clipped++;
    // Balance des blancs : seulement sur les tons moyens (le ciel, les ombres profondes faussent tout)
    if (l > 0.15 && l < 0.85) { r += R; g += G; b += B; n++; }
  }
  lum.sort((x, y) => x - y);
  const pct = (p: number) => lum[Math.min(lum.length - 1, Math.floor(p * lum.length))];
  const p1 = pct(0.01), p25 = pct(0.25), p50 = pct(0.5), p99 = pct(0.99);
  const exposure = clamp(Math.log2(0.46 / Math.max(p50, 0.02)) * 100 * 0.6, -60, 60);
  const gain = Math.pow(2, exposure / 100);
  const hi = Math.min(1, p99 * gain), lo = p1 * gain;
  const out: Partial<Adjust> = {
    exposure,
    whites: clamp(((1 - hi) / 0.18) * 100 * 0.6, -30, 50),
    blacks: clamp((-lo / 0.12) * 100 * 0.6, -35, 10),
    shadows: clamp((0.22 - p25 * gain) * 160, 0, 45),
    highlights: clamp(-(clipped / lum.length) * 600, -45, 0),
    contrast: 8,
    vibrance: 18,
    brightness: 0, saturation: 0, sharpness: 15,
  };
  if (n) {
    r /= n; g /= n; b /= n;
    out.temperature = clamp(((b - r) / 0.16) * 100 * 0.5, -35, 35);
    out.tint = clamp(((g - (r + b) / 2) / 0.1) * 100 * 0.4, -25, 25);
  }
  return out;
}

/* ───── Presets Lightroom (.xmp, .dng de Lightroom mobile, .lrtemplate) ───── */

const NOT_SUPPORTED: Record<string, string> = {
  ToneCurvePV2012: "courbes", ParametricShadows: "courbes", HueAdjustmentRed: "TSL / mélangeur de couleurs",
  SaturationAdjustmentRed: "TSL / mélangeur de couleurs", LuminanceAdjustmentRed: "TSL / mélangeur de couleurs",
  ColorGradeMidtoneHue: "étalonnage des couleurs", SplitToningShadowHue: "virage partiel", GrainAmount: "grain",
  PostCropVignetteAmount: "vignettage", LensProfileEnable: "corrections d'objectif",
};

/** Lit un preset Lightroom et le traduit en réglages de l'appli (au plus proche). */
export function parseLightroom(text: string, fileName: string): { name: string; settings: Partial<Adjust>; ignored: string[] } | null {
  const v: Record<string, string> = {};
  for (const m of text.matchAll(/crs:(\w+)="([^"]*)"/g)) v[m[1]] = m[2];
  for (const m of text.matchAll(/<crs:(\w+)>([^<]+)<\/crs:\1>/g)) v[m[1]] = m[2];
  if (!Object.keys(v).length) for (const m of text.matchAll(/\b(\w+)\s*=\s*(-?[\d.]+),/g)) v[m[1]] = m[2]; // .lrtemplate
  const num = (k: string) => (v[k] !== undefined && !isNaN(parseFloat(v[k])) ? parseFloat(v[k]) : null);
  const has = ["Exposure2012", "Contrast2012", "Highlights2012", "Shadows2012", "Whites2012", "Blacks2012", "Vibrance", "Saturation", "Temperature", "IncrementalTemperature", "Clarity2012", "Dehaze", "Exposure", "Contrast"].some((k) => num(k) !== null);
  if (!has) return null;
  const nameMatch = text.match(/<crs:Name>\s*<rdf:Alt>\s*<rdf:li[^>]*>([^<]+)</) ?? text.match(/crs:Name="([^"]+)"/) ?? text.match(/title\s*=\s*"([^"]+)"/);
  const name = (nameMatch?.[1] ?? fileName.replace(/\.[^.]+$/, "")).trim();
  const g = (k: string, alt?: string) => num(k) ?? (alt ? num(alt) : null) ?? 0;
  const clarity = g("Clarity2012", "Clarity"), dehaze = g("Dehaze"), texture = g("Texture");
  let temperature = num("IncrementalTemperature") !== null ? g("IncrementalTemperature") * 0.5 : num("Temperature") !== null ? (g("Temperature") - 5500) / 35 : 0;
  temperature = clamp(temperature, -100, 100);
  const settings: Partial<Adjust> = {
    exposure: clamp(g("Exposure2012", "Exposure") * 100, -100, 100),
    contrast: clamp(g("Contrast2012", "Contrast") * 0.8 + clarity * 0.2 + dehaze * 0.3, -100, 100),
    highlights: clamp(g("Highlights2012", "HighlightRecovery") * 0.7, -100, 100),
    shadows: clamp(g("Shadows2012", "FillLight") * 0.7, -100, 100),
    whites: clamp(g("Whites2012") * 0.7, -100, 100),
    blacks: clamp(g("Blacks2012") * 0.7 - dehaze * 0.2, -100, 100),
    vibrance: clamp(g("Vibrance") * 0.8, -100, 100),
    saturation: clamp(g("Saturation") * 0.8, -100, 100),
    temperature,
    tint: clamp(g("IncrementalTint", "Tint") * 0.5, -100, 100),
    sharpness: clamp(Math.max(0, g("Sharpness") - 25) * 0.8 + Math.max(0, texture) * 0.3, 0, 100),
    brightness: 0,
  };
  const ignored = [...new Set(Object.keys(v).filter((k) => NOT_SUPPORTED[k] && Math.abs(num(k) ?? 0) > 0.01 || (k === "ToneCurvePV2012" && v[k])).map((k) => NOT_SUPPORTED[k]))];
  // Courbe en éléments (<crs:ToneCurvePV2012><rdf:Seq>…) : présente si plus de 2 points
  if (/<crs:ToneCurvePV2012>[\s\S]*?(<rdf:li>[^<]*<\/rdf:li>\s*){3,}/.test(text) && !ignored.includes("courbes")) ignored.push("courbes");
  return { name, settings, ignored };
}
