import Link from "next/link";
import { OrbicaMark } from "@/components/OrbicaMark";

// Site-wide footer: the full map of the product (so every section is two
// clicks from anywhere) and credit to the open data sources Orbica is built on.
// Several of those sources ask for attribution as a condition of use.

const COLUMNS: { title: string; links: [string, string][] }[] = [
  {
    title: "Live",
    links: [
      ["ISS tracker", "/iss"],
      ["Satellite tracker", "/track"],
      ["Upcoming launches", "/upcoming"],
      ["Space intelligence", "/intel"],
    ],
  },
  {
    title: "Encyclopedia",
    links: [
      ["Rockets", "/rockets"],
      ["Satellites", "/satellites"],
      ["Constellations", "/constellations"],
      ["Agencies", "/agencies"],
      ["Compare vehicles", "/compare"],
    ],
  },
  {
    title: "Archive",
    links: [
      ["Timeline", "/timeline"],
      ["On this day", "/on-this-day"],
      ["Launch failures", "/failures"],
      ["Search", "/search"],
    ],
  },
];

const SOURCES: [string, string][] = [
  ["Launch Library 2", "https://thespacedevs.com/llapi"],
  ["CelesTrak", "https://celestrak.org"],
  ["Spaceflight News API", "https://spaceflightnewsapi.net"],
  ["Space-Track", "https://www.space-track.org"],
  ["UCS Satellite Database", "https://www.ucs.org/resources/satellite-database"],
  ["ESA DISCOS", "https://discosweb.esoc.esa.int"],
  ["Wikipedia & Wikidata", "https://www.wikidata.org"],
  ["NOAA SWPC", "https://www.swpc.noaa.gov"],
];

// Who made Orbica. Set COFFEE to a Buy Me a Coffee / Ko-fi link to show the
// support button.
const MAKER = { name: "Vinay", site: "https://vinay-engineer.me/" };
const PROFILES: [string, string][] = [
  ["LinkedIn", "https://www.linkedin.com/in/vinjr"],
  ["GitHub", "https://github.com/viny4"],
];
// Ko-fi page: https://ko-fi.com/vinjr (turn on once PayPal is connected)
const COFFEE: string | null = null;

export default function SiteFooter() {
  return (
    <footer className="relative mt-24 border-t border-line bg-void">
      <div className="shell grid gap-12 py-16 md:grid-cols-[1.3fr_repeat(3,1fr)]">
        <div className="max-w-sm">
          <Link href="/" className="inline-flex items-center gap-3 text-ink" aria-label="Orbica home">
            <OrbicaMark className="h-6 w-6 text-accent" />
            <span className="text-[13px] font-semibold uppercase tracking-[0.32em]">Orbica</span>
          </Link>
          <p className="mt-5 text-sm leading-relaxed text-ink-3">
            An open record of every rocket and satellite launched since 1957 — with live orbits
            propagated from the latest public element sets.
          </p>
        </div>
        {COLUMNS.map((col) => (
          <nav key={col.title} aria-label={col.title}>
            <h2 className="font-mono text-[10px] uppercase tracking-[0.28em] text-ink-4">{col.title}</h2>
            <ul className="mt-4 space-y-2.5">
              {col.links.map(([label, href]) => (
                <li key={href}>
                  <Link href={href} className="text-sm text-ink-2 transition-colors hover:text-accent">
                    {label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-line">
        <div className="shell flex flex-col gap-4 py-6 md:flex-row md:items-center md:justify-between">
          <p className="text-sm text-ink-3">
            Designed &amp; built by{" "}
            <a href={MAKER.site} target="_blank" rel="noopener noreferrer" className="text-ink underline decoration-line-strong underline-offset-4 transition-colors hover:text-accent">
              {MAKER.name}
            </a>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {PROFILES.map(([label, url]) => (
              <a key={label} href={url} target="_blank" rel="noopener noreferrer me" className="border border-line px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-ink-3 transition-colors hover:border-accent/60 hover:text-accent">
                {label} ↗
              </a>
            ))}
            {COFFEE && (
              <a href={COFFEE} target="_blank" rel="noopener noreferrer" className="btn btn-primary !py-1.5 text-[11px]">
                ☕ Buy me a coffee
              </a>
            )}
          </div>
        </div>
      </div>
      <div className="border-t border-line">
        <div className="shell flex flex-col gap-4 py-6 text-[11px] leading-relaxed text-ink-4 md:flex-row md:items-center md:justify-between">
          <p className="max-w-3xl">
            Data:{" "}
            {SOURCES.map(([name, url], i) => (
              <span key={name}>
                <a href={url} target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:text-ink-2 hover:underline">
                  {name}
                </a>
                {i < SOURCES.length - 1 ? " · " : ""}
              </span>
            ))}
            . Earth textures:{" "}
            <a href="https://www.solarsystemscope.com/textures/" target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:text-ink-2 hover:underline">
              Solar System Scope
            </a>{" "}
            (
            <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:text-ink-2 hover:underline">
              CC BY 4.0
            </a>
). Close-zoom imagery:{" "}
            <a href="https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9" target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:text-ink-2 hover:underline">
              Esri, Maxar, Earthstar Geographics
            </a>
            . Images remain the property of their credited owners.
          </p>
          <p className="shrink-0 font-mono uppercase tracking-[0.2em]">© {new Date().getFullYear()} Orbica</p>
        </div>
      </div>
    </footer>
  );
}
