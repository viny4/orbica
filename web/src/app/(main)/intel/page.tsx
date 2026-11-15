export const runtime = "edge";
import Link from "next/link";
import type { Metadata } from "next";
import { api, type Conjunction } from "@/lib/api";
import { EmptyState, safe } from "@/components/EmptyState";
import { Eyebrow, SectionTitle, StatusDot } from "@/components/ui";
import { JsonLd, breadcrumbSchema, faqSchema } from "@/components/JsonLd";
import { KpMeter, WindMeter } from "@/components/intel/Meters";
import { ReentryLadder } from "@/components/intel/ReentryLadder";
import { ApproachChart } from "@/components/intel/ApproachChart";
import { ConjunctionRow, ReentryRow, SatName, StormList } from "@/components/intel/Rows";
import { RelTime, SnapshotBadge, StaleNote } from "@/components/intel/RelTime";
import {
  expectedReentry,
  fmtMiss,
  fmtUtc,
  geometry,
  HEAD_ON_KMS,
  isStarlink,
  kmh,
  kpLevel,
  LEO_KMS,
  missScale,
  SCREEN,
  snapshotAt,
  stormDays,
  sunToEarthDays,
  windLevel,
  type Tone,
} from "@/lib/intel";

export const metadata: Metadata = {
  title: "Space Intelligence: space weather, reentries and close passes — Orbica",
  description:
    "What's happening in orbit, explained: the Sun's weather and what it does to satellites, which objects are about to fall back to Earth, and which satellites passed closest to each other.",
  alternates: { canonical: "https://orbica.space/intel" },
};

// Visible copy AND the FAQPage JSON-LD are built from this one list, so the
// structured data always matches the page (a Google requirement).
const FAQ = [
  {
    q: "What is the Kp index?",
    a: "A 0–9 scale of how strongly Earth's magnetic field is being disturbed by the solar wind, built from magnetometer readings around the world every three hours. Below 4 is calm; 5 or more is a geomagnetic storm.",
  },
  {
    q: "What do G1 to G5 mean?",
    a: "NOAA's scale for geomagnetic storms, from G1 (minor, Kp 5) to G5 (extreme, Kp 9). The higher the level, the more the upper atmosphere heats and swells, and the more drag satellites in low orbit feel.",
  },
  {
    q: "What is a perigee?",
    a: "The lowest point of an orbit; the highest is the apogee. Perigee is where an object meets the most air, so it is the best single clue to how soon the object will come down.",
  },
  {
    q: "Why do satellites fall back to Earth?",
    a: "Even a few hundred kilometres up there is a trace of atmosphere. It slowly robs everything in low orbit of speed, so orbits shrink until objects drop into thick air and burn up. Below 180 km that takes days; at 300 km, a few months; near 400 km, a couple of years.",
  },
  {
    q: "What counts as a close pass?",
    a: `Two tracked objects coming within ${SCREEN.thresholdKm} km of each other. We move the whole catalogue ${SCREEN.hours} hours forward in ${SCREEN.stepSeconds}-second steps and keep the ${SCREEN.keep} closest passes, leaving out objects launched together and pairs flying in formation. Because positions are sampled, the true closest distance can be smaller than shown, and very fast crossings can slip between steps.`,
  },
  {
    q: "Does a close pass mean a collision is likely?",
    a: "Rarely. Public orbit data is only accurate to around a kilometre, so satellite operators judge the risk as a probability, using their own precise tracking, and move their satellite when it is too high. Starlink satellites do this automatically. Treat a pass here as a heads-up, not a prediction of a crash.",
  },
  {
    q: "Where does this data come from?",
    a: "Orbits are the public two-line element sets published by CelesTrak and Space-Track; space weather comes from NOAA's Space Weather Prediction Center. We compute everything else ourselves with SGP4, the standard model for these orbits.",
  },
];

const DOT_TONE: Record<Tone, "success" | "warning" | "danger" | undefined> = {
  success: "success",
  warning: "warning",
  danger: "danger",
  muted: undefined,
};

const label = "font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4";

