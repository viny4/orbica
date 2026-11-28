"use client";

// Your Sky: pick any place on Earth and see, on real satellite imagery, what's
// above it right now, what passed over in the last 24 hours, what comes next,
// how high each pass climbs and whether you can actually see it, with a
// timeline to replay or fast-forward any pass.
//
// Everything is computed in the browser from the current TLEs (the tracker's
// cached catalogue) with SGP4: every object above the horizon about once a
// second, the selected satellite every frame, and full rise / culmination /
// set predictions for the notable set (plus anything you select) in a Web
// Worker. State lives in the URL: ?lat=&lng=&n=&s=<norad>&p=<pass id>&t=<unix s>.

import { viaCache } from "@/lib/sky/imgCache";
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType } from "react";
import type { AboveDot } from "@/lib/sky/bulk";
import { closestApproach, compass16, inTime, unwrapTrack } from "@/lib/sky/explain";
import { elevationRingRadiusKm, groundTrack, look } from "@/lib/sky/observe";
import type { Observer, Pass, WorkerResponse } from "@/lib/sky/types";
import { bearing, destination, swathEdges, type Place } from "@/lib/sky/passes";
import { centralAngleDeg } from "@/lib/sky/sun";
import { EOX_TILE, TileView, hasPassImage } from "./PassImage";
import { clearestPhoto, findScene, hasScenePhoto, latestPhotos, placeBox, scenePhotoUrl, type PlacePhoto } from "./ScenePhoto";
import { passCategory } from "@/lib/sky/category";
import { SKY_CATALOG } from "@/lib/sky/catalog";
import type { Acquisition, Basemap, MapSelection, SkyMapProps } from "./SkyMap";
import { HudFrame } from "@/components/hud/Frame";
import { HudClock } from "@/components/hud/Provenance";
import { PlaceSearch } from "./PlaceSearch";
import { SkyTimelineBar } from "./SkyTimelineBar";
import { HoverCard, NowTab, PassesTab, SatelliteTab, SkyTab, type Tab } from "./SkyPanels";
import { fmtTime, loadPlaceInfo, useSkyData, type PlaceInfo } from "./useSkyData";

const DAY = 86_400_000;

/** A point on the selected satellite's ground track, as explored by hover / click. */
interface TrackPointInfo {
  t: number;
  lat: number;
  lng: number;
  altKm: number;
  groundKmS: number;
  heading: number;
  elevation: number;
  rangeKm: number;
}
const FAV_KEY = "orbica.sky.favorites";

/** Find a pass by id, tolerating the peak second differing slightly between
 *  calculations (the 48 h and 7-day runs refine each peak independently). */
function matchPass(list: Pass[] | null, id: string | null): Pass | null {
  if (!list || !id) return null;
  const exact = list.find((q) => q.id === id);
  if (exact) return exact;
  const [n, sec] = id.split("-").map(Number);
  return list.find((q) => q.norad === n && Math.abs(q.max.t - sec * 1000) < 120_000) ?? null;
}

function readUrl() {
  const q = new URLSearchParams(window.location.search);
  const lat = Number(q.get("lat"));
  const lng = Number(q.get("lng"));
  const place: Place | null =
    q.get("lat") && q.get("lng") && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
      ? { lat, lng, name: q.get("n") || `${lat.toFixed(3)}, ${lng.toFixed(3)}` }
      : null;
  const s = Number(q.get("s"));
  const t = Number(q.get("t"));
  return { place, sat: Number.isFinite(s) && s > 0 ? s : null, passId: q.get("p"), t: Number.isFinite(t) && t > 0 ? t * 1000 : null };
}

type UiPanels = { place: boolean; panel: boolean; timeline: boolean; legend: boolean };
const UI_ALL: UiPanels = { place: true, panel: true, timeline: true, legend: true };
// a hidden panel can't be tabbed into or read out
const hidden = (h: boolean) => (h ? ({ inert: "", "aria-hidden": true } as Record<string, unknown>) : {});
const UI_NONE: UiPanels = { place: false, panel: false, timeline: false, legend: false };

