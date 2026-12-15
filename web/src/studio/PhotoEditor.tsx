import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { supabase } from "../supabase";
import { deletePhoto, photoFile, savePhoto } from "./localPhotos";
import { editOf, replaceRefEverywhere, type EditRow } from "./photoRefs";
import { autoLook, parseLightroom } from "./autoRetouche";
import { applyErase, paintMask, type Erase } from "./gomme";
import { calibMatrix, curveLut, emptyHsl, gradeVec, hasCurves, HSL_CENTERS, HSL_COLORS, type Calib, type Curves, type Grade, type Hsl } from "./colorTools";

/*
 * Atelier de retouche intégré, NON DESTRUCTIF.
 * - L'original n'est jamais effacé : la retouche est toujours recalculée à partir de lui.
 * - Les réglages sont mémorisés (table photo_edits) : on peut rouvrir, ajuster, ou restaurer l'original.
 * - La photo retouchée remplace l'ancienne partout où elle sert (À trier, posts, carrousels…), sans doublon.
 * Rendu par la carte graphique (WebGL) : aperçu instantané, export en haute définition.
 */

export type Crop = { x: number; y: number; w: number; h: number };
export type Adjust = {
  exposure: number; brightness: number; contrast: number; highlights: number; shadows: number; whites: number; blacks: number;
  saturation: number; vibrance: number; temperature: number; tint: number; sharpness: number;
  vertical: number; horizontal: number; rotate: number; rot90: number; ratio: "free" | "orig" | "4:5" | "3:4" | "1:1" | "16:9" | "9:16"; orient?: "portrait" | "paysage"; flip?: boolean; crop: Crop;
  curve?: Curves; hsl?: Hsl; grade?: Grade; calib?: Calib;
  erase?: Erase; // gomme : propre à chaque photo, jamais copiée par un preset
};
export const ZERO: Adjust = {
  exposure: 0, brightness: 0, contrast: 0, highlights: 0, shadows: 0, whites: 0, blacks: 0, saturation: 0, vibrance: 0, temperature: 0, tint: 0, sharpness: 0,
  vertical: 0, horizontal: 0, rotate: 0, rot90: 0, flip: false, ratio: "orig", crop: { x: 0, y: 0, w: 1, h: 1 },
};
const LOOK_KEYS = ["exposure", "brightness", "contrast", "highlights", "shadows", "whites", "blacks", "saturation", "vibrance", "temperature", "tint", "sharpness"] as const;
const ADV_KEYS = ["curve", "hsl", "grade", "calib"] as const;
/** Le « rendu » d'une photo (lumière, couleur, courbes, TSL…), sans le cadrage : ce que copient les presets. */
export const lookOf = (a: Partial<Adjust>) => ({
  ...Object.fromEntries(LOOK_KEYS.map((k) => [k, Number(a[k] ?? 0)])),
  ...Object.fromEntries(ADV_KEYS.map((k) => [k, a[k] ?? undefined])),
}) as Partial<Adjust>;
export const withDefaults = (a: Partial<Adjust> | null | undefined): Adjust => ({ ...ZERO, ...(a ?? {}), crop: { ...ZERO.crop, ...((a?.crop as Crop) ?? {}) } });

type S = { k: keyof Adjust; label: string; min?: number; max?: number };
const GROUPS: { id: string; label: string; items: S[] }[] = [
  { id: "light", label: "Lumière", items: [
    { k: "exposure", label: "Exposition" }, { k: "brightness", label: "Luminosité" }, { k: "contrast", label: "Contraste" },
    { k: "highlights", label: "Hautes lumières" }, { k: "shadows", label: "Ombres" }, { k: "whites", label: "Blancs" }, { k: "blacks", label: "Noirs" },
  ] },
  { id: "color", label: "Couleur", items: [
    { k: "temperature", label: "Température" }, { k: "tint", label: "Teinte" }, { k: "vibrance", label: "Vibrance" }, { k: "saturation", label: "Saturation" },
  ] },
  { id: "detail", label: "Détails", items: [{ k: "sharpness", label: "Netteté", min: 0, max: 100 }] },
  { id: "geo", label: "Perspective", items: [
    { k: "vertical", label: "Perspective verticale" }, { k: "horizontal", label: "Perspective horizontale" }, { k: "rotate", label: "Redresser l'horizon" },
  ] },
];