export default async function IntelPage() {
  const [weather, events, conjunctions, reentries] = await Promise.all([
    safe(api.intelSpaceWeather(), null),
    safe(api.intelEvents(), []),
    safe(api.intelConjunctions(), []),
    safe(api.intelReentries(), []),
  ]);

  const snapshot = snapshotAt(weather, events);

  const kp = weather?.kp != null ? Number(weather.kp) : null;
  const kpl = kp != null ? kpLevel(kp) : null;
  const wind = weather?.solar_wind_kms != null ? Number(weather.solar_wind_kms) : null;
  const wl = wind != null ? windLevel(wind) : null;
  const storms = stormDays(events);

  const falling = [...reentries].sort((a, b) => Number(a.perigee_km) - Number(b.perigee_km));
  const finalDays = falling.filter((r) => r.status === "imminent").length;
  const sinking = falling.filter((r) => r.status === "decaying").length;
  const lowest = falling[0];
  const lowestDown = lowest ? expectedReentry(lowest.est_days, snapshot) : null;
  const starlinkFalling = falling.filter((r) => isStarlink(r.name)).length;

  const passes = [...conjunctions].sort((a, b) => Number(a.miss_km) - Number(b.miss_km));
  const closest = passes[0];
  const under1 = passes.filter((c) => Number(c.miss_km) < 1).length;
  const headOn = passes.filter((c) => Number(c.rel_speed_kms) > HEAD_ON_KMS).length;
  const starlinkPairs = passes.filter((c) => isStarlink(c.sat_a_name) && isStarlink(c.sat_b_name)).length;

  return (
    <div>
      <JsonLd
        data={breadcrumbSchema([
          { name: "Home", path: "/" },
          { name: "Space Intelligence", path: "/intel" },
        ])}
      />
      <JsonLd data={faqSchema(FAQ)} />

      <header className="mb-10 sm:mb-12">
        <p className="font-mono text-[10px] uppercase tracking-[0.26em] text-accent">Space intelligence · computed from public orbit data</p>
        <h1 className="rise mt-3 max-w-4xl text-[clamp(2rem,1.2rem+3vw,3.75rem)] font-light leading-[1.05] tracking-tight text-balance">What&apos;s happening in orbit right now.</h1>
        <p className="mt-4 max-w-3xl text-lg font-light leading-relaxed text-ink-2">
          Three things shape life in orbit: the Sun&apos;s weather, the slow pull of the atmosphere, and the traffic.
          We work all three out from the public satellite catalogue, and explain what every number means.
        </p>
        <div className="mt-6 font-mono text-[11px] uppercase tracking-[0.2em] text-ink-3">
          <SnapshotBadge iso={snapshot} />
        </div>
      </header>

      <StaleNote iso={snapshot} />

      {/* ── The short version ─────────────────────────────────────────── */}
      <section className="mb-20">
        <h2 className="mb-5 font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">The short version</h2>
        <div className="tile-grid md:grid-cols-3">
          <BriefTile n="01" title="Space weather" href="#weather" tone={kpl?.tone} value={kpl?.label ?? "No reading"}>
            {kp != null && kpl ? (
              <>
                Kp {kp.toFixed(1)} on a 0–9 scale{wind != null && <>, solar wind at {Math.round(wind)} km/s</>}.{" "}
                {kpl.tone === "danger"
                  ? "A storm is adding drag on low satellites."
                  : kpl.tone === "warning"
                    ? "One step short of a storm."
                    : "Satellites feel normal drag."}
              </>
            ) : (
              "No space-weather reading came in with this snapshot."
            )}
          </BriefTile>
          <BriefTile
            n="02"
            title="Coming down"
            href="#reentry"
            tone={finalDays ? "danger" : undefined}
            value={finalDays}
            unit={finalDays === 1 ? "object in its final days" : "objects in their final days"}
          >
            {lowest ? (
              <>
                Lowest is {lowest.name} at {Math.round(Number(lowest.perigee_km))} km
                {lowestDown && <>, expected down {lowestDown.label}</>}. Another {sinking} are sinking more slowly.
              </>
            ) : (
              "Nothing tracked is low enough to be coming down soon."
            )}
          </BriefTile>
          <BriefTile
            n="03"
            title="Close passes"
            href="#conjunctions"
            value={closest ? fmtMiss(Number(closest.miss_km)) : "None"}
            unit={closest ? "closest pass" : undefined}
          >
            {closest ? (
              <>
                {closest.sat_a_name} and {closest.sat_b_name} passed {missScale(Number(closest.miss_km))} apart.{" "}
                {under1} of {passes.length} passes in a {SCREEN.hours}-hour scan came within 1 km.
              </>
            ) : (
              `No pair came within ${SCREEN.thresholdKm} km in the last scan.`
            )}
          </BriefTile>
        </div>
      </section>

      {/* ── 01 · Space weather ───────────────────────────────────────── */}
      <section id="weather" className="mb-20">
        <SectionTitle
          eyebrow="01 · Space weather"
          title="Is the Sun stirring things up?"
          description="The Sun constantly blows charged particles at us: the solar wind. When it gusts, Earth's magnetic field shakes, and the upper atmosphere heats up and swells, dragging harder on satellites in low orbit."
        />
        {weather && kp != null && kpl ? (
          <>
            <div className="tile-grid lg:grid-cols-2">
              <div className="tile p-6 sm:p-8">
                <Reading
                  label="Geomagnetic activity · Kp index"
                  value={kp.toFixed(1)}
                  unit="of 9"
                  tone={kpl.tone}
                  state={kpl.scale ? `${kpl.label} · ${kpl.scale}` : kpl.label}
                />
                <div className="mt-7">
                  <KpMeter kp={kp} />
                </div>
                <p className="mt-6 text-sm leading-relaxed text-ink-2">{kpl.meaning}</p>
              </div>
              <div className="tile p-6 sm:p-8">
                {wind != null && wl ? (
                  <>
                    <Reading label="Solar wind speed" value={Math.round(wind).toLocaleString("en-US")} unit="km/s" tone={wl.tone} state={wl.label} />
                    <div className="mt-7">
                      <WindMeter kms={wind} />
                    </div>
                    <p className="mt-6 text-sm leading-relaxed text-ink-2">
                      {wl.meaning} At this speed it takes about {sunToEarthDays(wind).toFixed(1)} days to cover the 150
                      million km from the Sun to Earth.
                    </p>
                  </>
                ) : (
                  <p className="text-sm text-ink-3">No solar-wind reading came in with this snapshot.</p>
                )}
              </div>
            </div>
            <p className="mt-3 font-mono text-[11px] text-ink-4">NOAA Space Weather Prediction Center · read {fmtUtc(weather.captured_at)}</p>
          </>
        ) : (
          <EmptyState message="No space-weather reading yet." />
        )}

        <div className="mt-12 grid gap-12 lg:grid-cols-2">
          <div>
            <h3 className="mb-4 font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">Why it matters</h3>
            <div className="max-w-xl space-y-4 text-sm leading-relaxed text-ink-2">
              <p>
                A storm heats the upper atmosphere and makes it swell outward. Satellites in low orbit then plough
                through thicker air, slow down and lose height faster, so storms hurry along the reentries further
                down this page.
              </p>
              <p>
                It has happened for real: in February 2022 a minor storm struck just after 49 Starlink satellites were
                released into a very low orbit, and about 40 of them never made it higher. They fell back and burned up.
              </p>
              <p>Strong storms can also disturb GPS and radio signals, and push auroras far from the poles.</p>
            </div>
          </div>
          <div>
            <h3 className="mb-4 font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">Recent storms</h3>
            {storms.length ? (
              <>
                <StormList days={storms.slice(0, 6)} />
                <p className="mt-3 text-xs leading-relaxed text-ink-4">
                  Days when our 6-hourly check saw Kp 5 or more, with the strongest level reached that day.
                </p>
              </>
            ) : (
              <p className="text-sm text-ink-3">No storms in the recent record.</p>
            )}
          </div>
        </div>
      </section>

      {/* ── 02 · Coming down ─────────────────────────────────────────── */}
      <section id="reentry" className="mb-20">
        <SectionTitle
          eyebrow="02 · Coming down"
          title="What's falling back to Earth?"
          description="Even 300 km up there's a whisper of air. It drags on everything in low orbit, so orbits slowly shrink until objects dip into thick air and burn up. These are the tracked objects closest to that point."
          action={falling.length ? { href: "/intel/reentry", label: `All ${falling.length}` } : undefined}
        />
        {falling.length ? (
          <div className="grid gap-10 lg:grid-cols-2">
            <div className="card p-5 sm:p-6">
              <ReentryLadder items={falling} snapshot={snapshot} />
            </div>
            <div>
              <div className="mb-1 flex items-baseline justify-between gap-4">
                <h3 className="font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">Next to come down</h3>
                <span className={label}>Est. reentry</span>
              </div>
              <ul className="divide-y divide-line border-b border-line">
                {falling.slice(0, 7).map((r) => (
                  <ReentryRow key={`${r.name}-${r.perigee_km}`} r={r} snapshot={snapshot} />
                ))}
              </ul>
              <p className="mt-4 text-xs leading-relaxed text-ink-4">
                Dates are rough estimates from altitude alone. Real drag depends on each object&apos;s shape, mass and
                tumble, and on the Sun, so the actual day can shift. Official forecasts firm up only in the final hours.
              </p>
              <div className="mt-8 space-y-4 text-sm leading-relaxed text-ink-2">
                {starlinkFalling >= 10 && (
                  <p>
                    <span className="text-ink">Why so much Starlink?</span> {starlinkFalling} of these {falling.length}{" "}
                    are Starlink satellites. It&apos;s the biggest constellation by far, and SpaceX steers retired
                    satellites down on purpose so they burn up instead of lingering as debris.
                  </p>
                )}
                <p>
                  <span className="text-ink">Where do they land?</span> Most objects burn up completely. Anything that
                  survives most likely falls into the ocean, which covers about 70% of the planet.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <EmptyState message="No decaying objects in this snapshot." />
        )}
      </section>

      {/* ── 03 · Close passes ────────────────────────────────────────── */}
      <section id="conjunctions" className="mb-20">
        <SectionTitle
          eyebrow="03 · Close passes"
          title="Close calls between satellites"
          description={`We move every tracked object ${SCREEN.hours} hours forward in time, ${SCREEN.stepSeconds} seconds at a step, and flag every pair that comes within ${SCREEN.thresholdKm} km of each other. These are the closest ${SCREEN.keep}.`}
          action={passes.length ? { href: "/intel/conjunctions", label: `All ${passes.length}` } : undefined}
        />
        {closest ? (
          <>
            <ClosestPass c={closest} />
            <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
              <div className="card p-5 sm:p-6">
                <ApproachChart items={passes} />
              </div>
              <div>
                <div className="tile-grid mb-8 grid-cols-3">
                  <MiniStat value={under1} text="under 1 km apart" />
                  <MiniStat value={headOn} text="near head-on" />
                  <MiniStat value={starlinkPairs} text={`of ${passes.length} were Starlink ⇄ Starlink`} />
                </div>
                <div className="mb-1 flex items-baseline justify-between gap-4">
                  <h3 className="font-mono text-[11px] uppercase tracking-[0.28em] text-ink-3">Next closest</h3>
                  <span className={label}>Miss distance</span>
                </div>
                <ul className="divide-y divide-line border-b border-line">
                  {passes.slice(1, 6).map((c, i) => (
                    <ConjunctionRow key={i} c={c} />
                  ))}
                </ul>
              </div>
            </div>
            <div className="mt-12 grid gap-10 text-sm leading-relaxed text-ink-2 md:grid-cols-2">
              <p className="max-w-xl">
                <span className="text-ink">Why mostly Starlink?</span> With thousands of satellites packed into a few
                orbital shells, Starlink satellites are each other&apos;s most frequent neighbours, and they steer around
                predicted collisions on their own.
              </p>
              <p className="max-w-xl">
                <span className="text-ink">A screen, not a verdict.</span> Positions are sampled every{" "}
                {SCREEN.stepSeconds} seconds, so the true closest distance can be smaller than shown and very fast
                crossings can slip through. Operators run precise checks on the pairs that matter.
              </p>
            </div>
          </>
        ) : (
          <EmptyState message="No close passes in this snapshot." />
        )}
      </section>

      {/* ── How to read this page ────────────────────────────────────── */}
      <section id="faq" className="mb-16 max-w-3xl">
        <h2 className="mb-8 text-heading font-light">How to read this page</h2>
        <dl className="space-y-8">
          {FAQ.map(({ q, a }) => (
            <div key={q}>
              <dt className="mb-2 font-medium">{q}</dt>
              <dd className="leading-relaxed text-ink-2">{a}</dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="flex flex-wrap gap-3">
        <Link href="/intel/reentry" className="btn btn-secondary">
          Reentry watch →
        </Link>
        <Link href="/intel/conjunctions" className="btn btn-secondary">
          Conjunction watch →
        </Link>
        <Link href="/track" className="btn btn-secondary">
          Track satellites live →
        </Link>
      </div>
    </div>
  );
}

function BriefTile({
  n,
  title,
  href,
  value,
  unit,
  tone,
  children,
}: {
  n: string;
  title: string;
  href: string;
  value: React.ReactNode;
  unit?: string;
  tone?: Tone;
  children: React.ReactNode;
}) {
  const dot = tone ? DOT_TONE[tone] : undefined;
  return (
    <a href={href} className="tile group flex flex-col p-6 sm:p-7">
      <div className={`flex items-center justify-between ${label}`}>
        <span>
          {n} · {title}
        </span>
        {dot && <StatusDot tone={dot} />}
      </div>
      <div className="mt-5 flex flex-wrap items-baseline gap-x-2.5">
        <span className="text-3xl font-light">{value}</span>
        {unit && <span className="text-sm text-ink-3">{unit}</span>}
      </div>
      <p className="mt-3 flex-1 text-sm leading-relaxed text-ink-2">{children}</p>
      <span className={`mt-6 transition-colors group-hover:text-ink ${label}`}>Explained below ↓</span>
    </a>
  );
}

function Reading({ label: name, value, unit, tone, state }: { label: string; value: string; unit: string; tone: Tone; state: string }) {
  const dot = DOT_TONE[tone];
  return (
    <div>
      <div className={label}>{name}</div>
      <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-2">
        <span className="text-5xl font-light">{value}</span>
        <span className="text-ink-3">{unit}</span>
        <span className="inline-flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.2em] text-ink-2 sm:ml-2">
          {dot && <StatusDot tone={dot} />}
          {state}
        </span>
      </div>
    </div>
  );
}

function ClosestPass({ c }: { c: Conjunction }) {
  const miss = Number(c.miss_km);
  const rel = Number(c.rel_speed_kms);
  const g = geometry(rel);
  return (
    <div className="card grid gap-8 p-6 sm:p-8 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] md:items-center">
      <div>
        <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-accent/80">Closest pass in this scan</div>
        <div className="mt-3 text-5xl font-light sm:text-6xl">{fmtMiss(miss)}</div>
        <p className="mt-3 max-w-xs text-sm leading-relaxed text-ink-3">
          That&apos;s {missScale(miss)}. A satellite in low orbit covers it in {(miss / LEO_KMS).toFixed(2)} seconds.
        </p>
      </div>
      <div className="md:border-l md:border-line md:pl-8">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xl font-light">
          <SatName slug={c.sat_a_slug} name={c.sat_a_name} />
          <span aria-hidden className="text-ink-4">
            ⇄
          </span>
          <span className="sr-only">and</span>
          <SatName slug={c.sat_b_slug} name={c.sat_b_name} />
        </div>
        <dl className="mt-6 grid gap-5 sm:grid-cols-3">
          <Fact name="When">
            {fmtUtc(c.tca)}
            <RelTime iso={c.tca} prefix="" className="mt-0.5 block text-ink-4" />
          </Fact>
          <Fact name="Passing speed">
            {rel.toFixed(1)} km/s
            <span className="mt-0.5 block text-ink-4">{kmh(rel)}</span>
          </Fact>
          <Fact name="Paths">
            {g.label}
            <span className="mt-0.5 block text-ink-4">≈{g.angle}° apart</span>
          </Fact>
        </dl>
        <p className="mt-6 text-sm leading-relaxed text-ink-3">
          {g.label === "Overtaking"
            ? "Their paths were almost parallel, so one drifted past the other slowly, which keeps them close for longer."
            : g.label === "Near head-on"
              ? "They were flying almost straight at each other, closing the gap in a fraction of a second."
              : "Their paths crossed at an angle, so they were close for only a few seconds."}
        </p>
      </div>
    </div>
  );
}

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className={label}>{name}</dt>
      <dd className="mt-1.5 font-mono text-[13px] text-ink">{children}</dd>
    </div>
  );
}

function MiniStat({ value, text }: { value: React.ReactNode; text: string }) {
  return (
    <div className="tile p-4">
      <div className="text-2xl font-light">{value}</div>
      <div className="mt-1 text-[11px] leading-snug text-ink-3">{text}</div>
    </div>
  );
}
