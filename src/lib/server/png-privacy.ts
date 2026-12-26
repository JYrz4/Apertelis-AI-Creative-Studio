import { crc32 } from "node:zlib";

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
// Keep original pixel/alpha, indexed palette, animation data and standard
// numeric colour metadata. Text, EXIF/XMP, ICC profiles and arbitrary private
// ancillary chunks never enter the shareable copy. No image re-encoding.
const keep = new Set(["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "sBIT", "gAMA", "cHRM", "sRGB", "pHYs", "cICP", "mDCv", "cLLi", "acTL", "fcTL", "fdAT"]);
const fixedSize: Record<string, number> = {
  IHDR: 13, IEND: 0, gAMA: 4, cHRM: 32, sRGB: 1, pHYs: 9, cICP: 4,
  mDCv: 24, cLLi: 8, acTL: 8, fcTL: 26,
};

export function shareablePng(input: Uint8Array): Buffer {
  const png = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const invalid = (): never => { throw new Error("Invalid or unsupported PNG"); };
  if (png.length < 20 || !png.subarray(0, 8).equals(signature)) invalid();
  const chunks = [png.subarray(0, 8)];
  let offset = 8;
  let idat = false;
  let first = true;
  while (offset + 12 <= png.length) {
    const size = png.readUInt32BE(offset);
    const end = offset + size + 12;
    if (size > 0x7fffffff || end > png.length) invalid();
    const kind = png.toString("latin1", offset + 4, offset + 8);
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(kind) || (first && kind !== "IHDR") || (!first && kind === "IHDR")) invalid();
    if (Object.hasOwn(fixedSize, kind) && fixedSize[kind] !== size) invalid();
    if (kind === "PLTE" && (size === 0 || size > 768 || size % 3 !== 0)) invalid();
    if (kind === "tRNS" && (size === 0 || size > 256)) invalid();
    if (kind === "sBIT" && (size === 0 || size > 4)) invalid();
    if (kind === "fdAT" && size < 4) invalid();
    const expected = png.readUInt32BE(end - 4);
    if (crc32(png.subarray(offset + 4, end - 4)) !== expected) invalid();
    if (keep.has(kind)) chunks.push(png.subarray(offset, end));
    else if (/^[A-Z]/.test(kind)) invalid(); // never discard unknown critical pixel data
    if (kind === "IDAT") idat = true;
    if (kind === "IEND") {
      if (!idat) invalid();
      // Do not preserve anything appended after the PNG datastream.
      return Buffer.concat(chunks);
    }
    first = false;
    offset = end;
  }
  return invalid();
}