const VS = `attribute vec2 p; varying vec2 v; void main(){ v = p; gl_Position = vec4(p, 0.0, 1.0); }`;
const FS = `precision highp float;
varying vec2 v; uniform sampler2D img; uniform vec2 texel;
uniform float va, kx, ky, rot, zoom, rot90, flip; uniform vec4 crop;
uniform float exposure, brightness, contrast, highlights, shadows, whites, blacks, saturation, vibrance, temperature, tint, sharp;
uniform sampler2D curve; uniform float useCurve, useHsl, useGrade;
uniform mat3 calib; uniform float hc[9]; uniform float hH[9]; uniform float hS[9]; uniform float hL[9];
uniform vec3 gSh, gMid, gHi;
vec3 tap(vec2 u){ return texture2D(img, u).rgb; }
vec3 rgb2hsv(vec3 c){ vec4 K = vec4(0.0, -1.0/3.0, 2.0/3.0, -1.0); vec4 p = mix(vec4(c.bg, K.wz), vec4(c.gb, K.xy), step(c.b, c.g));
  vec4 q = mix(vec4(p.xyw, c.r), vec4(c.r, p.yzx), step(p.x, c.r)); float d = q.x - min(q.w, q.y); float e = 1.0e-10;
  return vec3(abs(q.z + (q.w - q.y) / (6.0 * d + e)), d / (q.x + e), q.x); }
vec3 hsv2rgb(vec3 c){ vec3 p = abs(fract(c.xxx + vec3(1.0, 2.0/3.0, 1.0/3.0)) * 6.0 - 3.0); return c.z * mix(vec3(1.0), clamp(p - 1.0, 0.0, 1.0), c.y); }
void main(){
  // Case de sortie → position dans le cadre complet (avant recadrage), y vers le bas
  vec2 f = vec2(crop.x + (v.x * 0.5 + 0.5) * crop.z, crop.y + (0.5 - v.y * 0.5) * crop.w);
  vec2 o = vec2((f.x * 2.0 - 1.0) * va, 1.0 - f.y * 2.0) / zoom;
  float c = cos(rot), s = sin(rot);
  o = vec2(c * o.x - s * o.y, s * o.x + c * o.y);
  float z = 1.0 + ky * o.y + kx * o.x;
  vec2 q = o / z;
  vec2 u = vec2(q.x / va * 0.5 + 0.5, 0.5 - q.y * 0.5);
  if (u.x < 0.0 || u.x > 1.0 || u.y < 0.0 || u.y > 1.0) { gl_FragColor = vec4(0.97, 0.94, 0.92, 1.0); return; }
  // Rotation par quart de tour
  vec2 r = u;
  if (rot90 > 0.5 && rot90 < 1.5) r = vec2(u.y, 1.0 - u.x);
  else if (rot90 > 1.5 && rot90 < 2.5) r = vec2(1.0 - u.x, 1.0 - u.y);
  else if (rot90 > 2.5) r = vec2(1.0 - u.y, u.x);
  // Retournement horizontal (effet miroir)
  if (flip > 0.5) r.x = 1.0 - r.x;
  vec3 col = tap(r);
  if (sharp > 0.0) {
    vec3 blur = (tap(r + vec2(texel.x, 0.0)) + tap(r - vec2(texel.x, 0.0)) + tap(r + vec2(0.0, texel.y)) + tap(r - vec2(0.0, texel.y))) * 0.25;
    col += (col - blur) * sharp * 2.0;
  }
  col = max(calib * col, 0.0);
  // Exposition en lumière linéaire, comme Lightroom (et non sur l'image encodée)
  col = pow(col, vec3(2.2)) * pow(2.0, exposure);
  col = pow(col, vec3(1.0 / 2.2));
  col = pow(max(col, 0.0), vec3(1.0 / (1.0 + brightness * 0.6)));
  float lo = -blacks * 0.12, hi = 1.0 - whites * 0.18;
  col = (col - lo) / max(hi - lo, 0.05);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  // Ombres et hautes lumières : zones larges et progressives, comme Lightroom
  float mS = 1.0 - smoothstep(0.05, 0.7, l), mH = smoothstep(0.3, 0.95, l);
  col += shadows * 0.32 * mS * (shadows > 0.0 ? (1.0 - l) : l);
  col += highlights * 0.32 * mH * (highlights < 0.0 ? l : (1.0 - l));
  col = (col - 0.5) * (1.0 + contrast) + 0.5;
  col += vec3(temperature * 0.08, temperature * 0.01, -temperature * 0.08);
  col += vec3(tint * 0.04, -tint * 0.06, tint * 0.04);
  col = clamp(col, 0.0, 1.0);
  // Courbes de tonalité (générale puis rouge / vert / bleu)
  if (useCurve > 0.5) col = vec3(texture2D(curve, vec2(col.r * 0.99609 + 0.00195, 0.5)).r, texture2D(curve, vec2(col.g * 0.99609 + 0.00195, 0.5)).g, texture2D(curve, vec2(col.b * 0.99609 + 0.00195, 0.5)).b);
  // TSL : teinte, saturation et luminance de chaque couleur
  if (useHsl > 0.5) {
    vec3 hv = rgb2hsv(col); float hd = hv.x * 360.0; float dh = 0.0, ds = 0.0, dl = 0.0;
    for (int i = 0; i < 8; i++) {
      if (hd >= hc[i] && hd < hc[i + 1]) { float t = (hd - hc[i]) / (hc[i + 1] - hc[i]); dh = mix(hH[i], hH[i + 1], t); ds = mix(hS[i], hS[i + 1], t); dl = mix(hL[i], hL[i + 1], t); }
    }
    hv.x = fract(hv.x + dh * 30.0 / 36000.0);
    float w = smoothstep(0.0, 0.25, hv.y);
    hv.z *= 1.0 + dl * 0.006 * w;
    hv.y = clamp(hv.y * (1.0 + ds * 0.01), 0.0, 1.0);
    col = hsv2rgb(hv);
  }
  // Étalonnage : une couleur dans les ombres, les tons moyens, les hautes lumières
  if (useGrade > 0.5) {
    float lg = clamp(dot(col, vec3(0.2126, 0.7152, 0.0722)), 0.0, 1.0);
    col += gSh * (1.0 - lg) * (1.0 - lg) + gMid * 4.0 * lg * (1.0 - lg) + gHi * lg * lg;
  }
  l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float mx = max(col.r, max(col.g, col.b)), mn = min(col.r, min(col.g, col.b));
  float sat = mx - mn;
  col = mix(vec3(l), col, 1.0 + saturation + vibrance * (1.0 - clamp(sat * 1.5, 0.0, 1.0)));
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

const RATIOS: Record<Exclude<Adjust["ratio"], "free" | "orig">, number> = { "4:5": 0.8, "3:4": 3 / 4, "1:1": 1, "16:9": 16 / 9, "9:16": 9 / 16 };
/** Format choisi (largeur / hauteur), orienté en paysage ou en portrait si le réglage est fait ; null = libre ou original */
const ratioOf = (a: Adjust): number | null => {
  if (a.ratio === "free" || a.ratio === "orig") return null;
  const r = RATIOS[a.ratio];
  if (a.orient === "paysage" && r < 1) return 1 / r;
  if (a.orient === "portrait" && r > 1) return 1 / r;
  return r;
};
const srcAspectOf = (bmp: { width: number; height: number }, a: Adjust) => { const sa = bmp.width / bmp.height; return a.rot90 % 2 ? 1 / sa : sa; };
export function outAspect(bmp: { width: number; height: number }, a: Adjust) { return srcAspectOf(bmp, a) * a.crop.w / a.crop.h; }

type GlState = { prog: WebGLProgram; tex: WebGLTexture; src: unknown; lut: WebGLTexture; lutKey: string };
/** Dessine l'image retouchée dans `canvas` (taille déjà fixée). `full` : ignore le recadrage (mode recadrage). */
export function render(canvas: HTMLCanvasElement, bmp: ImageBitmap, a: Adjust, full = false) {
  const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true, premultipliedAlpha: false }) as (WebGLRenderingContext & { _s?: GlState }) | null;
  if (!gl) throw new Error("WebGL indisponible");
  if (!gl._s) {
    const sh = (t: number, src: string) => { const s = gl.createShader(t)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl._s = { prog, tex: gl.createTexture()!, src: null, lut: gl.createTexture()!, lutKey: "" };
  }
  const st = gl._s;
  gl.useProgram(st.prog);
  const loc = gl.getAttribLocation(st.prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  // Courbes : table de correspondance sur la 2e unité de texture
  const useCurve = hasCurves(a.curve);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, st.lut);
  const key = useCurve ? JSON.stringify(a.curve) : "none";
  if (st.lutKey !== key) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, curveLut(useCurve ? a.curve : undefined));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    st.lutKey = key;
  }
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, st.tex);
  if (st.src !== bmp) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, bmp);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    st.src = bmp;
  }
  const va = srcAspectOf(bmp, a);
  const ky = -a.vertical / 100 * 0.45, kx = a.horizontal / 100 * 0.45, rot = a.rotate / 100 * 0.2618; // ±15°
  // Zoom automatique : jamais de bords vides
  const zoom = (1 + Math.abs(ky) * 1.1 + Math.abs(kx) * 1.1) * (Math.abs(Math.cos(rot)) + Math.abs(Math.sin(rot)) * Math.max(va, 1 / va));
  const crop = full ? ZERO.crop : a.crop;
  const u = (n: string) => gl.getUniformLocation(st.prog, n);
  gl.uniform1f(u("va"), va); gl.uniform1f(u("kx"), kx); gl.uniform1f(u("ky"), ky); gl.uniform1f(u("rot"), rot); gl.uniform1f(u("zoom"), zoom);
  gl.uniform1f(u("rot90"), ((a.rot90 % 4) + 4) % 4);
  gl.uniform1f(u("flip"), a.flip ? 1 : 0);
  gl.uniform4f(u("crop"), crop.x, crop.y, crop.w, crop.h);
  gl.uniform2f(u("texel"), 1 / bmp.width, 1 / bmp.height);
  const n = (k: keyof Adjust, f = 1) => gl.uniform1f(u(k === "sharpness" ? "sharp" : k), (Number(a[k]) / 100) * f);
  n("exposure"); n("brightness"); n("contrast", 0.6); n("highlights"); n("shadows"); n("whites"); n("blacks");
  n("saturation"); n("vibrance"); n("temperature"); n("tint"); n("sharpness");
  // Dosages calés sur les rendus de Lightroom (presets de Maëlig) : TSL, calibration et étalonnage gardent les valeurs Lightroom
  const K = { hh: 0.9, hs: 0.5, hl: 0.1, ch: 1.1, cs: 0.8, g: 0.5 };
  gl.uniform1i(u("img"), 0); gl.uniform1i(u("curve"), 1);
  gl.uniform1f(u("useCurve"), useCurve ? 1 : 0);
  gl.uniformMatrix3fv(u("calib"), false, calibMatrix(a.calib && Object.fromEntries(Object.entries(a.calib).map(([k, v]) => [k, (v ?? 0) * (k.endsWith("h") ? K.ch ?? 1 : K.cs ?? 1)]))));
  const h = a.hsl, useHsl = !!h && [...h.h, ...h.s, ...h.l].some((x) => x);
  gl.uniform1f(u("useHsl"), useHsl ? 1 : 0);
  const wrap = (arr?: number[], f = 1) => { const x = (arr ?? Array(8).fill(0)).slice(0, 8).map((v) => v * f); return new Float32Array([...x, x[0]]); };
  gl.uniform1fv(u("hc"), new Float32Array(HSL_CENTERS));
  gl.uniform1fv(u("hH"), wrap(h?.h, K.hh ?? 1)); gl.uniform1fv(u("hS"), wrap(h?.s, K.hs ?? 1)); gl.uniform1fv(u("hL"), wrap(h?.l, K.hl ?? 1));
  const g = a.grade, useGrade = !!g && [g.sh, g.mid, g.hi].some((x) => x && x[1]);
  gl.uniform1f(u("useGrade"), useGrade ? 1 : 0);
  const gk = (v: [number, number, number]) => v.map((x) => x * (K.g ?? 1)) as [number, number, number];
  gl.uniform3fv(u("gSh"), gk(gradeVec(g?.sh))); gl.uniform3fv(u("gMid"), gk(gradeVec(g?.mid))); gl.uniform3fv(u("gHi"), gk(gradeVec(g?.hi)));
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

export async function loadBitmap(blob: Blob, max: number): Promise<ImageBitmap> {
  const full = await createImageBitmap(blob, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const k = Math.min(1, max / Math.max(full.width, full.height));
  if (k === 1) return full;
  return await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: "high" });
}

/** Calcule la photo retouchée en haute définition (3000 px max, qualité Instagram) à partir de l'original. */
export async function renderFile(original: Blob, a: Adjust): Promise<File> {
  const big = await applyErase(await loadBitmap(original, 3000), a.erase);
  const c = document.createElement("canvas");
  const oa = outAspect(big, a);
  const longSide = Math.max(big.width, big.height) * Math.max(a.crop.w, a.crop.h);
  if (oa >= 1) { c.width = Math.round(longSide); c.height = Math.round(longSide / oa); } else { c.height = Math.round(longSide); c.width = Math.round(longSide * oa); }
  render(c, big, a);
  const out = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.93));
  if (!out) throw new Error("export");
  return new File([out], "retouche.jpg", { type: "image/jpeg" });
}

/** Enregistre une retouche : nouvelle version partout, original conservé, réglages mémorisés. Renvoie la nouvelle référence. */
export async function commitEdit(currentRef: string, original: Blob, edit: EditRow | null, a: Adjust): Promise<string> {
  const file = await renderFile(original, a);
  const ref = await savePhoto(file);
  const originalRef = edit?.original_ref ?? currentRef;
  if (edit) await supabase.from("photo_edits").update({ current_ref: ref, settings: a, updated_at: new Date().toISOString() }).eq("id", edit.id);
  else await supabase.from("photo_edits").insert({ original_ref: originalRef, current_ref: ref, settings: a });
  await replaceRefEverywhere(currentRef, ref);
  if (currentRef !== originalRef) await deletePhoto(currentRef); // ancienne version retouchée, jamais l'original
  return ref;
}

/** Restaure l'original partout et oublie la retouche. */
export async function restoreOriginal(edit: EditRow): Promise<string> {
  await replaceRefEverywhere(edit.current_ref, edit.original_ref);
  if (edit.current_ref !== edit.original_ref) await deletePhoto(edit.current_ref);
  await supabase.from("photo_edits").delete().eq("id", edit.id);
  return edit.original_ref;
}

/** Charge l'original d'une photo (même si elle a déjà été retouchée) et ses réglages. */
export async function loadSource(ref: string): Promise<{ blob: Blob; edit: EditRow | null; settings: Adjust } | null> {
  const edit = await editOf(ref);
  const blob = await photoFile(edit?.original_ref ?? ref, "original");
  if (!blob) return null;
  return { blob, edit, settings: withDefaults(edit?.settings as Partial<Adjust>) };
}

// Presse-papiers des réglages (copier / coller), gardé le temps de la session
let clipboard: Partial<Adjust> | null = null;
try { clipboard = JSON.parse(sessionStorage.getItem("retouche-copie") ?? "null"); } catch { /* rien */ }
export const getClipboard = () => clipboard;
const setClipboard = (a: Partial<Adjust>) => { clipboard = a; try { sessionStorage.setItem("retouche-copie", JSON.stringify(a)); } catch { /* rien */ } };

type Preset = { id: string; name: string; settings: Partial<Adjust> };
export async function listPresets(): Promise<Preset[]> {
  const { data } = await supabase.from("photo_presets").select("id,name,settings").order("position").order("created_at");
  return (data as Preset[]) ?? [];
}

/** Fenêtre de retouche. `onDone` reçoit la nouvelle référence de la photo (ou l'original restauré). */
export function PhotoEditor({ src, onDone, onClose }: { src: string; onDone?: (ref: string) => void; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ w: number; h: number } | null>(null);
  const [a, setA0] = useState<Adjust>(ZERO);
  const [history, setHistory] = useState<Adjust[]>([]);
  const [initial, setInitial] = useState<Adjust>(ZERO);
  const [bmp, setBmp] = useState<ImageBitmap | null>(null);
  const [source, setSource] = useState<{ blob: Blob; edit: EditRow | null } | null>(null);
  const [tab, setTab] = useState("light");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [autoBefore, setAutoBefore] = useState<Adjust | null>(null);
  const [sel, setSel] = useState<keyof Adjust>("exposure");
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [activePreset, setActivePreset] = useState<string | null>(null);
  // Appui long sur une vignette : ouvre Renommer / Supprimer
  const [presetMenu, setPresetMenu] = useState<Preset | null>(null);
  const pressT = useRef<number | null>(null);
  const longPress = useRef(false);
  function applyPreset(p: Preset) { setA({ ...a, ...LOOK_ZERO, ...lookOf(p.settings) }); setActivePreset(p.id); }
  const [geoSel, setGeoSel] = useState<keyof Adjust>("rotate");
  const [fmtOpen, setFmtOpen] = useState(false);
  // À l'ouverture, Auto est au centre ; toucher un réglage quitte Auto
  const [autoFocus, setAutoFocus] = useState(true);
  // Intensité de la retouche automatique (curseur 0 à 100 %) et résultat calculé une seule fois
  const [autoAmt, setAutoAmt] = useState(100);
  const [autoVals, setAutoVals] = useState<Partial<Adjust> | null>(null);
  const [view, setView] = useState<CropView | null>(null);
  const emitted = useRef<Crop | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [hslSel, setHslSel] = useState(0);
  const [brush, setBrush] = useState(0.025);

  const setA = (n: Adjust) => { setHistory((h) => [...h.slice(-40), a]); setA0(n); };
  const undo = () => { const p = history.at(-1); if (p) { setA0(p); setHistory((h) => h.slice(0, -1)); } };

  useEffect(() => {
    (async () => {
      const s = await loadSource(src);
      if (!s) { setErr("Photo indisponible pour le moment (pas de connexion ?)."); return; }
      setSource({ blob: s.blob, edit: s.edit }); setA0(s.settings); setInitial(s.settings);
      try { setBmp(await loadBitmap(s.blob, 1400)); } catch { setErr("Cette photo ne peut pas être ouverte ici."); }
    })();
    listPresets().then(setPresets);
  }, [src]);

  const cropping = tab === "crop", erasing = tab === "gomme";
  // Gomme : la photo d'origine avec les zones effacées, recalculée après chaque trait
  const [erased, setErased] = useState<ImageBitmap | null>(null);
  const eraseKey = JSON.stringify(a.erase ?? []);
  useEffect(() => {
    if (!bmp) return;
    let alive = true;
    applyErase(bmp, a.erase).then((b) => { if (alive) setErased(b); }).catch(() => undefined);
    return () => { alive = false; };
  }, [bmp, eraseKey]);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !bmp) return;
    const base = compare ? bmp : erased ?? bmp;
    // Pendant la gomme, on montre la photo entière et droite : le pinceau suit exactement la photo d'origine
    const shown = compare ? withDefaults({ crop: a.crop, rot90: a.rot90, ratio: a.ratio }) : erasing ? { ...a, vertical: 0, horizontal: 0, rotate: 0, rot90: 0 } : cropping ? { ...a, crop: ZERO.crop } : a;
    // Recadrage : le cadre a toujours la taille du format choisi, et la photo affichée est la partie recadrée
    const oa = erasing ? bmp.width / bmp.height : outAspect(bmp, shown);
    const W = Math.min(1400, Math.max(bmp.width, bmp.height));
    if (oa >= 1) { c.width = W; c.height = Math.round(W / oa); } else { c.height = W; c.width = Math.round(W * oa); }
    try { render(c, base, shown, erasing); } catch { setErr("La retouche n'est pas disponible sur cet appareil."); }
    // Taille affichée : la plus grande qui tient dans la zone (le cadre de recadrage suit exactement la photo)
    const el = stage.current;
    if (el) { const W2 = el.clientWidth - 24, H2 = el.clientHeight - 34; const k = Math.min(W2 / oa, H2); setFit({ w: Math.round(k * oa), h: Math.round(k) }); }
  }, [bmp, erased, a, compare, cropping, erasing]);

  // Miniatures des presets : la photo en cours, rendue avec chaque preset
  useEffect(() => {
    if (tab !== "presets" || !bmp || !presets.length) return;
    let alive = true;
    (async () => {
      const k = 160 / Math.max(bmp.width, bmp.height);
      const small = await createImageBitmap(bmp, { resizeWidth: Math.max(1, Math.round(bmp.width * k)), resizeHeight: Math.max(1, Math.round(bmp.height * k)), resizeQuality: "high" });
      const out: Record<string, string> = {};
      for (const p of presets) {
        const c = document.createElement("canvas");
        c.width = small.width; c.height = small.height;
        try { render(c, small, { ...withDefaults(a), ...LOOK_ZERO, ...lookOf(p.settings) }, false); out[p.id] = c.toDataURL("image/jpeg", 0.8); } catch { /* miniature indisponible */ }
      }
      if (alive) setThumbs(out);
    })();
    return () => { alive = false; };
  }, [tab, bmp, presets, a.crop, a.rot90, a.ratio, a.orient]);

  // Recadrage : la photo entière et le cadre sont placés d'après le recadrage enregistré.
  // Le cadre est réinitialisé seulement quand le format, la rotation ou le recadrage change hors des gestes (annulation, nouveau format).
  const fullA = bmp ? outAspect(bmp, { ...a, crop: ZERO.crop }) : 1;
  const cropKey = `${a.ratio}|${a.orient ?? ""}|${a.rot90}`;
  const viewKey = useRef("");
  useEffect(() => {
    const el = stage.current;
    if (!cropping || !bmp || !el) return;
    if (view && emitted.current === a.crop && viewKey.current === cropKey) return;
    emitted.current = a.crop; viewKey.current = cropKey;
    setView(initView(el.clientWidth, el.clientHeight, fullA, a.crop));
  }, [cropping, bmp, a.crop, cropKey]);

  // Le réglage sélectionné se place au centre de la rangée, les autres de part et d'autre
  // Défilement direct de la seule rangée (sans toucher à la page) ; relancé une seconde fois, car le défilement
  // encore en cours après le toucher (iPhone) peut effacer le premier calcul. Le second passage ne fait rien si c'est déjà centré.
  useEffect(() => {
    const center = () => {
      const row = document.querySelector<HTMLElement>(".pe .pe-dials");
      // Seuls les cercles de réglage comptent : la baguette aussi porte la classe « on » quand la retouche automatique est active
      const on = (autoFocus && tab === "light" ? row?.querySelector<HTMLElement>(".pe-dial-auto") : null) ?? row?.querySelector<HTMLElement>(".pe-dial-ring.on");
      if (!row || !on) return;
      const r = row.getBoundingClientRect(), b = on.getBoundingClientRect();
      row.scrollLeft += (b.left + b.width / 2) - (r.left + r.width / 2);
    };
    const id = requestAnimationFrame(center);
    const t = window.setTimeout(center, 160);
    return () => { cancelAnimationFrame(id); clearTimeout(t); };
  }, [sel, geoSel, tab, autoFocus]);

  async function save() {
    if (!source) return;
    setSaving(true);
    try { const ref = await commitEdit(src, source.blob, source.edit, a); onDone?.(ref); onClose(); }
    catch { setErr("La retouche n'a pas pu être enregistrée. Réessayez."); }
    setSaving(false);
  }
  async function restore() {
    if (!source?.edit || !confirm("Revenir à la photo d'origine ? La retouche est abandonnée (l'original n'a jamais été modifié).")) return;
    setSaving(true);
    try { const ref = await restoreOriginal(source.edit); onDone?.(ref); onClose(); } catch { setErr("Impossible de restaurer pour le moment."); }
    setSaving(false);
  }
  // La baguette applique la retouche automatique ; la reprendre une seconde fois la retire (retour aux réglages d'avant)
  function auto() {
    if (!bmp) return;
    if (autoBefore) { setA(autoBefore); setAutoBefore(null); return; }
    const vals = autoVals ?? autoLook(bmp);
    setAutoVals(vals);
    setAutoBefore(a);
    setA({ ...a, ...scaleLook(vals, autoAmt) });
  }
  // Curseur de la retouche automatique : applique la retouche à l'intensité demandée (sans l'ajouter à l'annulation)
  function autoSet(pct: number) {
    if (!bmp) return;
    setAutoAmt(pct);
    const vals = autoVals ?? autoLook(bmp);
    if (!autoVals) setAutoVals(vals);
    const base = autoBefore ?? a;
    if (!autoBefore) setAutoBefore(a);
    setA0({ ...base, ...scaleLook(vals, pct) });
  }
  async function importLr(files: FileList | null) {
    if (!files?.length) return;
    const done: string[] = [], skipped: string[] = [], ign = new Set<string>();
    let pos = presets.length;
    for (const f of Array.from(files)) {
      const buf = await f.arrayBuffer();
      const text = new TextDecoder("latin1").decode(buf);
      const p = parseLightroom(text, f.name);
      if (!p) { skipped.push(f.name); continue; }
      p.ignored.forEach((x) => ign.add(x));
      await supabase.from("photo_presets").insert({ name: p.name, settings: p.settings, position: ++pos });
      done.push(p.name);
    }
    setPresets(await listPresets());
    setNote([
      done.length ? `${done.length} preset${done.length > 1 ? "s" : ""} Lightroom importé${done.length > 1 ? "s" : ""} : ${done.join(", ")}.` : "",
      ign.size ? `Non repris (pas encore dans l'appli) : ${[...ign].join(", ")}.` : "",
      skipped.length ? `Fichiers non reconnus : ${skipped.join(", ")}.` : "",
    ].filter(Boolean).join(" "));
  }
  async function savePreset() {
    const name = prompt("Nom du preset", "Mon réglage");
    if (!name?.trim()) return;
    await supabase.from("photo_presets").insert({ name: name.trim(), settings: lookOf(a), position: presets.length + 1 });
    setPresets(await listPresets()); setNote(`Preset « ${name.trim()} » enregistré.`);
  }
  // Portrait / paysage : recentre le plus grand cadre dans le bon sens pour le format en cours
  function setOrient(o: "portrait" | "paysage") {
    if (!bmp) return;
    const na = { ...a, orient: o };
    const r = ratioOf(na);
    if (!r) return setA(na);
    const va = srcAspectOf(bmp, na);
    let w = 1, h = va / r;
    if (h > 1) { h = 1; w = r / va; }
    setA({ ...na, crop: { x: (1 - w) / 2, y: (1 - h) / 2, w, h } });
  }
  function setRatio(ratio: Adjust["ratio"]) {
    if (!bmp) return;
    const va = srcAspectOf(bmp, a);
    if (ratio === "orig") return setA({ ...a, ratio, crop: { x: 0, y: 0, w: 1, h: 1 } });
    if (ratio === "free") return setA({ ...a, ratio });
    const r = ratioOf({ ...a, ratio }) ?? 1;
    // Plus grand cadre centré au bon format
    let w = 1, h = va / r;
    if (h > 1) { h = 1; w = r / va; }
    setA({ ...a, ratio, crop: { x: (1 - w) / 2, y: (1 - h) / 2, w, h } });
  }

  // Nettoyer : deux doigts pour zoomer et déplacer la photo (le tracé se fait avec un doigt)
  const [zoomE, setZoomE] = useState({ k: 1, tx: 0, ty: 0 });
  const ePts = useRef(new Map<number, { x: number; y: number }>());
  const eGest = useRef<{ d: number; k: number; tx: number; ty: number; mx: number; my: number } | null>(null);
  const eSpan = () => { const [p, q] = [...ePts.current.values()]; return { d: Math.hypot(p.x - q.x, p.y - q.y), mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2 }; };
  const eDown = (e: React.PointerEvent) => {
    if (!erasing) return;
    ePts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (ePts.current.size === 2) { const s = eSpan(); eGest.current = { d: s.d, k: zoomE.k, tx: zoomE.tx, ty: zoomE.ty, mx: s.mx, my: s.my }; }
  };
  const eMove = (e: React.PointerEvent) => {
    if (!erasing || !ePts.current.has(e.pointerId)) return;
    ePts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = eGest.current, el = stage.current;
    if (!g || !el || ePts.current.size < 2) return;
    const s = eSpan();
    const k = Math.min(5, Math.max(1, g.k * s.d / Math.max(g.d, 1)));
    const r = el.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    // Le point de la photo sous le milieu des doigts reste sous les doigts
    const px = (g.mx - cx - g.tx) / g.k, py = (g.my - cy - g.ty) / g.k;
    setZoomE({ k, tx: s.mx - cx - k * px, ty: s.my - cy - k * py });
  };
  const eUp = (e: React.PointerEvent) => {
    ePts.current.delete(e.pointerId);
    if (ePts.current.size < 2) eGest.current = null;
  };
  // En quittant l'onglet Nettoyer, la photo revient à sa taille normale
  useEffect(() => { if (!erasing) setZoomE({ k: 1, tx: 0, ty: 0 }); }, [erasing]);

  const changed = JSON.stringify(a) !== JSON.stringify(initial);
  const cur = GROUPS.find((g) => g.id === tab);
  return createPortal(
    <div className="pe">
      <div className="pe-top">
        <button className="link-btn" onClick={onClose}>Annuler</button>
        <div className="pe-top-mid">
          <button className="pe-icon" onClick={undo} disabled={!history.length} aria-label="Annuler le dernier réglage">↶</button>
          <b>{TAB_TITLE[tab] ?? "Retouche"}</b>
        </div>
        <button className="pe-ok" onClick={save} disabled={!bmp || saving || !changed}>{saving ? "…" : "OK"}</button>
      </div>
      <div ref={stage} className="pe-stage" onPointerDownCapture={eDown} onPointerMove={eMove} onPointerCancel={eUp} onPointerDown={() => !cropping && !erasing && setCompare(true)} onPointerUp={(e) => { eUp(e); setCompare(false); }} onPointerLeave={() => setCompare(false)}>
        {cropping && (
          <div className="pe-ctop">
            <button className="pe-tool" onClick={() => setA({ ...a, flip: !a.flip })} aria-label="Retournement horizontal" title="Retournement horizontal"><IconFlip /></button>
            <button className="pe-tool" onClick={() => setA({ ...a, rot90: (a.rot90 + 1) % 4, crop: ZERO.crop, ratio: "orig" })} aria-label="Rotation de 90°" title="Rotation de 90°"><IconRotate /></button>
            <span className="pe-grow" />
            <button className={`pe-tool ${fmtOpen ? "on" : ""}`} onClick={() => setFmtOpen((o) => !o)} aria-label="Proportions" title="Proportions"><IconRatio /></button>
          </div>
        )}
        {err ? <p className="pe-err">{err}</p> : bmp ? (
          <div className={cropping ? "pe-frame pe-frame-crop" : "pe-frame"} style={{ ...(!cropping && fit ? { width: fit.w, height: fit.h } : {}), ...(erasing ? { transform: `translate(${zoomE.tx}px, ${zoomE.ty}px) scale(${zoomE.k})` } : {}) }}>
            <canvas ref={canvas} style={cropping && view ? { position: "absolute", left: view.img.x, top: view.img.y, width: view.img.w, height: view.img.h, right: "auto", bottom: "auto", margin: 0, maxWidth: "none", maxHeight: "none", borderRadius: 0 } : undefined} />
            {erasing && <EraseBox brush={brush} onStroke={(st) => setA({ ...a, erase: [...(a.erase ?? []), st] })} />}
            {cropping && view && (
              <CropBox view={view} setView={setView} va={fullA} ratio={ratioOf(a)}
                onStart={() => setHistory((h) => [...h.slice(-40), a])}
                onChange={(crop) => { emitted.current = crop; setA0({ ...a, crop }); }} />
            )}
          </div>
        ) : <span className="spinner" />}
      </div>
      <div className="pe-panel">
        {tab === "light" && (() => {
          const items = REGLAGE_KEYS.map((k) => GROUPS.flatMap((g) => g.items).find((s) => s.k === k)!).filter(Boolean);
          const it = items.find((s) => s.k === sel) ?? items[0];
          return (
            <>
              <p className="pe-dial-name">{autoFocus ? "Retouche automatique" : it.label}</p>
              <div className="pe-dials">
                <button className={`pe-dial pe-dial-auto ${autoBefore ? "on" : ""}`} onClick={() => { setAutoFocus(true); auto(); }} disabled={!bmp} aria-label={autoBefore ? "Retirer la retouche automatique" : "Retouche automatique"} title="Retouche automatique"><IconWand /></button>
                {items.map((s) => (
                  <Dial key={s.k} k={s.k} value={a[s.k] as number} selected={it.k === s.k} label={s.label} onClick={() => { setAutoFocus(false); setSel(s.k); }} />
                ))}
              </div>
              {autoFocus ? (
                <Ruler value={autoAmt} min={0} max={200}
                  onStart={() => setHistory((h) => [...h.slice(-40), a])}
                  onChange={(v) => autoSet(v)} onReset={() => autoSet(100)} />
              ) : (
                <Ruler value={a[it.k] as number} min={it.min ?? -100} max={it.max ?? 100}
                  onStart={() => setHistory((h) => [...h.slice(-40), a])}
                  onChange={(v) => setA0({ ...a, [it.k]: v })} onReset={() => setA({ ...a, [it.k]: 0 })} />
              )}
            </>
          );
        })()}
        {tab === "hsl" && (() => {
          const h = a.hsl ?? emptyHsl();
          const setH = (k: "h" | "s" | "l", v: number) => setA0({ ...a, hsl: { ...h, [k]: h[k].map((x, j) => (j === hslSel ? v : x)) } });
          return (
            <>
              <div className="pe-hsl">
                {HSL_COLORS.map((c, j) => (
                  <button key={c.k} className={j === hslSel ? "on" : ""} style={{ background: c.c }} aria-label={c.k} onClick={() => setHslSel(j)} />
                ))}
              </div>
              {([["h", "Teinte"], ["s", "Saturation"], ["l", "Luminance"]] as const).map(([k, label]) => (
                <label key={k} className="pe-slider">
                  <span>{label} · {HSL_COLORS[hslSel].k}<i>{h[k][hslSel] > 0 ? "+" : ""}{h[k][hslSel]}</i></span>
                  <input type="range" min={-100} max={100} value={h[k][hslSel]}
                    onPointerDown={() => setHistory((x) => [...x.slice(-40), a])}
                    onChange={(e) => setH(k, Number(e.target.value))} onDoubleClick={() => setH(k, 0)} />
                </label>
              ))}
              {(hasCurves(a.curve) || a.grade || a.calib) && <p className="pe-small">Ce rendu contient aussi des courbes et un étalonnage venus de Lightroom : ils sont appliqués.</p>}
            </>
          );
        })()}
        {tab === "gomme" && (
          <>
            <label className="pe-slider">
              <span>Taille du pinceau<i>{Math.round(brush * 1000)}</i></span>
              <input type="range" min={5} max={90} value={Math.round(brush * 1000)} onChange={(e) => setBrush(Number(e.target.value) / 1000)} />
            </label>
            <p className="pe-small">Peignez sur l'élément à supprimer : il disparaît et le fond est reconstruit autour. ↶ annule le dernier trait. La photo ne bouge pas dans cet onglet.</p>
            {!!a.erase?.length && <div className="pe-row"><button className="btn ghost small" onClick={() => setA({ ...a, erase: [] })}>Retirer tous les effacements ({a.erase.length})</button></div>}
          </>
        )}
        {tab === "crop" && (
          <>
            {fmtOpen ? (
              <>
                <div className="pe-orient">
                  <button className={`pe-oicon ${ratioOf(a) !== null && (ratioOf(a) as number) < 1 ? "on" : ""}`} onClick={() => setOrient("portrait")} aria-label="Portrait" title="Portrait"><IconPortrait /></button>
                  <button className={`pe-oicon ${ratioOf(a) !== null && (ratioOf(a) as number) > 1 ? "on" : ""}`} onClick={() => setOrient("paysage")} aria-label="Paysage" title="Paysage"><IconLandscape /></button>
                </div>
                <div className="pe-formats pe-formats-row">
                  {([["orig", "Original"], ["free", "Forme libre"], ["1:1", "Carré"], ["4:5", "4:5"], ["3:4", "3:4"], ["16:9", "16:9"], ["9:16", "9:16"]] as const).map(([k, l]) => (
                    <button key={k} className={a.ratio === k ? "on" : ""} onClick={() => setRatio(k)}>{l}</button>
                  ))}
                </div>
              </>
            ) : (
              <>
                <p className="pe-dial-name">{GROUPS.flatMap((g) => g.items).find((x) => x.k === geoSel)?.label}</p>
                <div className="pe-dials">
                  {GEO_KEYS.map((k) => {
                    const s = GROUPS.flatMap((g) => g.items).find((x) => x.k === k)!;
                    return <Dial key={k} k={k} value={a[k] as number} selected={geoSel === k} label={s.label} onClick={() => setGeoSel(k)} />;
                  })}
                </div>
                <Ruler value={a[geoSel] as number} min={-100} max={100}
                  onStart={() => setHistory((h) => [...h.slice(-40), a])}
                  onChange={(v) => setA0({ ...a, [geoSel]: v })} onReset={() => setA({ ...a, [geoSel]: 0 })} />
              </>
            )}
          </>
        )}
        {tab === "presets" && (
          <div className="pe-presets">
            <div className="pe-thumbs">
              {presets.map((p) => (
                <button key={p.id} className={activePreset === p.id ? "on" : ""}
                  onPointerDown={() => { longPress.current = false; pressT.current = window.setTimeout(() => { longPress.current = true; setPresetMenu(p); }, 500); }}
                  onPointerUp={() => { if (pressT.current) clearTimeout(pressT.current); }}
                  onPointerLeave={() => { if (pressT.current) clearTimeout(pressT.current); }}
                  onPointerCancel={() => { if (pressT.current) clearTimeout(pressT.current); }}
                  onContextMenu={(e) => e.preventDefault()}
                  onClick={() => { if (longPress.current) { longPress.current = false; return; } applyPreset(p); }}>
                  {thumbs[p.id] ? <img src={thumbs[p.id]} alt="" /> : <span className="pe-thumb-wait" />}
                  <span>{p.name}</span>
                </button>
              ))}
            </div>
            <div className="pe-row">
              <button className="pe-cp" title="Copier les réglages" aria-label="Copier les réglages" onClick={() => { setClipboard(lookOf(a)); setNote("Réglages copiés : collez-les sur une autre photo."); }}><IconCopy /><span>Copier</span></button>
              <button className="pe-cp" title="Coller les réglages" aria-label="Coller les réglages" disabled={!getClipboard()} onClick={() => { const c = getClipboard(); if (c) setA({ ...a, ...c }); }}><IconPaste /><span>Coller</span></button>
              <button className="btn ghost small" onClick={savePreset}>+ Enregistrer en preset</button>
              <label className="btn ghost small">Importer de Lightroom
                <input type="file" multiple accept=".xmp,.dng,.lrtemplate,application/rdf+xml,image/x-adobe-dng" hidden onChange={(e) => { importLr(e.target.files); e.target.value = ""; }} />
              </label>
            </div>
            {presets.length === 0 && <p className="pe-small">Aucun preset pour l'instant : réglez une photo, puis « Enregistrer en preset ».</p>}
            {presetMenu && (
              <div className="pe-preset-menu">
                <span>{presetMenu.name}</span>
                <button onClick={async () => {
                  const p = presetMenu; setPresetMenu(null);
                  const name = prompt("Nouveau nom du preset", p.name);
                  if (!name?.trim() || name.trim() === p.name) return;
                  await supabase.from("photo_presets").update({ name: name.trim() }).eq("id", p.id);
                  setPresets(await listPresets()); setNote(`Preset renommé « ${name.trim()} ».`);
                }}>Renommer</button>
                <button onClick={async () => {
                  const p = presetMenu; setPresetMenu(null);
                  if (confirm(`Supprimer le preset « ${p.name} » ?`)) { await supabase.from("photo_presets").delete().eq("id", p.id); setPresets(await listPresets()); }
                }}>Supprimer</button>
                <button onClick={() => setPresetMenu(null)}>Fermer</button>
              </div>
            )}
          </div>
        )}
        {note && <p className="pe-small pe-note">{note}</p>}
        <div className="pe-row pe-foot">
          {changed && <button className="link-btn pe-reset" onClick={() => setA(initial)}>Annuler mes changements</button>}
          {JSON.stringify(a) !== JSON.stringify(ZERO) && <button className="link-btn pe-reset" onClick={() => setA(ZERO)}>Tout remettre à zéro</button>}
          {source?.edit && <button className="link-btn pe-reset" onClick={restore}>Restaurer l'original</button>}
        </div>
      </div>
      <div className="pe-tabs">
        {BOTTOM_TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? "on" : ""} aria-label={t.label} title={t.label} onClick={() => setTab(t.id)}>
            <TabIcon id={t.id} /><span>{t.label}</span>
          </button>
        ))}
      </div>
    </div>,
    document.body,
  );
}

