/** Date de prise de vue (EXIF DateTimeOriginal) d'une photo JPEG, ou null. Ne lit que le début du fichier. */
export async function exifDate(file: Blob): Promise<string | null> {
  try {
    const buf = new DataView(await file.slice(0, 196608).arrayBuffer());
    if (buf.getUint16(0) !== 0xffd8) return null;
    let o = 2;
    while (o + 4 < buf.byteLength) {
      const marker = buf.getUint16(o), len = buf.getUint16(o + 2);
      if (marker === 0xffe1 && buf.getUint32(o + 4) === 0x45786966) return readTiff(buf, o + 10);
      if ((marker & 0xff00) !== 0xff00) return null;
      o += 2 + len;
    }
  } catch { /* fichier illisible */ }
  return null;
}
function readTiff(v: DataView, t: number): string | null {
  const le = v.getUint16(t) === 0x4949;
  const u16 = (p: number) => v.getUint16(p, le), u32 = (p: number) => v.getUint32(p, le);
  const tag = (ifd: number, id: number): number | null => {
    const n = u16(ifd);
    for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === id) return e; }
    return null;
  };
  const ifd0 = t + u32(t + 4);
  const ptr = tag(ifd0, 0x8769);
  const read = (e: number | null) => {
    if (e == null) return null;
    const s = Array.from({ length: 19 }, (_, i) => String.fromCharCode(v.getUint8(t + u32(e + 8) + i))).join("");
    const m = s.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/);
    return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : null;
  };
  return (ptr != null ? read(tag(t + u32(ptr + 8), 0x9003)) : null) ?? read(tag(ifd0, 0x0132));
}
