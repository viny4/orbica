/**
 * Brand colours for code that can't read CSS variables: SVG attributes,
 * canvas gradients and three.js materials. Mirrors the @theme tokens in
 * app/globals.css — change both together.
 *
 * Categorical data colours (orbit bands, constellations, spacecraft hulls)
 * live with their components and are deliberately not brand colours.
 */
export const PALETTE = {
  /** Page background, a step deeper than the card navy. */
  void: "#05080d",
  /** Card / panel navy. */
  navy: "#0b1119",
  /** Warm cream — primary text and hairlines. */
  cream: "#f2f5f8",
  /** Brand highlight: selected objects, live markers, the key data point. */
  coral: "#7cc4ff",
  /** Cool secondary: supporting data, secondary orbits and gradients. */
  steel: "#8a94a3",
  /** Muted marker for "everything else" next to a coral highlight. */
  muted: "#5b6573",
} as const;

/** `rgb(r g b / a)` for one of the palette colours, for SVG strokes and fills. */
export function rgba(hex: string, alpha: number): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255} / ${alpha})`;
}