/** Barre du bas, comme dans les modifications Apple (les réglages restent les mêmes). */
const BOTTOM_TABS: { id: string; label: string }[] = [
  { id: "light", label: "Réglages" }, { id: "presets", label: "Presets" },
  { id: "crop", label: "Recadrage et inclinaison" }, { id: "gomme", label: "Nettoyer" },
];
const TAB_TITLE: Record<string, string> = { light: "Réglages", presets: "Presets", crop: "Recadrage et inclinaison", gomme: "Nettoyer" };

/** Réglages affichés en boutons circulaires dans l'onglet Réglages (ordre à peu près comme Apple Photos) */
const REGLAGE_KEYS = ["exposure", "highlights", "shadows", "contrast", "brightness", "blacks", "saturation", "vibrance", "temperature", "tint", "sharpness"] as const;
/** Pictogrammes simples (contenu fixe, écrit dans le code) */
const DIAL_SVG: Partial<Record<keyof Adjust, string>> = {
  exposure: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  brightness: '<circle cx="12" cy="12" r="6"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/>',
  contrast: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/>',
  highlights: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16" stroke-dasharray="2 2"/>',
  shadows: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16z" fill="currentColor"/>',
  blacks: '<circle cx="12" cy="12" r="8" fill="currentColor"/>',
  saturation: '<circle cx="9" cy="12" r="5"/><circle cx="15" cy="12" r="5"/>',
  vibrance: '<path d="M12 3c3 4 6 7 6 10a6 6 0 0 1-12 0c0-3 3-6 6-10z"/>',
  temperature: '<path d="M10 4a2 2 0 0 1 4 0v10a4 4 0 1 1-4 0z"/>',
  tint: '<path d="M12 3l6 9a6 6 0 0 1-12 0z"/>',
  sharpness: '<path d="M4 18L12 6l8 12z"/><path d="M12 10v4"/>',
  vertical: '<path d="M7 4h10l3 16H4z"/>',
  horizontal: '<path d="M4 7l16-3v4L4 11zM4 13l16-3v4L4 17z"/>',
  rotate: '<path d="M4 12a8 8 0 1 0 3-6.3"/><path d="M4 4v4h4"/>',
};
function DialIcon({ k }: { k: keyof Adjust }) {
  return <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: DIAL_SVG[k] ?? "" }} />;
}

