import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { photoFile } from "./localPhotos";

/*
 * Atelier de retouche intégré : tout se fait dans l'appli, rien n'est envoyé vers une autre application,
 * donc aucune copie. Rendu par la carte graphique (WebGL) : aperçu instantané, export en haute définition.
 */

export type Adjust = { exposure: number; contrast: number; saturation: number; temperature: number; highlights: number; shadows: number; vertical: number; horizontal: number; rotate: number; format: "orig" | "4:5" | "1:1" | "16:9" };
const ZERO: Adjust = { exposure: 0, contrast: 0, saturation: 0, temperature: 0, highlights: 0, shadows: 0, vertical: 0, horizontal: 0, rotate: 0, format: "orig" };

const SLIDERS: { group: string; items: { k: keyof Adjust; label: string; min: number; max: number }[] }[] = [
  { group: "Lumière", items: [
    { k: "exposure", label: "Exposition", min: -100, max: 100 }, { k: "contrast", label: "Contraste", min: -100, max: 100 },
    { k: "highlights", label: "Hautes lumières", min: -100, max: 100 }, { k: "shadows", label: "Ombres", min: -100, max: 100 },
  ] },
  { group: "Couleur", items: [
    { k: "temperature", label: "Température", min: -100, max: 100 }, { k: "saturation", label: "Saturation", min: -100, max: 100 },
  ] },
  { group: "Géométrie", items: [
    { k: "vertical", label: "Perspective verticale", min: -100, max: 100 }, { k: "horizontal", label: "Perspective horizontale", min: -100, max: 100 },
    { k: "rotate", label: "Redresser", min: -100, max: 100 },
  ] },
];

