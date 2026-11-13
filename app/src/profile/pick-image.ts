import { MAX_IMAGE_PIXELS, checkImageFile, readImageSize, sniffImageType } from "../chat/image-file";

export type PickError = "type" | "size" | "pixels" | "decode";
export type Decoder = (f: Blob) => Promise<ImageBitmap>;

const decodeFile: Decoder = (f) => createImageBitmap(f, { imageOrientation: "from-image" });

/**
 * Checks a picked file (name-derived type, size, the bytes' real type, the pixel count from the header) and only
 * then decodes it, so a huge image never reaches `createImageBitmap`. A GIF decodes to its first frame.
 */
export async function pickImage(file: File, decode: Decoder = decodeFile): Promise<{ bitmap: ImageBitmap } | { error: PickError }> {
  const refused = checkImageFile(file);
  if (refused) return { error: refused };
  const type = await sniffImageType(file);
  if (!type) return { error: "type" };
  const size = await readImageSize(file, type);
  if (!size) return { error: "decode" };
  if (size.width * size.height > MAX_IMAGE_PIXELS) return { error: "pixels" };
  try {
    return { bitmap: await decode(file) };
  } catch {
    return { error: "decode" };
  }
}