/** Bouton circulaire façon Apple : anneau neutre à zéro, arc doré proportionnel à la valeur (horaire pour +, antihoraire pour -).
 *  Le réglage sélectionné et modifié affiche sa valeur au centre, à la place du pictogramme. */
function Dial({ k, value, selected, label, onClick }: { k: keyof Adjust; value: number; selected: boolean; label: string; onClick: () => void }) {
  const f = Math.min(1, Math.abs(value) / 100);
  const r = 22, c = 24;
  let arc: string | null = null;
  if (f > 0) {
    const deg = (value > 0 ? 1 : -1) * f * 359.9;
    const t = (deg * Math.PI) / 180;
    const x = c + r * Math.sin(t), y = c - r * Math.cos(t);
    arc = `M${c} ${c - r} A${r} ${r} 0 ${f > 0.5 ? 1 : 0} ${value > 0 ? 1 : 0} ${x.toFixed(2)} ${y.toFixed(2)}`;
  }
  return (
    <button className={`pe-dial pe-dial-ring ${selected ? "on" : ""}`} onClick={onClick} aria-label={label} title={label}>
      <svg className="pe-ring" viewBox="0 0 48 48" aria-hidden="true">
        <circle cx={c} cy={c} r={r} fill="none" stroke="#6b5358" strokeWidth={1.5} />
        {arc && <path d={arc} fill="none" stroke="#D9B45A" strokeWidth={2.6} strokeLinecap="round" />}
      </svg>
      <span className="pe-dial-c">{selected && value !== 0 ? <b className="pe-dial-num">{value}</b> : <DialIcon k={k} />}</span>
    </button>
  );
}