const VS = `attribute vec2 p; varying vec2 v; void main(){ v = p; gl_Position = vec4(p, 0.0, 1.0); }`;
const FS = `precision highp float;
varying vec2 v; uniform sampler2D img; uniform float srcAspect, outAspect, kx, ky, rot, zoom;
uniform float exposure, contrast, saturation, temperature, highlights, shadows;
void main(){
  // Coordonnées de sortie (y vers le haut), en unités « hauteur = 2 »
  vec2 o = vec2(v.x * outAspect, v.y) / zoom;
  float c = cos(rot), s = sin(rot);
  o = vec2(c * o.x - s * o.y, s * o.x + c * o.y);
  // Perspective : redresse les verticales (ky) ou les horizontales (kx)
  float z = 1.0 + ky * o.y + kx * o.x;
  vec2 q = o / z;
  vec2 uv = vec2(q.x / srcAspect * 0.5 + 0.5, 0.5 - q.y * 0.5);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { gl_FragColor = vec4(0.97, 0.94, 0.92, 1.0); return; }
  vec3 col = texture2D(img, uv).rgb;
  col *= pow(2.0, exposure);
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col += shadows * 0.35 * (1.0 - smoothstep(0.0, 0.5, l)) * (1.0 - l);
  col += highlights * 0.35 * smoothstep(0.5, 1.0, l) * l;
  col = (col - 0.5) * (1.0 + contrast) + 0.5;
  col += vec3(temperature * 0.08, temperature * 0.01, -temperature * 0.08);
  l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(l), col, 1.0 + saturation);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

function outAspectOf(a: Adjust, srcAspect: number) { return a.format === "4:5" ? 0.8 : a.format === "1:1" ? 1 : a.format === "16:9" ? 16 / 9 : srcAspect; }

/** Dessine l'image retouchée dans `canvas` (taille déjà fixée). */
function render(canvas: HTMLCanvasElement, bmp: ImageBitmap | HTMLImageElement, a: Adjust) {
  const gl = canvas.getContext("webgl", { preserveDrawingBuffer: true, premultipliedAlpha: false }) as WebGLRenderingContext | null;
  if (!gl) throw new Error("WebGL indisponible");
  const st = (gl as unknown as { _s?: { prog: WebGLProgram; tex: WebGLTexture; src: unknown } })._s;
  let prog: WebGLProgram, tex: WebGLTexture;
  if (!st) {
    const sh = (t: number, src: string) => { const s = gl.createShader(t)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
    prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    tex = gl.createTexture()!;
    (gl as unknown as { _s: unknown })._s = { prog, tex, src: null };
  } else { prog = st.prog; tex = st.tex; }
  const state = (gl as unknown as { _s: { src: unknown } })._s;
  gl.useProgram(prog);
  const loc = gl.getAttribLocation(prog, "p"); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  if (state.src !== bmp) {
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, bmp as TexImageSource);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    state.src = bmp;
  }
  const w = (bmp as ImageBitmap).width, h = (bmp as ImageBitmap).height;
  const srcAspect = w / h, outAspect = outAspectOf(a, srcAspect);
  const ky = -a.vertical / 100 * 0.45, kx = a.horizontal / 100 * 0.45, rot = a.rotate / 100 * 0.1745; // ±10°
  // Zoom automatique pour ne jamais laisser de bords vides
  const fit = Math.max(outAspect / srcAspect, 1);
  const zoom = fit * (1 + Math.abs(ky) * 1.1 + Math.abs(kx) * 1.1) * (Math.abs(Math.cos(rot)) + Math.abs(Math.sin(rot)) * Math.max(outAspect, 1 / outAspect));
  const u = (n: string) => gl.getUniformLocation(prog, n);
  gl.uniform1f(u("srcAspect"), srcAspect); gl.uniform1f(u("outAspect"), outAspect);
  gl.uniform1f(u("kx"), kx); gl.uniform1f(u("ky"), ky); gl.uniform1f(u("rot"), rot); gl.uniform1f(u("zoom"), zoom);
  gl.uniform1f(u("exposure"), a.exposure / 100); gl.uniform1f(u("contrast"), a.contrast / 100 * 0.6);
  gl.uniform1f(u("saturation"), a.saturation / 100); gl.uniform1f(u("temperature"), a.temperature / 100);
  gl.uniform1f(u("highlights"), a.highlights / 100); gl.uniform1f(u("shadows"), a.shadows / 100);
  gl.viewport(0, 0, canvas.width, canvas.height);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

async function loadBitmap(blob: Blob, max: number): Promise<ImageBitmap> {
  const full = await createImageBitmap(blob, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const k = Math.min(1, max / Math.max(full.width, full.height));
  if (k === 1) return full;
  return await createImageBitmap(full, { resizeWidth: Math.round(full.width * k), resizeHeight: Math.round(full.height * k), resizeQuality: "high" });
}

/** Fenêtre de retouche. `onSave` reçoit la photo retouchée (JPEG haute définition). */
export function PhotoEditor({ src, onSave, onClose }: { src: string; onSave: (file: File) => Promise<void>; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [a, setA] = useState<Adjust>(ZERO);
  const [bmp, setBmp] = useState<ImageBitmap | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [tab, setTab] = useState(0);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [compare, setCompare] = useState(false);

  useEffect(() => {
    (async () => {
      const f = await photoFile(src, "retouche");
      if (!f) { setErr("Photo indisponible pour le moment (pas de connexion ?)."); return; }
      setBlob(f);
      try { setBmp(await loadBitmap(f, 1400)); } catch { setErr("Cette photo ne peut pas être ouverte ici."); }
    })();
  }, [src]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !bmp) return;
    const shown = compare ? ZERO : a;
    const oa = outAspectOf(shown, bmp.width / bmp.height);
    const W = Math.min(1400, bmp.width);
    c.width = W; c.height = Math.round(W / oa);
    try { render(c, bmp, shown); } catch { setErr("La retouche n'est pas disponible sur cet appareil."); }
  }, [bmp, a, compare]);

  async function save() {
    if (!blob) return;
    setSaving(true);
    try {
      const big = await loadBitmap(blob, 3000);
      const c = document.createElement("canvas");
      const oa = outAspectOf(a, big.width / big.height);
      c.width = oa >= big.width / big.height ? big.width : Math.round(big.height * oa);
      c.height = Math.round(c.width / oa);
      render(c, big, a);
      const out = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.93));
      if (!out) throw new Error();
      await onSave(new File([out], "retouche.jpg", { type: "image/jpeg" }));
      onClose();
    } catch { setErr("La retouche n'a pas pu être enregistrée. Réessayez."); }
    setSaving(false);
  }

  const changed = JSON.stringify(a) !== JSON.stringify(ZERO);
  return createPortal(
    <div className="pe">
      <div className="pe-top">
        <button className="link-btn" onClick={onClose}>Annuler</button>
        <b>Retouche</b>
        <button className="btn primary small" onClick={save} disabled={!bmp || saving || !changed}>{saving ? "…" : "Enregistrer"}</button>
      </div>
      <div className="pe-stage" onPointerDown={() => setCompare(true)} onPointerUp={() => setCompare(false)} onPointerLeave={() => setCompare(false)}>
        {err ? <p className="pe-err">{err}</p> : bmp ? <canvas ref={canvas} className={a.vertical || a.horizontal || a.rotate ? "grid" : ""} /> : <span className="spinner" />}
        {bmp && <small className="pe-hint">{compare ? "Avant" : "Appuyez sur la photo pour voir l'original"}</small>}
      </div>
      <div className="pe-panel">
        <div className="pe-tabs">
          {SLIDERS.map((g, i) => <button key={g.group} className={tab === i ? "on" : ""} onClick={() => setTab(i)}>{g.group}</button>)}
          <button className={tab === 3 ? "on" : ""} onClick={() => setTab(3)}>Format</button>
        </div>
        {tab < 3 ? SLIDERS[tab].items.map((s) => (
          <label key={s.k} className="pe-slider">
            <span>{s.label}<i>{(a[s.k] as number) > 0 ? "+" : ""}{a[s.k] as number}</i></span>
            <input type="range" min={s.min} max={s.max} value={a[s.k] as number} onChange={(e) => setA({ ...a, [s.k]: Number(e.target.value) })} onDoubleClick={() => setA({ ...a, [s.k]: 0 })} />
          </label>
        )) : (
          <div className="pe-formats">
            {([["orig", "Original"], ["4:5", "4:5 Instagram"], ["1:1", "Carré"], ["16:9", "Paysage"]] as const).map(([k, l]) => (
              <button key={k} className={a.format === k ? "on" : ""} onClick={() => setA({ ...a, format: k })}>{l}</button>
            ))}
          </div>
        )}
        {changed && <button className="link-btn pe-reset" onClick={() => setA(ZERO)}>Tout réinitialiser</button>}
      </div>
    </div>,
    document.body,
  );
}
