/** Mobile-only presentation budgets. Do not downgrade the actual car textures. */
export const MOBILE_GALLERY_RESIDENT_LIMIT = 3;

export function mobileCanvasPlan({ width, height, devicePixelRatio = 1, eco = false, detail = false }) {
  const maxRatio = eco ? (detail ? 1.30 : 1.15) : detail ? 1.45 : 1.20;
  const maxPixels = eco ? (detail ? 620_000 : 420_000) : detail ? 720_000 : 480_000;
  const w = Math.max(1, width), h = Math.max(1, height);
  const ratio = Math.min(Math.max(1, devicePixelRatio || 1), maxRatio, Math.sqrt(maxPixels / (w * h)));
  return { pixelRatio: Math.round(ratio * 100) / 100, pixelBudget: maxPixels, maxRatio };
}

/** Return oldest unprotected Gallery GLBs first; never evict a visible focus. */
export function mobileEvictionOrder(indices, lastUsed, protectedIndices, limit = MOBILE_GALLERY_RESIDENT_LIMIT) {
  const candidates = indices.filter(i => !protectedIndices.has(i));
  candidates.sort((a, b) => (lastUsed.get(a) ?? 0) - (lastUsed.get(b) ?? 0));
  return candidates.slice(0, Math.max(0, indices.length - limit));
}