/** Réglages remis à zéro avant d'appliquer un preset : un preset ne cumule pas avec le précédent */
const LOOK_ZERO = { ...Object.fromEntries(LOOK_KEYS.map((k) => [k, 0])), curve: undefined, hsl: undefined, grade: undefined, calib: undefined } as Partial<Adjust>;
const GEO_KEYS = ["rotate", "vertical", "horizontal"] as const;

/** Réglette graduée : on glisse le doigt, la règle défile sous le repère fixe, la valeur change en direct. */
// Multiplie chaque réglage numérique de la retouche automatique par l'intensité (0 à 100 %)
function scaleLook(vals: Partial<Adjust>, pct: number): Partial<Adjust> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(vals)) out[k] = typeof v === "number" ? v * pct / 100 : v;
  return out as Partial<Adjust>;
}

function Ruler({ value, min, max, onStart, onChange, onReset }: { value: number; min: number; max: number; onStart: () => void; onChange: (v: number) => void; onReset: () => void }) {
  const drag = useRef<{ x: number; v: number } | null>(null);
  const PX = 4; // pixels par unité
  return (
    <div className="pe-ruler"
      onPointerDown={(e) => { onStart(); drag.current = { x: e.clientX, v: value }; e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        onChange(Math.min(max, Math.max(min, Math.round(d.v - (e.clientX - d.x) / PX))));
      }}
      onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }}
      onDoubleClick={onReset}>
      <div className="pe-ruler-track" style={{ width: (max - min) * PX, transform: `translateX(${-(value - min) * PX}px)` }} />
      <div className="pe-ruler-mark" />
      <div className="pe-ruler-zero" style={{ left: `calc(50% + ${-value * PX}px)` }} title="Zéro" />
    </div>
  );
}

