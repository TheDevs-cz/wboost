// Which files a photo may be, in the browser (feedback K32 side finding). The server takes JPG, PNG,
// WebP and what phones send instead — HEIC / HEIF / AVIF — and stores those as JPEG
// (`CalendarAssetUploader::PHOTO_MIME_TYPES`, `NormalizeImageFormat`); the browser used to refuse
// them before the upload. Chrome does not know HEIC and hands over an empty `file.type`: then the
// extension decides. Used by every place that uploads a photo (step 5, the content photo field, the
// empty photo box, the warning's „Vyměnit fotku“).

const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence', 'image/avif'];
const PHOTO_EXTENSIONS = /\.(jpe?g|png|webp|heic|heif|avif)$/i;

/** `accept` of a photo's file input. */
export const PHOTO_ACCEPT = [...PHOTO_TYPES, '.heic', '.heif', '.avif'].join(',');

/** The toast for a file that is not a photo. */
export const PHOTO_FORMAT_MESSAGE = 'Fotka musí být JPG, PNG, WebP nebo HEIC.';

export function isPhotoFile(file) {
    if (!file) return false;
    const type = String(file.type || '').toLowerCase();
    return type ? PHOTO_TYPES.includes(type) : PHOTO_EXTENSIONS.test(String(file.name || ''));
}
