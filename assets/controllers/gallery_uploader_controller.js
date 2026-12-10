import { Controller } from "@hotwired/stimulus";

/**
 * Upload controller for the Project:ImageGallery's compact upload strip.
 *
 * A drag-and-drop dropzone that also opens the file picker on click and
 * accepts MULTIPLE images at once. Files upload IMMEDIATELY on drop/pick
 * (no confirm step): each file gets a progress row (spinner → check / error)
 * in the queue island, POSTed one at a time to the existing
 * `project_upload_file` route. Per successful file a bubbling
 * `gallery-uploader:uploaded` event carries `{ asset: { url, path, id } }` —
 * the parent image-gallery controller refreshes the Live grid and pulses the
 * new thumbnail, which is the user-facing "it landed in THIS folder" feedback.
 * Successful rows dissolve shortly after (the grid shows the real thumbnail
 * by then); failed rows stay dismissable with the reason. A toast summarises
 * each drained batch.
 *
 * Live Components have no built-in way to stream a File through a LiveProp,
 * so we post directly via fetch(). The hidden CSRF `_token` and the current
 * `directoryId` fields live in the same <form> OUTSIDE the data-live-ignore
 * island and are read fresh for every request — the Live re-render keeps the
 * folder field pointing at the currently open folder. The queue rows live
 * INSIDE data-live-ignore so the per-file grid refreshes can never wipe an
 * in-flight batch.
 *
 * Ctrl+V / ⌘V (feedback K27): a picture on the clipboard (a screenshot, an
 * image copied in a browser or a file copied in Finder) goes through the very
 * same `addFiles` path as a drop. One `paste` listener on the document per
 * instance, but only the VISIBLE instance acts — the one whose modal is open,
 * or the standalone gallery page while no modal is open — so a
 * hidden gallery modal never swallows a paste meant for something else. A
 * paste into a text field (input / textarea / contenteditable) and a paste
 * without a picture are left alone. Clipboard pictures carry generic names
 * („image.png“), so those are renamed `Vlozeny-obrazek-YYYY-MM-DD-HHMMSS.<ext>`
 * — the gallery tile shows the name; a real file name is kept.
 */
export default class extends Controller {
    static targets = ["input", "dropzone", "queue"];

    static values = {
        url: String,
        // Must match the server constraint exactly, or a file could pass here
        // and still be rejected on upload. Symfony's `maxSize: '10m'` is
        // DECIMAL (10 * 1000 * 1000), not 10 MiB.
        maxSize: { type: Number, default: 10 * 1000 * 1000 },
    };

    connect() {
        // Upload queue. Each entry: { id, file, url (objectURL|null),
        // status: 'queued'|'uploading'|'done'|'error', message }.
        this.queue = [];
        this.seq = 0;
        this._processing = false;
        this._batchSuccess = 0;
        this._onPaste = (event) => this.paste(event);
        document.addEventListener("paste", this._onPaste);
    }

    disconnect() {
        document.removeEventListener("paste", this._onPaste);
        this.queue.forEach((item) => item.url && URL.revokeObjectURL(item.url));
        this.queue = [];
    }

    // --- picking files -----------------------------------------------------

    browse() {
        this.inputTarget.click();
    }