function TabIcon({ id }: { id: string }) {
  const p = { width: 22, height: 22, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  switch (id) {
    case "light": return <svg {...p}><circle cx="12" cy="12" r="4" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" /></svg>;
    case "color": return <svg {...p}><path d="M12 3c3 4 6 7 6 10a6 6 0 0 1-12 0c0-3 3-6 6-10z" /></svg>;
    case "geo": return <svg {...p}><path d="M4 7l16-3v14L4 17z" /></svg>;
    case "crop": return <svg {...p}><path d="M6 2v16h16M2 6h16v16" /></svg>;
    case "presets": return <svg {...p}><path d="M4 7h16M4 12h16M4 17h16" /></svg>;
    case "gomme": return <svg {...p}><path d="M4 16l9-9 6 6-6 6H8z" /><path d="M9 21h11" /></svg>;
    default: return <svg {...p}><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M8 4v16M3 10h5" /></svg>;
  }
}

/** Pinceau de la gomme : on peint sur la photo, le trait s'efface une fois le doigt levé. */
function EraseBox({ brush, onStroke }: { brush: number; onStroke: (e: { s: { x: number; y: number }[]; r: number }) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pts = useRef<{ x: number; y: number }[] | null>(null);
  const pos = (e: React.PointerEvent) => { const r = ref.current!.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height }; };
  const draw = () => {
    const c = ref.current; if (!c || !pts.current) return;
    // (le tracé suit le doigt ; deux doigts annulent le trait et servent au zoom)
    const r = c.getBoundingClientRect(); c.width = r.width; c.height = r.height;
    const x = c.getContext("2d")!; x.clearRect(0, 0, c.width, c.height);
    paintMask(x, [{ s: pts.current, r: brush }], c.width, c.height, "rgba(214, 69, 80, .55)");
  };
  return (
    <canvas ref={ref} className="pe-erase"
      onPointerDown={(e) => {
        e.stopPropagation();
        // Un second doigt : on annule le trait en cours, les deux doigts font le zoom
        if (pts.current) { pts.current = null; const c = ref.current; c?.getContext("2d")?.clearRect(0, 0, c.width, c.height); return; }
        (e.target as HTMLElement).setPointerCapture(e.pointerId); pts.current = [pos(e)]; draw();
      }}
      onPointerMove={(e) => { if (!pts.current) return; pts.current.push(pos(e)); draw(); }}
      onPointerUp={() => { const s = pts.current; pts.current = null; const c = ref.current; c?.getContext("2d")?.clearRect(0, 0, c.width, c.height); if (s?.length) onStroke({ s: s.map((p) => ({ x: +p.x.toFixed(4), y: +p.y.toFixed(4) })), r: brush }); }} />
  );
}

/** Recadrage : la photo entière est affichée ; le cadre reste à la même taille à l'écran, et seule la photo bouge derrière lui.
 *  Toutes les coordonnées sont en pixels écran, relatives à la zone de la photo. */
type CropView = { img: Crop; fr: Crop };
const inside = (r: Crop, img: Crop) => r.x >= img.x - 0.5 && r.y >= img.y - 0.5 && r.x + r.w <= img.x + img.w + 0.5 && r.y + r.h <= img.y + img.h + 0.5;
/** La photo couvre toujours le cadre : jamais de vide à l'intérieur */
function coverImg(img: Crop, fr: Crop): Crop {
  let { x, y, w, h } = img;
  const va = img.w / img.h;
  if (w < fr.w) { w = fr.w; h = w / va; }
  if (h < fr.h) { h = fr.h; w = h * va; }
  x = Math.min(fr.x, Math.max(fr.x + fr.w - w, x));
  y = Math.min(fr.y, Math.max(fr.y + fr.h - h, y));
  return { x, y, w, h };
}
/** Cadre tiré par un coin ou un bord : la photo ne bouge pas, le format imposé est respecté */
function resizeFrame(fr: Crop, img: Crop, mode: string, dx: number, dy: number, ratio: number | null): Crop {
  const MIN = 40;
  const hl = mode.includes("l"), hr = mode.includes("r"), ht = mode.includes("t"), hb = mode.includes("b");
  let L = fr.x, R = fr.x + fr.w, T = fr.y, B = fr.y + fr.h;
  if (hl) L = Math.min(Math.max(L + dx, img.x), R - MIN);
  if (hr) R = Math.max(Math.min(R + dx, img.x + img.w), L + MIN);
  if (ht) T = Math.min(Math.max(T + dy, img.y), B - MIN);
  if (hb) B = Math.max(Math.min(B + dy, img.y + img.h), T + MIN);
  if (!ratio) return { x: L, y: T, w: R - L, h: B - T };
  const q: number = ratio;
  const wDriven = hl || hr;
  let w = R - L, h = B - T;
  if (wDriven) h = w / q; else w = h * q;
  const ax = hl ? R : hr ? L : (L + R) / 2, ay = ht ? B : hb ? T : (T + B) / 2;
  const rc = (): Crop => ({ x: hl ? ax - w : hr ? ax : ax - w / 2, y: ht ? ay - h : hb ? ay : ay - h / 2, w, h });
  let c = rc();
  for (let i = 0; i < 300 && !inside(c, img); i++) {
    if (wDriven) { w *= 0.99; h = w / q; } else { h *= 0.99; w = h * q; }
    c = rc();
  }
  return c;
}
/** Vue initiale : le recadrage enregistré est centré dans la zone de travail, le plus grand possible */
function initView(W: number, H: number, va: number, c: Crop): CropView {
  const PAD = 14, TOP = 52, BOT = 10;
  const AW = W - PAD * 2, AH = H - TOP - BOT;
  const iw = Math.min(AW / c.w, (AH * va) / c.h);
  const ih = iw / va;
  const fw = c.w * iw, fh = c.h * ih;
  const fr = { x: (W - fw) / 2, y: TOP + (AH - fh) / 2, w: fw, h: fh };
  return { img: { x: fr.x - c.x * iw, y: fr.y - c.y * ih, w: iw, h: ih }, fr };
}
/** Recadrage enregistré, retrouvé depuis la position du cadre sur la photo */
const cropOf = (v: CropView): Crop => ({ x: (v.fr.x - v.img.x) / v.img.w, y: (v.fr.y - v.img.y) / v.img.h, w: v.fr.w / v.img.w, h: v.fr.h / v.img.h });

function CropBox({ view, setView, va, ratio, onChange, onStart }: { view: CropView; setView: (v: CropView) => void; va: number; ratio: number | null; onChange: (c: Crop) => void; onStart: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ mode: string; x: number; y: number; v: CropView } | null>(null);
  const emit = (v: CropView) => { setView(v); onChange(cropOf(v)); };
  const down = (mode: string) => (e: React.PointerEvent) => {
    e.stopPropagation(); onStart();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { mode, x: e.clientX, y: e.clientY, v: view };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x, dy = e.clientY - d.y;
    // Glisser : la photo suit le doigt, le cadre reste en place
    if (d.mode === "move") emit({ ...d.v, img: coverImg({ ...d.v.img, x: d.v.img.x + dx, y: d.v.img.y + dy }, d.v.fr) });
    else emit({ ...d.v, fr: resizeFrame(d.v.fr, d.v.img, d.mode, dx, dy, ratio) });
  };
  // Deux doigts : pincer pour zoomer sur la photo, le cadre ne bouge pas ; glisser déplace la photo
  const pts = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ d: number; m0x: number; m0y: number; v: CropView } | null>(null);
  const span = () => {
    const [p, q] = [...pts.current.values()];
    return { d: Math.hypot(p.x - q.x, p.y - q.y), mx: (p.x + q.x) / 2, my: (p.y + q.y) / 2 };
  };
  const pinchMove = () => {
    const el = box.current, p = pinch.current;
    if (!el || !p) return;
    const r = el.getBoundingClientRect(), s = span();
    const f = s.d / Math.max(p.d, 1);
    const w = Math.min(Math.max(p.v.img.w * f, p.v.fr.w), p.v.fr.w * 12);
    const h = w / va;
    // Le point de la photo sous les doigts reste sous les doigts
    const m1x = s.mx - r.left, m1y = s.my - r.top;
    const ax = (p.m0x - p.v.img.x) / p.v.img.w, ay = (p.m0y - p.v.img.y) / p.v.img.h;
    emit({ ...p.v, img: coverImg({ x: m1x - ax * w, y: m1y - ay * h, w, h }, p.v.fr) });
  };
  const end = (e: React.PointerEvent) => {
    pts.current.delete(e.pointerId);
    if (pts.current.size < 2) pinch.current = null;
    if (pts.current.size === 0) drag.current = null;
  };
  const fr = view.fr;
  return (
    <div ref={box} className="pe-crop"
      onPointerDownCapture={(e) => {
        pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pts.current.size === 2 && box.current) {
          onStart(); drag.current = null;
          const r = box.current.getBoundingClientRect(), s = span();
          pinch.current = { d: s.d, m0x: s.mx - r.left, m0y: s.my - r.top, v: view };
        }
      }}
      onPointerDown={(e) => { if (pts.current.size === 1) down("move")(e); }}
      onPointerMove={(e) => {
        if (pts.current.has(e.pointerId)) pts.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinch.current && pts.current.size === 2) { pinchMove(); return; }
        move(e);
      }}
      onPointerUp={end} onPointerCancel={end}>
      <div className="pe-crop-rect" style={{ left: fr.x, top: fr.y, width: fr.w, height: fr.h }} onPointerDown={down("move")}>
        {["tl", "tr", "bl", "br", "l", "r", "t", "b"].map((m) => <i key={m} className={`pe-h ${m}`} onPointerDown={down(m)} />)}
      </div>
    </div>
  );
}

