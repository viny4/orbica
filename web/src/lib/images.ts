// Real images for Orbica's entities, with attribution.
//
// Order of preference:
//   1. the image we already store for the entity (Launch Library 2 / our own
//      enrichment): rockets, launches, satellites, agency logos;
//   2. the lead image of the entity's Wikipedia article (by URL or exact
//      title), with author and licence read from Wikimedia Commons;
//   3. nothing: callers render no image rather than a stock or unrelated one.
//
// Server-side only (uses the Next fetch cache; lookups are cached for a day).

export interface ResolvedImage {
  src: string;
  /** Larger version for hero use, when known. */
  full?: string;
  width?: number;
  height?: number;
  /** e.g. "NASA / Bill Ingalls" or "Launch Library 2". */
  credit: string | null;
  /** e.g. "Public domain", "CC BY-SA 4.0". */
  license: string | null;
  /** Page describing the image (Commons file page, source page). */
  sourceUrl: string | null;
}

const DAY = 86_400;
const UA = { "User-Agent": "Orbica/1.0 (https://orbica.space)", Accept: "application/json" };

/** "https://en.wikipedia.org/wiki/Hubble_Space_Telescope" → "Hubble_Space_Telescope". */
export function wikiTitle(urlOrTitle: string): string | null {
  const m = urlOrTitle.match(/wikipedia\.org\/wiki\/([^?#]+)/);
  const t = m ? decodeURIComponent(m[1]) : urlOrTitle;
  return t.trim() ? t.trim().replace(/ /g, "_") : null;
}

const stripHtml = (s: string | undefined) => (s ? s.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim() : null);

/** Author + licence of a Commons file (from its upload URL). */
async function commonsMeta(fileUrl: string): Promise<{ credit: string | null; license: string | null; page: string | null }> {
  const name = decodeURIComponent(fileUrl.split("/").pop() || "").replace(/^\d+px-/, "");
  if (!name) return { credit: null, license: null, page: null };
  try {
    const r = await fetch(
      `https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=extmetadata&titles=File:${encodeURIComponent(name)}&origin=*`,
      { headers: UA, next: { revalidate: 7 * DAY } } as RequestInit,
    );
    if (!r.ok) throw new Error();
    const j = await r.json();
    const page: any = Object.values(j?.query?.pages ?? {})[0];
    const md = page?.imageinfo?.[0]?.extmetadata ?? {};
    return {
      credit: stripHtml(md.Artist?.value)?.slice(0, 120) ?? null,
      license: stripHtml(md.LicenseShortName?.value) ?? null,
      page: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name)}`,
    };
  } catch {
    return { credit: null, license: null, page: null };
  }
}

/** Lead image of an English Wikipedia article, or null. */
export async function wikipediaImage(urlOrTitle: string | null | undefined): Promise<ResolvedImage | null> {
  if (!urlOrTitle) return null;
  const title = wikiTitle(urlOrTitle);
  if (!title) return null;
  try {
    const r = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title)}?redirect=true`, {
      headers: UA,
      next: { revalidate: DAY },
    } as RequestInit);
    if (!r.ok) return null;
    const j = await r.json();
    if (j?.type === "disambiguation") return null;
    const orig = j?.originalimage;
    const thumb = j?.thumbnail;
    if (!orig?.source && !thumb?.source) return null;
    // SVG logos/diagrams make poor hero photos; skip them here.
    if (/\.svg/i.test(orig?.source ?? "")) return null;
    const meta = await commonsMeta(orig?.source ?? thumb.source);
    return {
      src: thumb?.source ?? orig.source,
      full: orig?.source,
      width: orig?.width,
      height: orig?.height,
      credit: meta.credit ?? "Wikimedia Commons",
      license: meta.license,
      sourceUrl: meta.page ?? j?.content_urls?.desktop?.page ?? null,
    };
  } catch {
    return null;
  }
}

/** Best image for an entity: stored image first, then Wikipedia. */
export async function resolveImage(opts: {
  stored?: string | null;
  storedCredit?: string | null;
  wikipedia?: string | null;
}): Promise<ResolvedImage | null> {
  if (opts.stored && /^https?:\/\//.test(opts.stored)) {
    return { src: opts.stored, full: opts.stored, credit: opts.storedCredit ?? "Launch Library 2", license: null, sourceUrl: null };
  }
  return wikipediaImage(opts.wikipedia);
}