    keydown(event) {
        if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            this.browse();
        }
    }

    dragOver(event) {
        event.preventDefault();
        this.dropzoneTarget.classList.add("gallery-dropzone--over");
    }

    dragLeave(event) {
        event.preventDefault();
        this.dropzoneTarget.classList.remove("gallery-dropzone--over");
    }

    drop(event) {
        event.preventDefault();
        this.dropzoneTarget.classList.remove("gallery-dropzone--over");
        this.addFiles(event.dataTransfer ? event.dataTransfer.files : []);
    }

    filesChosen(event) {
        this.addFiles(event.target.files);
    }

    // --- pasting (Ctrl+V / ⌘V) ---------------------------------------------

    paste(event) {
        if (event.defaultPrevented || !this.isActiveForPaste() || isTextTarget(event.target)) {
            return;
        }
        const files = clipboardImages(event.clipboardData);
        if (files.length === 0) {
            return;
        }
        event.preventDefault();
        const stamp = pasteStamp(new Date());
        this.addFiles(files.map((file, index) => renamePasted(file, stamp, index, files.length)));
    }

    /** Only the gallery the user is looking at takes a paste: inside a modal
     *  that modal must be open (whatever else is open under it); standalone, no modal or dialog may be
     *  open over the page and the gallery must be rendered at all. */
    isActiveForPaste() {
        const own = this.element.closest(".modal");
        if (own) {
            return own.classList.contains("show");
        }
        return !document.querySelector(".modal.show, dialog[open]") && this.element.getClientRects().length > 0;
    }

    addFiles(fileList) {
        const files = Array.from(fileList || []);
        if (files.length === 0) {
            return;
        }

        for (const file of files) {
            if (!file.type.startsWith("image/")) {
                this.queue.push({ id: ++this.seq, file, url: null, status: "error", message: "Není obrázek" });
            } else if (file.size > this.maxSizeValue) {
                const limitMb = Math.round(this.maxSizeValue / (1000 * 1000));
                this.queue.push({ id: ++this.seq, file, url: null, status: "error", message: `Větší než ${limitMb} MB` });
            } else {
                this.queue.push({ id: ++this.seq, file, url: URL.createObjectURL(file), status: "queued" });
            }
        }

        // Let the same file be re-picked later (change only fires on a new value).
        this.inputTarget.value = "";
        this.render();
        this.process();
    }

    removeFile(event) {
        const id = event.params.id;
        const idx = this.queue.findIndex((i) => i.id === id);
        if (idx === -1) {
            return;
        }
        const [item] = this.queue.splice(idx, 1);
        if (item.url) {
            URL.revokeObjectURL(item.url);
        }
        this.render();
    }

    // --- uploading ---------------------------------------------------------

    /** Sequential worker: uploads queued files one at a time; new drops while
     *  a batch runs simply extend the queue the running loop drains. */
    async process() {
        if (this._processing) {
            return;
        }
        this._processing = true;

        let item;
        while ((item = this.queue.find((i) => i.status === "queued"))) {
            item.status = "uploading";
            this.render();

            try {
                const asset = await this.uploadOne(item.file);
                item.status = "done";
                this._batchSuccess++;

                this.dispatch("uploaded", {
                    detail: { asset },
                    bubbles: true,
                });

                // The grid refresh triggered by the event shows the real
                // thumbnail highlighted — dissolve the ✓ row shortly after.
                const doneId = item.id;
                setTimeout(() => this.dropItem(doneId), 2500);
            } catch (error) {
                item.status = "error";
                item.message = error.message || "Nahrání selhalo";
            }
            this.render();
        }

        this._processing = false;

        if (this._batchSuccess > 0) {
            this.showToast(this._batchSuccess);
            this._batchSuccess = 0;
        }
    }

    dropItem(id) {
        const idx = this.queue.findIndex((i) => i.id === id);
        if (idx === -1) {
            return;
        }
        const [item] = this.queue.splice(idx, 1);
        if (item.url) {
            URL.revokeObjectURL(item.url);
        }
        this.render();
    }

    async uploadOne(file) {
        const formData = new FormData();
        const token = this.element.querySelector('input[name="upload_project_file_form[_token]"]');
        const directoryId = this.element.querySelector('input[name="directoryId"]');
        if (token) {
            formData.append("upload_project_file_form[_token]", token.value);
        }
        if (directoryId) {
            formData.append("directoryId", directoryId.value);
        }
        formData.append("upload_project_file_form[file]", file);

        const response = await fetch(this.urlValue, {
            method: "POST",
            body: formData,
            headers: { Accept: "application/json" },
        });

        let data = {};
        try {
            data = await response.json();
        } catch (error) {
            // Non-JSON body (e.g. a 413 from the web server) — fall through.
        }

        if (!response.ok || !data.filePath) {
            throw new Error(data.error || "Nahrání selhalo");
        }

        return { url: data.filePath, path: data.storagePath, id: data.id || null };
    }

    // --- rendering ---------------------------------------------------------

    render() {
        if (!this.hasQueueTarget) {
            return;
        }
        this.queueTarget.innerHTML = "";
        for (const item of this.queue) {
            this.queueTarget.appendChild(this.renderItem(item));
        }
    }

    renderItem(item) {
        const row = document.createElement("div");
        row.className = "gallery-upload-item d-flex align-items-center gap-2 border rounded p-2";

        const thumb = item.url
            ? '<img src="' + item.url + '" alt="" class="gallery-upload-item__thumb">'
            : '<span class="gallery-upload-item__thumb gallery-upload-item__thumb--ph"><span class="i i-image-off s18" aria-hidden="true"></span></span>';

        row.innerHTML =
            thumb +
            '<div class="flex-grow-1 min-w-0">' +
            '<div class="text-truncate small">' + this.escape(item.file.name) + "</div>" +
            '<div class="small ' + this.msgClass(item.status) + '">' + this.escape(this.msgText(item)) + "</div>" +
            "</div>" +
            '<span class="gallery-upload-item__icon">' + this.iconHtml(item.status) + "</span>";

        // A dismiss control, hidden only while that row is uploading.
        if (item.status !== "uploading") {
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "btn btn-sm btn-link text-muted p-0 ms-1";
            remove.title = "Odebrat";
            remove.setAttribute("aria-label", "Odebrat");
            remove.innerHTML = '<span class="i i-x s16" aria-hidden="true"></span>';
            remove.dataset.action = "gallery-uploader#removeFile";
            remove.dataset.galleryUploaderIdParam = String(item.id);
            row.appendChild(remove);
        }

        return row;
    }

    iconHtml(status) {
        if (status === "uploading") {
            return '<span class="spinner-border spinner-border-sm text-muted" role="status"></span>';
        }
        if (status === "done") {
            return '<span class="i i-check-circle s18 text-success" aria-hidden="true"></span>';
        }
        if (status === "error") {
            return '<span class="i i-alert-circle s18 text-danger" aria-hidden="true"></span>';
        }
        return '<span class="i i-image s18 text-muted" aria-hidden="true"></span>';
    }

    msgClass(status) {
        if (status === "done") return "text-success";
        if (status === "error") return "text-danger";
        return "text-muted";
    }

    msgText(item) {
        if (item.status === "uploading") return "Nahrávám…";
        if (item.status === "done") return "Nahráno";
        if (item.status === "error") return item.message || "Chyba";
        return this.formatSize(item.file.size);
    }

    formatSize(bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " kB";
        return (bytes / (1024 * 1024)).toFixed(1) + " MB";
    }

    // --- feedback ----------------------------------------------------------

    showToast(count) {
        let container = document.getElementById("gallery-toast-container");
        if (!container) {
            container = document.createElement("div");
            container.id = "gallery-toast-container";
            container.className = "gallery-toast-container";
            document.body.appendChild(container);
        }

        const toast = document.createElement("div");
        toast.className = "gallery-toast";
        toast.innerHTML = '<span class="i i-check-circle s18" aria-hidden="true"></span>' + this.escape(this.uploadedMessage(count));
        container.appendChild(toast);

        requestAnimationFrame(() => toast.classList.add("gallery-toast--show"));
        setTimeout(() => {
            toast.classList.remove("gallery-toast--show");
            setTimeout(() => toast.remove(), 300);
        }, 3200);
    }

    uploadedMessage(count) {
        if (count === 1) {
            return "Obrázek byl nahrán";
        }
        if (count >= 2 && count <= 4) {
            return count + " obrázky byly nahrány";
        }
        return count + " obrázků bylo nahráno";
    }

    escape(text) {
        const div = document.createElement("div");
        div.textContent = text;
        return div.innerHTML;
    }
}