/* Pictogrammes de la barre du recadrage */
const IC = { width: 24, height: 24, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
function IconFlip() { return <svg {...IC}><path d="M12 3v18" strokeDasharray="2 2.5" /><path d="M9 7L3 12l6 5z" /><path d="M15 7l6 5-6 5z" /></svg>; }
function IconRotate() { return <svg {...IC}><path d="M20 12a8 8 0 1 1-2.4-5.7" /><path d="M20 4v5h-5" /></svg>; }
function IconRatio() { return <svg {...IC}><path d="M6 2v16h16M2 6h16v16" /></svg>; }
function IconPortrait() { return <svg {...IC} width={26} height={26}><rect x="7" y="3" width="10" height="18" rx="2" /></svg>; }
function IconLandscape() { return <svg {...IC} width={26} height={26}><rect x="3" y="7" width="18" height="10" rx="2" /></svg>; }
/** Baguette magique : retouche automatique */
function IconCopy() { return <svg {...IC}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3" /></svg>; }
function IconPaste() { return <svg {...IC}><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 4V3h6v1M9 13h6M9 17h4" /></svg>; }
function IconWand() { return <svg {...IC}><path d="M4 20L15 9" /><path d="M16 3v3M14.5 4.5h3M19.5 8v2M18.5 9h2" /><path d="M18 13l.6 1.4L20 15l-1.4.6L18 17l-.6-1.4L16 15l1.4-.6z" /></svg>; }
