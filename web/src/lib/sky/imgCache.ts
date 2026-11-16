/** A public-archive photo URL served through Orbica's edge cache (app/sky/img). */
export const viaCache = (url: string) => `/sky/img?u=${encodeURIComponent(url)}`;