export default function YourSky() {
  const { data, error } = useSkyData();
  const [place, setPlace] = useState<Place | null>(null);
  const [info, setInfo] = useState<PlaceInfo | null>(null);
  const [anchor, setAnchor] = useState(() => Date.now());
  const [simTime, setSimTime] = useState(() => Date.now());
  const [live, setLive] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [now, setNow] = useState(() => Date.now());
  const [dots, setDots] = useState<AboveDot[]>([]);
  // the same objects one tick ahead, so the map can glide them smoothly
  const [ahead, setAhead] = useState<{ map: Map<number, AboveDot> | null; t0: number; t1: number }>({ map: null, t0: 0, t1: 0 });
  const [passes, setPasses] = useState<Pass[] | null>(null);
  const [computing, setComputing] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const [passId, setPassId] = useState<string | null>(null);
  const [extra, setExtra] = useState<number[]>([]);
  const [hover, setHover] = useState<{ norad: number; x: number; y: number; fromMap: boolean } | null>(null);
  const [tab, setTab] = useState<Tab>("now");
  const [mapClick, setMapClick] = useState<{ lat: number; lng: number; x: number; y: number } | null>(null);
  const [favorites, setFavorites] = useState<Place[]>([]);
  const [MapView, setMapView] = useState<ComponentType<SkyMapProps> | null>(null);
  const [mapErr, setMapErr] = useState(false);
  const [frameKey, setFrameKey] = useState("init");
  const [copied, setCopied] = useState(false);
  const [showHigh, setShowHigh] = useState(false);
  const [basemap, setBasemap] = useState<Basemap>("date");
  const [pastDays, setPastDays] = useState<7 | 30>(7);
  // don't hold pass predictions hostage to the weather / elevation lookup
  const [infoGrace, setInfoGrace] = useState(false);
  const [computingLong, setComputingLong] = useState(false);
  const [follow, setFollow] = useState(false);
  const [trackHover, setTrackHover] = useState<(TrackPointInfo & { x: number; y: number }) | null>(null);
  const [inspect, setInspect] = useState<(TrackPointInfo & { x: number; y: number; place?: { name: string; region: string | null; country: string | null } | null }) | null>(null);
  const simRef = useRef(simTime);
  simRef.current = simTime;
  const restored = useRef<{ passId: string | null } | null>(null);
  const [ui, setUi] = useState<UiPanels>(UI_ALL);
  useEffect(() => {
    try {
      const v = JSON.parse(localStorage.getItem("orbica.sky.ui") ?? "null");
      if (v && typeof v === "object") setUi({ ...UI_ALL, ...v });
    } catch {
      /* ignore */
    }
  }, []);
  const setPanels = useCallback((next: UiPanels | ((u: UiPanels) => UiPanels)) => {
    setUi((u) => {
      const v = typeof next === "function" ? next(u) : next;
      try {
        localStorage.setItem("orbica.sky.ui", JSON.stringify(v));
      } catch {
        /* ignore */
      }
      return v;
    });
  }, []);
  const immersive = !ui.place && !ui.panel && !ui.timeline && !ui.legend;
  // ── Track view (F): the globe alone, full screen, chasing the satellite ──
  const rootRef = useRef<HTMLDivElement>(null);
  const [track, setTrack] = useState(false);
  const enterTrack = useCallback(() => {
    setTrack(true);
    if (selected) setFollow(true);
    rootRef.current?.requestFullscreen?.().catch(() => {});
  }, [selected]);
  const exitTrack = useCallback(() => {
    setTrack(false);
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  }, []);
  useEffect(() => {
    const onFs = () => {
      if (!document.fullscreenElement) setTrack(false);
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) return;
      if (e.key === "f" || e.key === "F") (track ? exitTrack : enterTrack)();
      else if (e.key === "Escape" && track) exitTrack();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [track, enterTrack, exitTrack]);
  const hideInTrack = track ? "!hidden" : "";
  // H: hide / show everything (not while typing)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey || (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable))) return;
      if (e.key === "h" || e.key === "H") setPanels((u) => (!u.place && !u.panel && !u.timeline && !u.legend ? UI_ALL : UI_NONE));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [setPanels]);
  // the replayed pass's real photo (set below); the clock slows while it develops
  const acqRef = useRef<Acquisition | null>(null);

  // ── restore from URL, favourites, load the map module ──
  useEffect(() => {
    const u = readUrl();
    if (u.place) setPlace(u.place);
    if (u.sat) {
      setSelected(u.sat);
      setTab("sat");
    }
    if (u.t) {
      setLive(false);
      setSimTime(u.t);
      setAnchor(u.t);
    }
    restored.current = { passId: u.passId };
    try {
      setFavorites(JSON.parse(localStorage.getItem(FAV_KEY) || "[]"));
    } catch {
      /* ignore */
    }
    import("./SkyMap").then((m) => setMapView(() => m.default)).catch(() => setMapErr(true));
  }, []);

  // ── place info: elevation, time zone, clouds ──
  useEffect(() => {
    if (!place) return;
    let alive = true;
    setInfo(null);
    setInfoGrace(false);
    const grace = setTimeout(() => alive && setInfoGrace(true), 1500);
    loadPlaceInfo(place.lat, place.lng).then((i) => alive && setInfo(i));
    return () => {
      alive = false;
      clearTimeout(grace);
    };
  }, [place]);

  const observer: Observer | null = useMemo(
    () => (place ? { lat: place.lat, lng: place.lng, name: place.name, heightKm: info?.heightKm ?? 0 } : null),
    [place, info?.heightKm],
  );
  const tz = info?.tz ?? (typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC");
  const from = anchor - DAY;
  const to = anchor + DAY;

  // ── the clock: live follows real time; playing advances at `speed` ──
  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastPush = 0;
    const tick = (ts: number) => {
      const dt = ts - last;
      last = ts;
      if (live) {
        if (ts - lastPush > 1000) {
          lastPush = ts;
          setSimTime(Date.now());
          setNow(Date.now());
        }
      } else if (playing) {
        // slow to near real time while the camera's scan line crosses the place
        const a = acqRef.current;
        const slow = a && Math.abs(simRef.current - a.tc) < 9000 ? Math.min(1, 0.7 / speed) : 1;
        simRef.current += dt * speed * slow;
        if (ts - lastPush > 50) {
          lastPush = ts;
          setSimTime(simRef.current);
        }
      }
      if (!live && ts - lastPush > 1000) setNow(Date.now());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [live, playing, speed]);

  // keep the 48 h window around the simulation time
  useEffect(() => {
    if (simTime < from || simTime > to) setAnchor(simTime);
  }, [simTime, from, to]);

  // ── everything above the horizon, computed in a worker (off the main
  // thread) about once a second, or twice while playing ──
  const entries = data?.entries;
  const bulk = useRef<Worker | null>(null);
  const bulkState = useRef({ ready: false, busy: false });
  useEffect(() => {
    if (!entries) return;
    let w: Worker;
    try {
      w = new Worker(new URL("../../lib/sky/bulkWorker.ts", import.meta.url), { type: "module" });
    } catch {
      return;
    }
    bulk.current = w;
    bulkState.current = { ready: false, busy: false };
    w.onmessage = (e: MessageEvent) => {
      const m = e.data;
      if (m.type === "ready") bulkState.current.ready = true;
      else if (m.type === "tick") {
        bulkState.current.busy = false;
        setDots(m.now);
        setAhead(m.next ? { map: new globalThis.Map((m.next as AboveDot[]).map((d) => [d.norad, d])), t0: m.t0, t1: m.t1 } : { map: null, t0: m.t0, t1: m.t0 });
      }
    };
    w.postMessage({ type: "init", tles: entries.map((x) => [x.norad, x.l1, x.l2]) });
    return () => {
      w.terminate();
      bulk.current = null;
    };
  }, [entries]);
  const requestBulk = useCallback(
    (t0: number, rate: number, tick: number) => {
      const w = bulk.current;
      if (!w || !observer || !bulkState.current.ready || bulkState.current.busy) return false;
      bulkState.current.busy = true;
      w.postMessage({ type: "tick", obs: observer, t0, t1: t0 + tick * rate });
      return true;
    },
    [observer],
  );
  useEffect(() => {
    if (!observer) return;
    const tick = playing ? 500 : 1000;
    const run = () => requestBulk(live ? Date.now() : simRef.current, live ? 1 : playing ? speed : 0, tick);
    // first frame as soon as the worker is ready, then on the tick
    const first = setInterval(() => {
      if (run()) clearInterval(first);
    }, 120);
    const id = setInterval(run, tick);
    return () => {
      clearInterval(first);
      clearInterval(id);
    };
  }, [observer, playing, live, speed, requestBulk]);
  // a scrub or jump updates the dots immediately, not on the next tick
  const lastBulk = useRef(0);
  useEffect(() => {
    if (playing || live) return;
    if (Math.abs(simTime - lastBulk.current) > 60_000 && requestBulk(simTime, 0, 1000)) lastBulk.current = simTime;
  }, [simTime, playing, live, requestBulk]);

  // ── pass predictions in a worker ──
  const worker = useRef<Worker | null>(null);
  const reqId = useRef(0);
  const handlers = useRef(new Map<number, (r: WorkerResponse) => void>());
  useEffect(() => {
    try {
      worker.current = new Worker(new URL("../../lib/sky/passWorker.ts", import.meta.url), { type: "module" });
      worker.current.onmessage = (e: MessageEvent<WorkerResponse>) => {
        const h = handlers.current.get(e.data.id);
        if (h) {
          handlers.current.delete(e.data.id);
          h(e.data);
        }
      };
    } catch {
      worker.current = null;
    }
    return () => worker.current?.terminate();
  }, []);

  const passNorads = useMemo(() => {
    if (!data) return [];
    const set = new Set(data.notable.map((n) => n.norad));
    for (const n of extra) set.add(n);
    if (selected) set.add(selected);
    return [...set].filter((n) => data.byNorad.has(n)).sort((a, b) => a - b);
  }, [data, extra, selected]);

  // Two phases: the 48 h window first (fast, fills the timeline), then the
  // wider range (7 days ahead, 7 or 30 back) for the pass intelligence.
  // Results are reused: selecting another satellite computes only that one.
  const computed = useRef({ base: "", long: "", norads: new Set<number>() });
  const pendingLong = useRef(0);
  useEffect(() => {
    if (!data || !observer || (!info && !infoGrace) || !worker.current || !passNorads.length) return;
    const w = worker.current;
    // ground height shifts rise/set by milliseconds: not worth a recalculation
    const base = `${observer.lat},${observer.lng},${anchor}`;
    const longKey = `${base}|${pastDays}`;
    const c = computed.current;
    const fresh = c.base !== base;
    const rerunLong = fresh || c.long !== longKey;
    const todo = rerunLong ? passNorads : passNorads.filter((n) => !c.norads.has(n));
    if (!todo.length) return;
    const toSats = (ns: number[]) =>
      ns.map((n) => {
        const e = data.byNorad.get(n)!;
        return { norad: n, l1: e.l1, l2: e.l2, stdMag: null };
      });
    if (rerunLong) {
      handlers.current.clear(); // superseded
      pendingLong.current = 0;
      if (!fresh) setComputing(false);
    }
    computed.current = { base, long: longKey, norads: new Set(rerunLong ? passNorads : [...c.norads, ...todo]) };
    const restore = (list: Pass[], final: boolean) => {
      const want = restored.current?.passId;
      if (!want) return;
      const p = matchPass(list, want);
      if (p || final) restored.current = null;
      if (p) {
        setSelected(p.norad);
        setPassId(p.id);
        setFrameKey(`pass-${p.id}`);
      }
    };
    if (fresh) {
      const id = ++reqId.current;
      setComputing(true);
      handlers.current.set(id, (r) => {
        setComputing(false);
        if ("passes" in r) {
          setPasses(r.passes);
          restore(r.passes, false);
        }
      });
      w.postMessage({ id, observer, from, to, sats: toSats(passNorads) });
    }
    const id = ++reqId.current;
    const merge = !rerunLong;
    const only = new Set(todo);
    pendingLong.current++;
    setComputingLong(true);
    handlers.current.set(id, (r) => {
      pendingLong.current = Math.max(0, pendingLong.current - 1);
      setComputingLong(pendingLong.current > 0);
      if (!("passes" in r)) return;
      const got = r.passes;
      setPasses((prev) => (merge ? [...(prev ?? []).filter((p) => !only.has(p.norad)), ...got].sort((x, y) => x.max.t - y.max.t) : got));
      restore(got, true);
    });
    w.postMessage({ id, observer, from: anchor - pastDays * DAY, to: anchor + 7 * DAY, sats: toSats(todo) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, observer, info, infoGrace, anchor, pastDays, passNorads.join(",")]);

  // the timeline shows only its own 48 h window
  const timelinePasses = useMemo(() => (passes ?? []).filter((p) => (p.set?.t ?? p.max.t) >= from && (p.rise?.t ?? p.max.t) <= to), [passes, from, to]);

  // ── URL ──
  useEffect(() => {
    if (!place) return;
    const q = new URLSearchParams();
    q.set("lat", place.lat.toFixed(4));
    q.set("lng", place.lng.toFixed(4));
    q.set("n", place.name);
    if (selected) q.set("s", String(selected));
    if (passId) q.set("p", passId);
    if (!live) q.set("t", String(Math.round(simTime / 60_000) * 60));
    window.history.replaceState(null, "", `?${q.toString()}`);
  }, [place, selected, passId, live, Math.round(simTime / 60_000)]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── names ──
  const nameOf = useCallback(
    (norad: number) => data?.meta.get(norad)?.name ?? data?.notable.find((n) => n.norad === norad)?.name ?? `NORAD ${norad}`,
    [data],
  );

  // ── the selected satellite, at the simulation time ──
  const selEntry = selected && data ? data.byNorad.get(selected) ?? null : null;
  // the selected satellite's exact position at any instant: the map calls this
  // every animation frame, so it glides instead of stepping
  const positionAt = useCallback(
    (t: number) => {
      if (!selEntry) return null;
      const pts = groundTrack(selEntry.rec, t, t + 1000, 1);
      if (pts.length < 2) return null;
      const [a, b] = pts;
      // ground-track speed scaled to orbital height: the satellite's own speed
      const R = 6371;
      const p1 = (a.lat * Math.PI) / 180, p2 = (b.lat * Math.PI) / 180;
      const dl = ((b.lng - a.lng) * Math.PI) / 180;
      const ang = Math.acos(Math.min(1, Math.sin(p1) * Math.sin(p2) + Math.cos(p1) * Math.cos(p2) * Math.cos(dl)));
      return { lat: a.lat, lng: a.lng, altKm: a.altKm, heading: bearing(a.lat, a.lng, b.lat, b.lng), speedKmS: ang * (R + a.altKm) };
    },
    [selEntry],
  );
  const selLook = selEntry && observer ? look(selEntry.rec, observer, simTime) : null;
  const selPass = matchPass(passes, passId);
  // keep the selected pass id in step with recalculated passes
  useEffect(() => {
    if (selPass && selPass.id !== passId) setPassId(selPass.id);
  }, [selPass, passId]);
  const minuteKey = Math.floor(simTime / 60_000);
  const trackRaw = useMemo(
    () => (selEntry ? groundTrack(selEntry.rec, minuteKey * 60_000 - 50 * 60_000, minuteKey * 60_000 + 50 * 60_000, 30) : []),
    [selEntry, minuteKey],
  );
  const arcRaw = useMemo(() => {
    if (!selEntry || !selPass || selPass.norad !== selEntry.norad) return null;
    const a = selPass.rise?.t ?? selPass.max.t - 8 * 60_000;
    const b = selPass.set?.t ?? selPass.max.t + 8 * 60_000;
    return groundTrack(selEntry.rec, a, b, 10);
  }, [selEntry, selPass]);

  // ── the acquisition: the archive photo this pass took of the place, painted
  // onto the map as the scan line crosses it during a replay ──
  const [acqScene, setAcqScene] = useState<{ norad: number; id: string; tc: number } | null>(null);
  useEffect(() => {
    setAcqScene(null);
    if (!selPass || !observer || !hasScenePhoto(selPass.norad)) return;
    let gone = false;
    const { norad, max } = selPass;
    findScene(norad, max.t, observer.lat, observer.lng)
      .then((sc) => !gone && sc && setAcqScene({ norad, id: sc.id, tc: max.t }))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [selPass?.id, observer?.lat, observer?.lng]); // eslint-disable-line react-hooks/exhaustive-deps
  const acquisition: Acquisition | null = useMemo(() => {
    if (!acqScene || !observer || !selEntry || selEntry.norad !== acqScene.norad) return null;
    const pts = groundTrack(selEntry.rec, acqScene.tc - 1000, acqScene.tc + 1000, 1);
    if (pts.length < 2) return null;
    const a = pts[0];
    const b = pts[pts.length - 1];
    const kmN = (b.lat - a.lat) * 111.32;
    const kmE = ((((b.lng - a.lng + 540) % 360) - 180) * 111.32 * Math.cos((observer.lat * Math.PI) / 180));
    const len = Math.hypot(kmE, kmN);
    const url = scenePhotoUrl(acqScene.norad, acqScene.id, observer.lat, observer.lng, 640);
    if (!url || !len) return null;
    return { url: viaCache(url), box: placeBox(observer.lat, observer.lng), tc: acqScene.tc, heading: [kmE / len, kmN / len], vKmS: len / ((b.t - a.t) / 1000) };
  }, [acqScene, observer, selEntry]);
  acqRef.current = acquisition;

  const selection: MapSelection | null = useMemo(() => {
    if (!selEntry || !selLook || !observer) return null;
    const past = trackRaw.filter((p) => p.t <= simTime);
    const future = trackRaw.filter((p) => p.t >= simTime);
    const cur = { lat: selLook.lat, lng: selLook.lng };
    const startNear = observer.lng;
    const pastU = unwrapTrack([...past, cur], startNear);
    const futureU = unwrapTrack([cur, ...future], pastU[pastU.length - 1]?.[0] ?? startNear);
    const marks: MapSelection["marks"] = [];
    if (selPass && arcRaw && selPass.norad === selEntry.norad) {
      const at = (t: number) => arcRaw.reduce((b, p) => (Math.abs(p.t - t) < Math.abs(b.t - t) ? p : b), arcRaw[0]);
      if (selPass.rise) {
        const r = at(selPass.rise.t);
        marks.push({ kind: "rise", lat: r.lat, lng: r.lng, label: `Rises ${fmtTime(selPass.rise.t, tz)} · ${compass16(selPass.rise.azimuth)}` });
      }
      const m = at(selPass.max.t);
      marks.push({ kind: "max", lat: m.lat, lng: m.lng, label: `Highest ${Math.round(selPass.max.elevation)}° · ${fmtTime(selPass.max.t, tz)}` });
      if (selPass.set) {
        const s = at(selPass.set.t);
        marks.push({ kind: "set", lat: s.lat, lng: s.lng, label: `Sets ${fmtTime(selPass.set.t, tz)} · ${compass16(selPass.set.azimuth)}` });
      }
    }
    return {
      norad: selEntry.norad,
      title: nameOf(selEntry.norad),
      heading: (() => {
        const nxt = future.find((p) => p.t > simTime + 5_000);
        if (!nxt) return 0;
        const toR = Math.PI / 180;
        const y = Math.sin((nxt.lng - selLook.lng) * toR) * Math.cos(nxt.lat * toR);
        const x = Math.cos(selLook.lat * toR) * Math.sin(nxt.lat * toR) - Math.sin(selLook.lat * toR) * Math.cos(nxt.lat * toR) * Math.cos((nxt.lng - selLook.lng) * toR);
        return (Math.atan2(y, x) / toR + 360) % 360;
      })(),
      subtitle: `NORAD ${selEntry.norad} · ${Math.round(selLook.altKm).toLocaleString()} km · ${selLook.elevation > 0 ? `${Math.round(selLook.elevation)}° up` : "below horizon"}`,
      altKm: selLook.altKm,
      fan: (() => {
        const km = SKY_CATALOG.find((c) => c.norad === selEntry.norad)?.swathKm;
        const nxt = future.find((p) => p.t > simTime + 5_000);
        if (!km || !nxt) return null;
        const hd = bearing(selLook.lat, selLook.lng, nxt.lat, nxt.lng);
        const l = destination(selLook.lat, selLook.lng, hd - 90, km / 2);
        const r = destination(selLook.lat, selLook.lng, hd + 90, km / 2);
        return { left: [l.lng, l.lat] as [number, number], right: [r.lng, r.lat] as [number, number] };
      })(),
      lat: selLook.lat,
      lng: selLook.lng,
      elevation: selLook.elevation,
      past: pastU,
      future: futureU,
      arc: arcRaw ? unwrapTrack(arcRaw, observer.lng) : null,
      swath: (() => {
        const km = SKY_CATALOG.find((c) => c.norad === selEntry.norad)?.swathKm;
        if (!arcRaw || !km || arcRaw.length < 3) return null;
        const e = swathEdges(arcRaw, km);
        const ring = unwrapTrack([...e.left, ...e.right.slice().reverse()], observer.lng);
        return [...ring, ring[0]];
      })(),
      focus: (() => {
        if (!arcRaw || !selPass || arcRaw.length < 2) return null;
        const i = arcRaw.reduce((b, p, k) => (Math.abs(p.t - selPass.max.t) < Math.abs(arcRaw[b].t - selPass.max.t) ? k : b), 0);
        const a = arcRaw[Math.max(0, i - 1)];
        const b = arcRaw[Math.min(arcRaw.length - 1, i + 1)];
        const r = Math.PI / 180;
        const y = Math.sin((b.lng - a.lng) * r) * Math.cos(b.lat * r);
        const x = Math.cos(a.lat * r) * Math.sin(b.lat * r) - Math.sin(a.lat * r) * Math.cos(b.lat * r) * Math.cos((b.lng - a.lng) * r);
        return { lng: arcRaw[i].lng, lat: arcRaw[i].lat, bearing: (Math.atan2(y, x) / r + 360) % 360 };
      })(),
      marks,
      rings: [10, 30, 60].map((e) => ({ elevation: e, km: elevationRingRadiusKm(selLook.altKm, e) })),
    };
  }, [selEntry, selLook?.lat, selLook?.lng, trackRaw, arcRaw, selPass, observer, tz, nameOf]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── actions ──
  const choosePlace = useCallback((p: Place) => {
    setPlace(p);
    setPassId(null);
    setPasses(null);
    setMapClick(null);
    setInspect(null);
    setFrameKey(`place-${p.lat},${p.lng}`);
    setTab((t) => (t === "sat" ? "sat" : "now"));
  }, []);

  const selectSat = useCallback(
    (norad: number | null) => {
      setSelected(norad);
      setPassId(null);
      setMapClick(null);
      setInspect(null);
      if (norad) {
        setTab("sat");
        if (data && !data.notable.some((n) => n.norad === norad)) setExtra((x) => [...x.filter((n) => n !== norad), norad].slice(-5));
      }
    },
    [data],
  );

  const selectPass = useCallback((p: Pass, play = false) => {
    setSelected(p.norad);
    setPassId(p.id);
    setTab("sat");
    setLive(false);
    const start = (p.rise?.t ?? p.max.t - 5 * 60_000) - 60_000;
    setSimTime(start);
    simRef.current = start;
    setPlaying(play);
    if (play) setSpeed(30);
    setFollow(play); // a replay chases the satellite
    setFrameKey(`pass-${p.id}`);
  }, []);

  // A real photo picked from the gallery (or the clearest look): replay its
  // pass once it's calculated, widening the history to 30 days if needed.
  const [photoPick, setPhotoPick] = useState<PlacePhoto | null>(null);
  const [photoMiss, setPhotoMiss] = useState(false);
  const [photoHunt, setPhotoHunt] = useState(false);
  const pickPhoto = useCallback((p: PlacePhoto) => {
    setPhotoMiss(false);
    setPhotoPick(p);
  }, []);
  useEffect(() => {
    if (!photoPick || !passes) return;
    const hit = passes.find((p) => p.norad === photoPick.norad && Math.abs(p.max.t - photoPick.t) < 30 * 60_000);
    if (hit) {
      setPhotoPick(null);
      selectPass(hit, true);
    } else if (pastDays < 30) setPastDays(30);
    else if (!computingLong) {
      setPhotoPick(null);
      setPhotoMiss(true);
    }
  }, [photoPick, passes, pastDays, computingLong, selectPass]);
  // Archive photos of the place: which passes have a real picture (timeline "Image").
  const [archive, setArchive] = useState<PlacePhoto[]>([]);
  useEffect(() => {
    if (!observer) return;
    let gone = false;
    setArchive([]);
    latestPhotos(observer.lat, observer.lng)
      .then((ph) => !gone && setArchive(ph))
      .catch(() => {});
    return () => {
      gone = true;
    };
  }, [observer]);
  const categoryOf = useMemo(() => {
    const now = Date.now();
    const hasImage = (q: Pass) => (hasScenePhoto(q.norad) ? archive.some((a) => a.norad === q.norad && Math.abs(a.t - q.max.t) < 30 * 60_000) : hasPassImage(q.norad));
    const memo = new Map<string, ReturnType<typeof passCategory>>();
    return (q: Pass) => {
      if (!memo.has(q.id)) memo.set(q.id, passCategory(q, { hasImage, now }));
      return memo.get(q.id) ?? null;
    };
  }, [archive]);

  const seeClearest = useCallback(() => {
    if (!observer || photoHunt) return;
    setPhotoHunt(true);
    clearestPhoto(observer.lat, observer.lng)
      .then((p) => (p ? pickPhoto(p) : setPhotoMiss(true)))
      .catch(() => setPhotoMiss(true))
      .finally(() => setPhotoHunt(false));
  }, [observer, photoHunt, pickPhoto]);

  const scrub = useCallback((t: number) => {
    setLive(false);
    setSimTime(t);
    simRef.current = t;
  }, []);

  const goNow = useCallback(() => {
    const t = Date.now();
    setLive(true);
    setPlaying(false);
    setSpeed(1);
    setSimTime(t);
    simRef.current = t;
    setAnchor(t);
  }, []);

  const togglePlay = useCallback(() => {
    if (live) {
      setLive(false);
      setPlaying(false);
    } else setPlaying((p) => !p);
  }, [live]);

  const changeSpeed = useCallback(
    (s: number) => {
      setSpeed(s);
      if (live && s !== 1) {
        setLive(false);
        setPlaying(true);
      }
    },
    [live],
  );

  const toggleFavorite = () => {
    if (!place) return;
    const has = favorites.some((f) => f.lat === place.lat && f.lng === place.lng);
    const next = has ? favorites.filter((f) => !(f.lat === place.lat && f.lng === place.lng)) : [...favorites, place].slice(-12);
    setFavorites(next);
    try {
      localStorage.setItem(FAV_KEY, JSON.stringify(next));
    } catch {
      /* storage blocked */
    }
  };
  const isFav = !!place && favorites.some((f) => f.lat === place.lat && f.lng === place.lng);

  const shareUrl = () => `${location.origin}/sky/share${location.search}`;
  const share = async () => {
    try {
      if (navigator.share && matchMedia("(pointer: coarse)").matches) await navigator.share({ title: `Your sky · ${place?.name}`, url: shareUrl() });
      else {
        await navigator.clipboard.writeText(shareUrl());
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
      }
    } catch {
      /* cancelled or blocked: the URL bar holds the link */
    }
  };

  const pickFromMap = async (lat: number, lng: number) => {
    setMapClick(null);
    let name = `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=10&lat=${lat.toFixed(5)}&lon=${lng.toFixed(5)}`, { headers: { Accept: "application/json" } });
      if (r.ok) {
        const j = await r.json();
        const a = j?.address ?? {};
        name = a.city || a.town || a.village || a.suburb || a.county || a.state || j?.name || name;
      }
    } catch {
      /* keep coordinates as the name */
    }
    choosePlace({ lat: +lat.toFixed(4), lng: +lng.toFixed(4), name });
  };

  // ── hover detail (computed only for the hovered object) ──
  const hoverInfo = useMemo(() => {
    if (!hover || !data || !observer) return null;
    const e = data.byNorad.get(hover.norad);
    if (!e) return null;
    const l = look(e.rec, observer, simTime);
    if (!l) return null;
    const known = passes?.find((p) => p.norad === hover.norad && (p.rise?.t ?? -Infinity) <= simTime + 3 * 3_600_000 && p.max.t >= simTime - 60_000);
    const closest = known ? { t: known.max.t, rangeKm: known.max.rangeKm, elevation: known.max.elevation } : closestApproach(e.rec, observer, simTime);
    return { entry: e, look: l, closest };
  }, [hover?.norad, data, observer, Math.floor(simTime / 1000), passes]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── ground-track exploration: hover for time + place, click for details ──
  const trackPoint = useCallback(
    (lat: number, lng: number): TrackPointInfo | null => {
      if (!selEntry || !observer) return null;
      const rec = selEntry.rec;
      let arr: { t: number; lat: number; lng: number }[] | null = null;
      let bi = 0;
      let bd = Infinity;
      for (const cand of [trackRaw, arcRaw ?? []]) {
        for (let i = 0; i < cand.length; i++) {
          const d = centralAngleDeg(lat, lng, cand[i].lat, cand[i].lng);
          if (d < bd) {
            bd = d;
            arr = cand;
            bi = i;
          }
        }
      }
      if (!arr) return null;
      // refine the moment it passed over the point (ternary search between samples)
      let a = arr[Math.max(0, bi - 1)].t;
      let b = arr[Math.min(arr.length - 1, bi + 1)].t;
      const dist = (t: number) => {
        const l = look(rec, observer, t);
        return l ? centralAngleDeg(lat, lng, l.lat, l.lng) : Infinity;
      };
      for (let k = 0; k < 28; k++) {
        const m1 = a + (b - a) / 3;
        const m2 = b - (b - a) / 3;
        if (dist(m1) < dist(m2)) b = m2;
        else a = m1;
      }
      const t = (a + b) / 2;
      const l = look(rec, observer, t);
      const l0 = look(rec, observer, t - 500);
      const l1 = look(rec, observer, t + 500);
      if (!l || !l0 || !l1) return null;
      return {
        t,
        lat: l.lat,
        lng: l.lng,
        altKm: l.altKm,
        groundKmS: ((centralAngleDeg(l0.lat, l0.lng, l1.lat, l1.lng) * Math.PI) / 180) * 6371,
        heading: bearing(l0.lat, l0.lng, l1.lat, l1.lng),
        elevation: l.elevation,
        rangeKm: l.rangeKm,
      };
    },
    [selEntry, observer, trackRaw, arcRaw],
  );

  const onTrackHover = useCallback(
    (lat: number | null, lng: number | null, pt: { x: number; y: number } | null) => {
      if (lat == null || lng == null || !pt) return setTrackHover(null);
      const p = trackPoint(lat, lng);
      setTrackHover(p ? { ...p, ...pt } : null);
    },
    [trackPoint],
  );

  const onTrackClick = useCallback(
    async (lat: number, lng: number, pt: { x: number; y: number }) => {
      const p = trackPoint(lat, lng);
      if (!p) return;
      setTrackHover(null);
      setMapClick(null);
      setInspect({ ...p, ...pt, place: undefined });
      let found: { name: string; region: string | null; country: string | null } | null = null;
      try {
        const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=8&lat=${p.lat.toFixed(4)}&lon=${p.lng.toFixed(4)}`, { headers: { Accept: "application/json" } });
        const a = r.ok ? (await r.json())?.address : null;
        if (a) found = { name: a.city || a.town || a.village || a.municipality || a.county || a.state_district || a.state || a.country || "Unnamed area", region: a.state ?? a.region ?? null, country: a.country ?? null };
      } catch {
        /* offline: coordinates only */
      }
      setInspect((cur) => (cur && cur.t === p.t ? { ...cur, place: found } : cur));
    },
    [trackPoint],
  );

  // NASA publishes each day's true-colour mosaic a few hours after the
  // overpasses, so "today" falls back to yesterday.
  const imageryDate = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const d = new Date(simTime).toISOString().slice(0, 10);
    return d >= today ? new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10) : d;
  }, [Math.floor(simTime / 86_400_000)]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── render ──
  const mapProps: SkyMapProps | null =
    observer && MapView
      ? {
          observer,
          sats: dots,
          selection,
          hovered: hover?.norad ?? null,
          onHover: (n, pt) => setHover(n != null && pt ? { norad: n, x: pt.x, y: pt.y, fromMap: true } : null),
          onSelect: (n) => selectSat(n),
          onMapClick: (lat, lng, pt) => setMapClick({ lat, lng, ...pt }),
          frameKey,
          showHigh,
          basemap,
          imageryDate,
          satsNext: ahead.map,
          span: { t0: ahead.t0, t1: ahead.t1 },
          getTime: () => (live ? Date.now() : simRef.current),
          onTrackHover,
          onTrackClick,
          follow,
          onUserMove: () => setFollow(false),
          acquisition,
          covered: track ? { left: false, right: false, bottom: false } : { left: ui.place, right: ui.panel, bottom: ui.timeline },
          positionAt: selEntry ? positionAt : null,
        }
      : null;

  if (!place) {
    return (
      <div className="relative min-h-[100svh] bg-void px-6 pb-16 pt-28 sm:px-12">
        <div className="mx-auto max-w-2xl">
          <p className="eyebrow">Your sky · live orbits</p>
          <h1 className="mt-5 text-[clamp(2rem,1.2rem+3vw,3.5rem)] font-light leading-[1.05] tracking-tight">What&apos;s flying over you?</h1>
          <p className="mt-5 max-w-xl text-lg font-light leading-relaxed text-ink-2">
            Pick any place on Earth. See every satellite above it right now on real satellite imagery, what passed over in the last 24 hours, what comes next, and whether you can see it with your own eyes.
          </p>
          <div className="mt-10">
            <PlaceSearch onPick={choosePlace} />
          </div>
          {favorites.length > 0 && <Favorites list={favorites} onPick={choosePlace} />}
          {error && <p className="mt-6 text-sm text-danger">{error}</p>}
        </div>
      </div>
    );
  }

  const glass = "border border-line bg-void/80 backdrop-blur-md";
  // desktop: each floating panel can be hidden (slides off its edge) so the
  // globe gets the screen; everything stays mounted, so nothing resets
  const ease = "transition-[transform,opacity,left,right,bottom] duration-500 ease-[cubic-bezier(0.6,0,0.2,1)] motion-reduce:transition-none";
  const off = "lg:pointer-events-none lg:opacity-0";
  return (
    <div ref={rootRef} className={track ? "fixed inset-0 z-[80] bg-[#05080d]" : "relative bg-[#05080d] pt-16 lg:h-[100svh] lg:overflow-hidden"}>
      {/* ── the globe: full-bleed on desktop ── */}
      <div className={track ? "absolute inset-0" : "relative h-[60svh] lg:absolute lg:inset-0 lg:top-16 lg:h-auto"}>
        {mapProps && MapView ? <MapView {...mapProps} /> : mapErr ? <div className="absolute inset-0 grid place-items-center font-mono text-xs uppercase tracking-[0.2em] text-ink-4">The map couldn&apos;t load. Refresh to try again.</div> : <div className="sky-globe-skeleton" role="status" aria-label="Loading the globe" />}
        <HudFrame className={`max-lg:hidden ${hideInTrack}`} />
        {!data && !error && <Banner>Loading 16,000 orbits…</Banner>}
        {error && <Banner tone="danger">{error}</Banner>}

        {hover && hoverInfo && hover.fromMap && (
          <HoverCard x={hover.x} y={hover.y} norad={hover.norad} name={nameOf(hover.norad)} meta={data?.meta.get(hover.norad) ?? null} entry={hoverInfo.entry} look={hoverInfo.look} closest={hoverInfo.closest} simTime={simTime} tz={tz} />
        )}

        {mapClick && (
          <div className={`absolute z-20 -translate-x-1/2 p-3 text-sm shadow-xl ${glass}`} style={{ left: mapClick.x, top: mapClick.y + 12 }}>
            <p className="font-mono text-[10px] text-ink-4">
              {mapClick.lat.toFixed(4)}, {mapClick.lng.toFixed(4)}
            </p>
            <div className="mt-2 flex gap-2">
              <button type="button" onClick={() => pickFromMap(mapClick.lat, mapClick.lng)} className="btn btn-primary !px-3 !py-1.5 text-xs">
                Watch the sky from here
              </button>
              <button type="button" onClick={() => setMapClick(null)} className="px-2 text-ink-3 hover:text-ink" aria-label="Close">
                ×
              </button>
            </div>
          </div>
        )}

        {trackHover && !inspect && (
          <div className="pointer-events-none absolute z-20 border border-line-strong bg-void/90 px-2 py-1 font-mono text-[10px] text-ink-2 backdrop-blur" style={{ left: trackHover.x + 12, top: trackHover.y + 12 }}>
            {fmtTime(trackHover.t, tz, { weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })} · {trackHover.lat.toFixed(2)}, {trackHover.lng.toFixed(2)} · {Math.round(trackHover.altKm)} km · click to explore
          </div>
        )}
        {inspect && selEntry && (
          <div
            className={`absolute z-30 w-72 p-3 shadow-2xl ${glass}`}
            style={{ left: `max(8px, min(${inspect.x + 14}px, calc(100% - 296px)))`, top: `max(8px, min(${inspect.y - 60}px, calc(100% - 560px)))` }}
            role="dialog"
            aria-label="Ground track point"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-[9px] uppercase tracking-[0.22em] text-accent">Beneath {nameOf(selEntry.norad)}</p>
                <p className="mt-0.5 truncate text-lg font-light text-ink">{inspect.place === undefined ? "Locating…" : inspect.place ? inspect.place.name : "Open water"}</p>
                <p className="truncate font-mono text-[10px] text-ink-3">{[inspect.place?.region, inspect.place?.country].filter(Boolean).join(" · ") || `${inspect.lat.toFixed(3)}, ${inspect.lng.toFixed(3)}`}</p>
              </div>
              <button type="button" onClick={() => setInspect(null)} className="text-ink-3 hover:text-ink" aria-label="Close">
                ×
              </button>
            </div>
            <div className="mt-2">
              <TileView url={EOX_TILE} z={10} lat={inspect.lat} lng={inspect.lng} label="REFERENCE · SENTINEL-2" credit="EOX s2cloudless 2016 · CC BY 4.0" />
              <p className="mt-1 text-[10px] leading-snug text-ink-4">Cloud-free reference imagery of the ground below, not a photo taken by {nameOf(selEntry.norad)}.</p>
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 font-mono text-[11px] tabular-nums">
              <dt className="text-ink-4">Overhead at</dt>
              <dd className="text-right text-ink">{fmtTime(inspect.t, tz, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</dd>
              <dt className="text-ink-4">When</dt>
              <dd className="text-right text-ink">{inTime(inspect.t - simTime)}</dd>
              <dt className="text-ink-4">Position</dt>
              <dd className="text-right text-ink">
                {inspect.lat.toFixed(3)}, {inspect.lng.toFixed(3)}
              </dd>
              <dt className="text-ink-4">Altitude</dt>
              <dd className="text-right text-ink">{Math.round(inspect.altKm).toLocaleString()} km</dd>
              <dt className="text-ink-4">Ground speed</dt>
              <dd className="text-right text-ink">{inspect.groundKmS.toFixed(2)} km/s</dd>
              <dt className="text-ink-4">Heading</dt>
              <dd className="text-right text-ink">
                {compass16(inspect.heading)} · {Math.round(inspect.heading)}°
              </dd>
              <dt className="truncate text-ink-4">From {place.name}</dt>
              <dd className="text-right text-ink">{inspect.elevation > 0 ? `${Math.round(inspect.elevation)}° up · in view` : "below your horizon"}</dd>
              <dt className="text-ink-4">Distance</dt>
              <dd className="text-right text-ink">{Math.round(inspect.rangeKm).toLocaleString()} km</dd>
            </dl>
            <button
              type="button"
              onClick={() => {
                scrub(inspect.t);
                setInspect(null);
              }}
              className="btn btn-primary mt-3 w-full !py-1.5 text-xs"
            >
              Jump to this moment
            </button>
          </div>
        )}

        {/* place: top-left */}
        <div {...hidden(!ui.place)} className={`absolute left-3 top-3 z-30 w-[min(26rem,calc(100%-1.5rem))] px-4 py-3 lg:left-10 lg:top-10 ${glass} ${ease} ${hideInTrack} ${ui.place ? "" : `lg:-translate-x-[calc(100%+3rem)] ${off}`}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-[9px] uppercase tracking-[0.24em] text-accent">Your sky · observer</p>
              <h1 className="mt-1 truncate text-2xl font-light tracking-tight text-ink">{place.name}</h1>
              <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-ink-4">
                {Math.abs(place.lat).toFixed(4)}°{place.lat >= 0 ? "N" : "S"} {Math.abs(place.lng).toFixed(4)}°{place.lng >= 0 ? "E" : "W"}
                {info?.ok && ` · ${Math.round(info.heightKm * 1000)} m`} · {tz}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={toggleFavorite} aria-pressed={isFav} title={isFav ? "Remove from saved places" : "Save this place"} className={`border px-2 py-1 text-sm ${isFav ? "border-accent text-accent" : "border-line text-ink-3 hover:text-ink"}`}>
                {isFav ? "★" : "☆"}
              </button>
              <button type="button" onClick={share} className="border border-accent/60 bg-accent/10 px-2.5 py-1 font-mono text-[10px] uppercase tracking-[0.16em] text-accent hover:bg-accent/20">
                {copied ? "Copied" : "Share"}
              </button>
            </div>
          </div>
          <div className="mt-2">
            <PlaceSearch onPick={choosePlace} compact />
          </div>
          {favorites.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {favorites.map((f) => (
                <button key={`${f.lat},${f.lng}`} type="button" onClick={() => choosePlace(f)} className={`border px-2 py-0.5 text-xs ${f.lat === place.lat && f.lng === place.lng ? "border-accent/60 text-ink" : "border-line text-ink-3 hover:text-ink"}`}>
                  ★ {f.name}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* clock + imagery: top-right of the globe area */}
        <div className={`absolute right-3 top-3 z-20 flex flex-col items-end gap-2 lg:top-10 ${ease} ${hideInTrack} ${ui.panel ? "lg:right-[29rem]" : "lg:right-16"}`}>
          <div className="max-lg:hidden">
            <HudClock sceneTime={live ? null : simTime} />
          </div>
          <div className={`flex ${glass}`} role="group" aria-label="Map imagery">
            {(
              [
                ["night", "Night lights"],
                ["day", "Daylight"],
                ["date", `Seen ${imageryDate.slice(5)}`],
              ] as [Basemap, string][]
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setBasemap(k)}
                aria-pressed={basemap === k}
                title={k === "night" ? "NASA Black Marble: Earth at night" : k === "day" ? "Esri World Imagery: sharp daylight satellite photos" : `NASA VIIRS (NOAA-20): the real view of Earth on ${imageryDate}`}
                className={`px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] transition-colors ${basemap === k ? "bg-accent/15 text-accent" : "text-ink-3 hover:text-ink"}`}
              >
                {l}
              </button>
            ))}
            {selected && (
              <button
                type="button"
                onClick={() => setFollow((f) => !f)}
                aria-pressed={follow}
                title="Keep the camera on the selected satellite"
                className={`border-l border-line px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] ${follow ? "bg-accent/15 text-accent" : "text-ink-3 hover:text-ink"}`}
              >
                ◎ Follow
              </button>
            )}
          </div>
          {/* show / hide the floating panels (desktop) */}
          <div className={`flex max-lg:hidden ${glass}`} role="group" aria-label="Panels">
            {(
              [
                ["place", "Place"],
                ["panel", "Details"],
                ["timeline", "Timeline"],
                ["legend", "Legend"],
              ] as [keyof UiPanels, string][]
            ).map(([k, l]) => (
              <button
                key={k}
                type="button"
                onClick={() => setPanels((u) => ({ ...u, [k]: !u[k] }))}
                aria-pressed={ui[k]}
                title={`${ui[k] ? "Hide" : "Show"} the ${l.toLowerCase()} panel`}
                className={`px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] transition-colors ${ui[k] ? "text-ink-2 hover:text-ink" : "text-ink-4 line-through decoration-ink-4/60 hover:text-ink-2"}`}
              >
                {l}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setPanels(immersive ? UI_ALL : UI_NONE)}
              aria-pressed={immersive}
              title={immersive ? "Show all panels (H)" : "Hide all panels for a full view (H)"}
              className={`border-l border-line px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] transition-colors ${immersive ? "bg-accent/15 text-accent" : "text-ink-3 hover:text-ink"}`}
            >
              {immersive ? "⤡ Show all" : "⤢ Full view"}
            </button>
            <button
              type="button"
              onClick={enterTrack}
              title="Track view: the globe alone, full screen, following the satellite (F)"
              className="border-l border-line bg-accent/15 px-2.5 py-1.5 font-mono text-[10px] uppercase tracking-[0.14em] text-accent hover:bg-accent/25"
            >
              ◉ Track view
            </button>
          </div>
        </div>

        {track && (
          <div className="absolute bottom-6 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 border border-line bg-void/70 p-1 font-mono text-[10px] uppercase tracking-[0.14em] backdrop-blur-md">
            <span className="px-3 py-1.5 text-ink-2">{selected ? nameOf(selected) : "Click a satellite to track it"}</span>
            {selected && (
              <button type="button" onClick={() => setFollow((f) => !f)} aria-pressed={follow} className={`px-3 py-1.5 ${follow ? "bg-accent/15 text-accent" : "text-ink-3 hover:text-ink"}`}>
                ◎ Follow
              </button>
            )}
            <button type="button" onClick={exitTrack} className="px-3 py-1.5 text-ink-3 hover:text-ink">
              Exit · F
            </button>
          </div>
        )}

        {/* legend: bottom-left, above the timeline */}
        <div {...hidden(!ui.legend)} className={`absolute bottom-3 left-3 z-10 px-3 py-2 font-mono text-[10px] text-ink-3 max-sm:hidden lg:left-10 ${glass} ${ease} ${hideInTrack} ${ui.timeline ? "lg:bottom-[13.5rem]" : "lg:bottom-8"} ${ui.legend ? "" : `lg:-translate-x-[calc(100%+3rem)] ${off}`}`}>
          <div className="flex items-center gap-2">
            <span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-[#05080d] bg-ink shadow-[0_0_0_1px_#f2f5f8]" /> You ({place.name})
          </div>
          <div className="mt-1 flex items-center gap-2">
            Above you: <span className="inline-block h-2 w-2 rounded-full bg-[#4b5563]" /> low <span className="inline-block h-2 w-2 rounded-full bg-[#f2f5f8]" /> high <span className="inline-block h-2 w-2 rounded-full bg-accent" /> overhead
          </div>
          {selection ? (
            <div className="mt-1 flex items-center gap-2">
              <span className="inline-block h-0.5 w-4 bg-accent" /> pass · rings = 10° / 30° / 60° up
            </div>
          ) : (
            <div className="mt-1 flex items-center gap-2">
              <span className="inline-block w-4 border-t border-dashed border-ink" /> your horizon for low-orbit satellites (10° up)
            </div>
          )}
          <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-ink-2">
            <input type="checkbox" checked={showHigh} onChange={(e) => setShowHigh(e.target.checked)} className="accent-[#7cc4ff]" />
            Show geostationary & high orbits ({dots.filter((d) => d.altKm > 8000).length})
          </label>
        </div>

      </div>

      {/* ── panel: floating right on desktop ── */}
      <aside {...hidden(!ui.panel)} className={`relative z-20 flex flex-col lg:absolute lg:bottom-8 lg:right-8 lg:top-[6.5rem] lg:w-[26rem] lg:shadow-2xl ${glass} max-lg:border-x-0 ${ease} ${hideInTrack} ${ui.panel ? "" : `lg:translate-x-[calc(100%+3rem)] ${off}`}`}>
        <div className="flex border-b border-line" role="tablist">
          {(["now", "passes", "sat", "sky"] as Tab[]).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={`flex-1 border-b-2 px-2 py-2.5 font-mono text-[10px] uppercase tracking-[0.18em] transition-colors ${tab === t ? "border-accent text-ink" : "border-transparent text-ink-3 hover:text-ink"}`}
            >
              {t === "now" ? "Above now" : t === "passes" ? "Passes" : t === "sat" ? "Satellite" : "Sky"}
            </button>
          ))}
        </div>
        <div key={tab} className="sky-panel-in min-h-0 flex-1 overflow-y-auto p-4">
          {tab === "now" && observer && (
            <NowTab
              place={place}
              dots={dots}
              passes={passes}
              computing={computing}
              simTime={simTime}
              live={live}
              tz={tz}
              info={info}
              nameOf={nameOf}
              newestEpoch={data?.newestEpoch ?? null}
              onSelect={selectSat}
              onHover={(n) => setHover(n ? { norad: n, x: 0, y: 0, fromMap: false } : null)}
              onWatch={(p) => selectPass(p, true)}
            />
          )}
          {tab === "passes" && (
            <PassesTab observer={observer} passes={passes} computing={computing} computingLong={computingLong} pastDays={pastDays} onPastDays={setPastDays} simTime={simTime} tz={tz} info={info} nameOf={nameOf} selectedPassId={passId} notableCount={data?.notable.length ?? 0} onSelect={(p) => selectPass(p)} onWatch={(p) => selectPass(p, true)} onPickPhoto={pickPhoto} photoBusy={!!photoPick} photoMiss={photoMiss} />
          )}
          {tab === "sat" && (
            <SatelliteTab
              norad={selected}
              entry={selEntry}
              look={selLook}
              meta={selected ? data?.meta.get(selected) ?? null : null}
              name={selected ? nameOf(selected) : ""}
              passes={passes?.filter((p) => p.norad === selected) ?? null}
              computing={computing}
              selectedPassId={passId}
              observer={observer}
              simTime={simTime}
              tz={tz}
              info={info}
              onSelectPass={(p) => selectPass(p)}
              onWatch={(p) => selectPass(p, true)}
              onClear={() => selectSat(null)}
              pastDays={pastDays}
              longPending={computingLong}
              onClearest={seeClearest}
              replaying={playing && !live}
              onPickPhoto={pickPhoto}
            />
          )}
          {tab === "sky" && observer && <SkyTab observer={observer} simTime={simTime} tz={tz} info={info} passes={passes} nameOf={nameOf} onWatch={(p) => selectPass(p, true)} />}
        </div>
      </aside>

      {/* ── timeline: floating bottom-left on desktop ── */}
      <div {...hidden(!ui.timeline)} className={`relative z-10 lg:absolute lg:bottom-8 lg:left-10 ${ui.panel ? "lg:right-[29rem]" : "lg:right-8"} ${glass} max-lg:border-x-0 ${ease} ${hideInTrack} ${ui.timeline ? "" : `lg:translate-y-[calc(100%+3rem)] ${off}`}`}>
        <SkyTimelineBar
          from={from}
          to={to}
          now={now}
          simTime={simTime}
          live={live}
          playing={live || playing}
          speed={speed}
          tz={tz}
          lat={place.lat}
          lng={place.lng}
          passes={timelinePasses}
          names={nameOf}
          selectedNorad={selected}
          selectedPassId={passId}
          onScrub={scrub}
          onSelectPass={(p) => selectPass(p)}
          categoryOf={categoryOf}
          onPlay={togglePlay}
          onSpeed={changeSpeed}
          onNow={goNow}
          onStep={(ms) => scrub(simRef.current + ms)}
          onDate={(d) => {
            setLive(false);
            setPlaying(false);
            setAnchor(d);
            scrub(d);
          }}
        />
        <div className="flex items-center justify-between gap-4 border-t border-line px-3 py-1.5 font-mono text-[9px] uppercase tracking-[0.18em] text-ink-4">
          <span>
            <span className="text-ink-2">{data ? data.entries.length.toLocaleString() : "—"} objects</span> · CelesTrak / Space-Track TLEs
            {data?.newestEpoch ? ` · newest ${Math.max(0, Math.round((Date.now() - data.newestEpoch) / 3_600_000))} h old` : ""} · SGP4 in your browser
          </span>
          <span className="max-sm:hidden">{basemap === "night" ? "NASA Black Marble" : basemap === "day" ? "Esri World Imagery" : `NASA VIIRS · ${imageryDate}`}</span>
        </div>
      </div>
    </div>
  );
}

function Banner({ children, tone }: { children: React.ReactNode; tone?: "danger" }) {
  return (
    <div className={`absolute left-1/2 top-3 z-10 -translate-x-1/2 border bg-void/90 px-3 py-1.5 font-mono text-[10px] uppercase tracking-[0.18em] backdrop-blur ${tone === "danger" ? "border-danger/50 text-danger" : "border-line text-ink-3"}`} role="status">
      {children}
    </div>
  );
}

function Favorites({ list, onPick }: { list: Place[]; onPick: (p: Place) => void }) {
  return (
    <div className="mt-8">
      <p className="mb-2 font-mono text-[10px] uppercase tracking-[0.22em] text-ink-4">Saved places</p>
      <div className="flex flex-wrap gap-2">
        {list.map((f) => (
          <button key={`${f.lat},${f.lng}`} type="button" onClick={() => onPick(f)} className="border border-line-strong px-3 py-2 text-sm text-ink-2 hover:text-ink">
            ★ {f.name}
          </button>
        ))}
      </div>
    </div>
  );
}
