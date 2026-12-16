/* Optional image handling through "sharp": checks uploads, removes camera data, makes smaller copies on demand. */
export const DEFAULT_WIDTHS = [320, 640, 960, 1280, 1920];
const MAX_PIXELS = 50e6;

let loading;
export const loadSharp = () => (loading ??= import('sharp').then((m) => m.default).catch(() => null));

export async function createImages(option) {
  if (option === false) return null;
  const sharp = await loadSharp();
  if (!sharp) {
    if (option) throw new Error('images needs the "sharp" package: npm install sharp');
    return null;
  }
  const widths = [...(option?.widths ?? DEFAULT_WIDTHS)].sort((a, b) => a - b);
  const open = (buf, opts = {}) => sharp(buf, { limitInputPixels: MAX_PIXELS, failOn: 'error', ...opts });
  // Written in the picture's own format; camera data is not carried over.
  const save = async (img, ext) => {
    const out = ext === 'png' ? img.png() : ext === 'webp' ? img.webp({ quality: 85 }) : img.jpeg({ quality: 90, mozjpeg: true });
    const buffer = await out.toBuffer();
    const info = await sharp(buffer).metadata();
    return { buffer, width: info.width, height: info.height };
  };
  return {
    widths,
    /** Reads the picture (so broken files are refused) and cleans JPEGs. Returns { buffer, width, height }. */
    async inspect(buf, ext) {
      let info;
      try {
        info = await open(buf).metadata();
      } catch {
        throw new Error('This image could not be read, or is too large');
      }
      if (!info.width || !info.height || info.width * info.height > MAX_PIXELS)
        throw new Error('This image could not be read, or is too large');
      let buffer = buf;
      if (ext === 'jpg') {
        // Applies the camera's rotation, then drops location and other camera data.
        try {
          buffer = await open(buf).rotate().jpeg({ quality: 92, mozjpeg: true }).toBuffer();
        } catch {
          throw new Error('This image could not be read');
        }
        const next = await sharp(buffer).metadata();
        return { buffer, width: next.width, height: next.height };
      }
      return { buffer, width: info.width, height: info.height };
    },
    /** A smaller copy in the same format, for "Resize" in the media library. */
    async resize(buf, width, ext) {
      return save(open(buf).resize({ width, withoutEnlargement: true }), ext);
    },
    /**
     * Turned (0, 90, 180 or 270 degrees clockwise), mirrored left to right, then cropped to { left, top, width, height }
     * measured on the turned picture: "Crop and rotate" in the media library. Same format out.
     */
    async edit(buf, { rotate = 0, flip = false, crop = null }, ext) {
      let img = open(buf).rotate(rotate);
      if (flip) img = img.flop();
      // Cropping happens on the turned picture, so it is done in a second pass (sharp would crop first otherwise).
      if (crop) img = open(await img.png({ compressionLevel: 0 }).toBuffer()).extract(crop);
      return save(img, ext);
    },
    async variant(buf, width) {
      return open(buf).resize({ width, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    },
  };
}
