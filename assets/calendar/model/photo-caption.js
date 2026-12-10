// A starting caption for a week photo from its file name (feedback K11; every path that puts a photo on a week, K18).
//
// Pure. `captionFromFileName(name, max)` returns a human caption or `null`:
//   - the extension goes, `_` / `-` runs become spaces, Unicode is NFC (macOS hands out NFD names);
//   - a leading ordering prefix (`01 `, `01_`, `01-`, `1. `, `1) `) goes — bulk upload orders by name;
//   - camera / generated names give `null`: `IMG_1234`, `DSC01234`, `PXL_2024…`, `VID_…`,
//     `Screenshot…`, `Snímek obrazovky…`, `WhatsApp Image…`, uuids, hex hashes, and anything
//     left with fewer than three letters (pure digits, dates);
//   - a generic word is a caption like any other: `Foto.jpg` → „Foto“, `Obrázek 1.png` →
//     „Obrázek 1“, `image (3).png` → „image (3)“ — the user's rule is „the file name without its
//     extension“, only camera-style names are skipped (K18);
//   - the result is cut to `max` characters (the caption cap, `CAPTION_MAX`), at a word boundary when one is near.
// The caller uses it only when the week has no caption yet and the picture carries no embedded one.

/**
 * The longest caption of a week photo, in characters — ONE number for every surface (step 5's
 * popover, the step-4 page panel, „Fotky a popisky“) and the server (`CalendarContentRules::
 * CAPTION_MAX`, the backfill command, the MCP tool). 500 since feedback K33 (was 80); a long one is
 * fitted into the caption box by `render/caption.js`.
 */
export const CAPTION_MAX = 500;

/**
 * A caption as it is stored: line breaks kept (`\r\n` → `\n`, K33), tabs and spaces before a line
 * break dropped, trimmed, at most `CAPTION_MAX` characters. `''` = no caption.
 */
export function cleanCaption(text) {
    return String(text || '')
        .replace(/\r\n?/g, '\n')
        .replace(/\t/g, ' ')
        .replace(/[ ]+\n/g, '\n')
        .trim()
        .slice(0, CAPTION_MAX)
        .trimEnd();
}

const GENERATED = [
    // camera and phone files: a short prefix followed by digits
    /^(img|dsc[nf]?|dscf|pxl|vid|mvimg|pano|dji|gopr|gp|sam|imag|pict?|p|_?mg|cimg|wp|hpim|sdc|kif|r)[\s_-]?\d/i,
    /^(screenshot|screen shot|snímek obrazovky|snimek obrazovky|bildschirmfoto|capture d.écran)/i,
    /^(whatsapp|signal|telegram|messenger|fb_img|received_|unnamed)([\s_-]|\d|$)/i,
];
const UUID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
const HEX = /^[0-9a-f]{12,}$/i;

export function captionFromFileName(name, max = CAPTION_MAX) {
    if (typeof name !== 'string') return null;
    let stem = name.normalize('NFC').split(/[\\/]/).pop().trim();
    stem = stem.replace(/\.[a-z0-9]{1,5}$/i, '').trim();
    // ordering prefix: 1–3 digits, then a separator (or a dot / bracket and a space)
    stem = stem.replace(/^\d{1,3}(?:[._)-]\s*|\s+)(?=\S)/, '');
    if (!stem || UUID.test(stem) || HEX.test(stem)) return null;
    if (GENERATED.some((re) => re.test(stem))) return null;
    const text = stem.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if ((text.match(/\p{L}/gu) || []).length < 3) return null;
    if (text.length <= max) return text;
    // too long: cut at the last word boundary that keeps most of it
    const cut = text.slice(0, max + 1).lastIndexOf(' ');
    return (cut >= max * 0.6 ? text.slice(0, cut) : text.slice(0, max)).trim();
}
