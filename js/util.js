// Small helpers shared by the views.

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Shrink a photo from the camera to a sensible size before storing it,
// so the phone's storage doesn't fill up with 5 MB images.
export function resizeImage(file, maxSide = 1200, quality = 0.82) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * scale);
      const h = Math.round(img.naturalHeight * scale);
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      URL.revokeObjectURL(url);
      canvas.toBlob(b => b ? resolve(b) : reject(new Error('Could not read photo')), 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read photo')); };
    img.src = url;
  });
}

// Photos are stored as plain bytes ({ type, data }) rather than as a Blob.
// On iPhone, re-saving a record whose Blob came out of the database can make
// Safari delete the photo's underlying file, leaving a broken image. Plain
// bytes are copied into the record itself, so they can't go missing.
// Older kits still hold a Blob; it's converted the next time the kit is saved.
export async function photoToStore(p) {
  if (!p) return null;
  if (p.data) return p; // already stored as bytes
  try {
    const data = p.arrayBuffer ? await p.arrayBuffer() : await new Response(p).arrayBuffer();
    return data.byteLength ? { type: p.type || 'image/jpeg', data } : null;
  } catch {
    return null; // photo was already broken; don't save a broken one again
  }
}

// Object URLs for photos shown on the current page; released when the page changes.
let liveUrls = [];
export function photoUrl(photo) {
  if (!photo) return '';
  const blob = photo.data ? new Blob([photo.data], { type: photo.type || 'image/jpeg' }) : photo;
  const u = URL.createObjectURL(blob);
  liveUrls.push(u);
  return u;
}
export function releasePhotoUrls() {
  liveUrls.forEach(u => URL.revokeObjectURL(u));
  liveUrls = [];
}

// Build log photos: a full-size copy aimed at about 300 KB and a small
// thumbnail for the log page, both as plain bytes ({ type, data }).
const loadImage = file => new Promise((resolve, reject) => {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
  img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read photo')); };
  img.src = url;
});
const toJpeg = (img, maxSide, quality) => new Promise((resolve, reject) => {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  canvas.toBlob(b => {
    canvas.width = canvas.height = 0; // free the memory straight away (iPhone is strict)
    b ? resolve(b) : reject(new Error('Could not read photo'));
  }, 'image/jpeg', quality);
});
export const PHOTO_TARGET = 300 * 1024;
export async function shrinkLogPhoto(file) {
  const img = await loadImage(file);
  // Try a good size first and step down until it's near the target.
  let full;
  for (const [side, q] of [[1600, 0.8], [1600, 0.7], [1400, 0.68], [1200, 0.65], [1000, 0.62]]) {
    full = await toJpeg(img, side, q);
    if (full.size <= PHOTO_TARGET * 1.15) break;
  }
  const thumb = await toJpeg(img, 360, 0.7);
  return {
    full: { type: 'image/jpeg', data: await full.arrayBuffer() },
    thumb: { type: 'image/jpeg', data: await thumb.arrayBuffer() },
  };
}