function isTextTarget(target) {
    return Boolean(target && target.closest && target.closest('input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]'));
}

/** The pictures on the clipboard: `files` where the browser fills it, else
 *  the file items (some browsers leave `files` empty for a screenshot).
 *  Non-picture files are left out: a pasted PDF is not an upload attempt. */
function clipboardImages(data) {
    if (!data) {
        return [];
    }
    let files = Array.from(data.files || []);
    if (files.length === 0) {
        files = Array.from(data.items || [])
            .filter((item) => item.kind === "file")
            .map((item) => item.getAsFile())
            .filter(Boolean);
    }
    return files.filter((file) => (file.type || "").startsWith("image/"));
}

const EXTENSIONS = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/svg+xml": "svg",
    "image/heic": "heic",
    "image/heif": "heif",
    "image/avif": "avif",
    "image/bmp": "bmp",
    "image/tiff": "tiff",
};

function pasteStamp(date) {
    const pad = (n) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

/** A name the browser makes up for clipboard bytes („image.png“, „blob“…)
 *  rather than a real file's name (a file copied in Finder keeps its own). */
const GENERIC_NAME = /^(?:image|blob|untitled|clipboard|paste|pasted image|obr[aá]zek)?(?:\s*\(?\d*\)?)?(?:\.[a-z0-9]{2,5})?$/i;

/** `Vlozeny-obrazek-2026-12-10-143205.png`; several pictures of one paste get
 *  `-2`, `-3`… The extension follows the MIME type (the server normalises
 *  the bytes anyway), falling back to the original name's, then `png`. */
function renamePasted(file, stamp, index, count) {
    if (!GENERIC_NAME.test((file.name || "").trim())) {
        return file;
    }
    const fromName = /\.([a-z0-9]{2,5})$/i.exec(file.name || "");
    const ext = EXTENSIONS[file.type] || (fromName ? fromName[1].toLowerCase() : "png");
    const suffix = count > 1 && index > 0 ? `-${index + 1}` : "";
    return new File([file], `Vlozeny-obrazek-${stamp}${suffix}.${ext}`, { type: file.type, lastModified: file.lastModified || Date.now() });
}
