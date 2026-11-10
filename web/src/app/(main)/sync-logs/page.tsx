"use client";
export const runtime = "edge";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PageHeader, Chip } from "@/components/ui";
import { apiFetch } from "@/lib/clientApi";

interface SyncLog {
  id: string;
  timestamp: string;
  job_name: string;
  status: string;
  records_added: number;
  records_updated: number;
  details: Record<string, any> | null;
}

export default function SyncLogsPage() {
  const [logs, setLogs] = useState<SyncLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [filterQuery, setFilterQuery] = useState("");
  const [filterStatus, setFilterStatus] = useState<"all" | "success" | "failure">("all");

  const limit = 20;

  const fetchLogs = (currentPage = page, currentQuery = filterQuery, currentStatus = filterStatus) => {
    setLoading(true);
    const offset = (currentPage - 1) * limit;
    const params = new URLSearchParams({
      limit: limit.toString(),
      offset: offset.toString(),
      query: currentQuery,
      status: currentStatus
    });

    apiFetch(`/api/v1/sync-logs?${params.toString()}`)
      .then((r) => (r.ok ? r.json() : { total: 0, data: [] }))
      .then((res: { total: number, data: SyncLog[] }) => {
        setLogs(res.data || []);
        setTotal(res.total || 0);
      })
      .catch(() => {
        setLogs([]);
        setTotal(0);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    fetchLogs(page, filterQuery, filterStatus);
  }, [page, filterStatus]);

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setPage(1);
    fetchLogs(1, filterQuery, filterStatus);
  };

  const toggleExpand = (id: string) => {
    setExpandedId(expandedId === id ? null : id);
  };

  // Calculate Overview Stats for the current view
  const lastSync = logs[0];
  const totalSuccess = logs.filter((l) => l.status === "success").length;
  const totalFailure = logs.filter((l) => l.status === "failure").length;
  const totalAdded = logs.reduce((sum, l) => sum + (l.records_added || 0), 0);
  const totalUpdated = logs.reduce((sum, l) => sum + (l.records_updated || 0), 0);
  const totalPages = Math.ceil(total / limit) || 1;

  // Group formatting for badges
  const getJobBadgeColor = (name: string) => {
    if (name.startsWith("tle-")) return "border-accent-blue/30 text-accent-blue";
    if (name === "launches") return "border-purple-500/30 text-purple-400";
    if (name === "news") return "border-emerald-500/30 text-success";
    if (name === "refresh-run") return "border-accent/30 text-accent";
    return "border-line text-ink-3";
  };

  // Long lists are stored capped (first 100 names) with the real length in
  // `<key>_total`; show the true count and say when the list is a sample.
  const renderItemList = (title: string, items: string[], type: "added" | "updated", total?: number) => {
    if (!items || items.length === 0) return null;
    const titleColor = type === "added" ? "text-success/80" : "text-accent-blue";
    const count = total ?? items.length;
    return (
      <div className="mt-4">
        <h4 className={`text-[10px] uppercase tracking-widest ${titleColor} font-semibold mb-2`}>
          {title} ({count.toLocaleString()}){count > items.length && ` · first ${items.length} shown`}
        </h4>
        <div className="max-h-40 overflow-y-auto bg-black/60 border border-line p-2.5 rounded divide-y divide-line space-y-1 font-sans text-xs">
          {items.map((item, index) => (
            <div key={index} className="py-1">
              <Link 
                href={`/search?q=${encodeURIComponent(item)}`}
                className="text-ink hover:text-accent transition-colors underline decoration-white/20 hover:decoration-accent underline-offset-2"
              >
                {item}
              </Link>
            </div>
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="Database & Operations Telemetry"
        title="Sync Audit Logs"
        meta={
          <span className="flex items-center gap-2">
            <Chip tone="accent">System Status: Nominal</Chip>
            <Chip>{logs.length} jobs recorded</Chip>
          </span>
        }
      />

      {/* ── Overview Cards ── */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="border border-line bg-white/[0.015] p-5 flex flex-col justify-between">
          <span className="text-[10px] uppercase tracking-wider text-ink-4 font-mono">Last Run Status</span>
          {lastSync ? (
            <div className="flex items-center gap-2.5 mt-2">
              <span className={`w-3 h-3 rounded-full ${lastSync.status === "success" ? "bg-success animate-pulse" : "bg-danger animate-ping"}`} />
              <span className="text-lg font-light uppercase tracking-wider text-white">
                {lastSync.status === "success" ? "Succeeded" : "Failed"}
              </span>
            </div>
          ) : (
            <span className="text-lg font-light text-ink-4 mt-2">No Runs</span>
          )}
          <span className="text-[10px] font-mono text-ink-4 mt-1">
            {lastSync ? new Date(lastSync.timestamp).toLocaleString() : "—"}
          </span>
        </div>

        <div className="border border-line bg-white/[0.015] p-5 flex flex-col justify-between">
          <span className="text-[10px] uppercase tracking-wider text-ink-4 font-mono">Job Success Rate</span>
          <div className="text-2xl font-light text-white mt-2">
            {logs.length > 0 ? `${Math.round((totalSuccess / logs.length) * 100)}%` : "—"}
          </div>
          <span className="text-[10px] font-mono text-ink-4 mt-1">
            {totalSuccess} OK / {totalFailure} failed
          </span>
        </div>

        <div className="border border-line bg-white/[0.015] p-5 flex flex-col justify-between">
          <span className="text-[10px] uppercase tracking-wider text-ink-4 font-mono">New Data Synced</span>
          <div className="text-2xl font-light text-success mt-2">
            +{totalAdded.toLocaleString()}
          </div>
          <span className="text-[10px] font-mono text-ink-4 mt-1">
            records inserted (last 80 steps)
          </span>
        </div>

        <div className="border border-line bg-white/[0.015] p-5 flex flex-col justify-between">
          <span className="text-[10px] uppercase tracking-wider text-ink-4 font-mono">Updates Applied</span>
          <div className="text-2xl font-light text-accent-blue mt-2">
            {totalUpdated.toLocaleString()}
          </div>
          <span className="text-[10px] font-mono text-ink-4 mt-1">
            records updated (last 80 steps)
          </span>
        </div>
      </div>

      {/* ── Filters ── */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 border border-line bg-surface p-4">
        <form onSubmit={handleSearch} className="relative w-full sm:w-72 flex gap-2">
          <input
            type="text"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Search by job name or error..."
            className="w-full bg-black/60 border border-line-strong px-3 py-2 text-xs text-white placeholder-white/30 outline-none focus:border-accent"
          />
          <button type="submit" className="px-3 py-2 bg-white/10 hover:bg-white/20 text-white text-xs border border-line-strong transition-colors">
            Search
          </button>
        </form>

        <div className="flex items-center gap-2 self-stretch sm:self-auto justify-end">
          <span className="text-[10px] font-mono uppercase text-ink-4 mr-2">Filter status</span>
          {(["all", "success", "failure"] as const).map((st) => (
            <button
              key={st}
              onClick={() => { setFilterStatus(st); setPage(1); }}
              className={`text-[10px] uppercase tracking-wider px-2.5 py-1 border transition-colors ${
                filterStatus === st
                  ? "bg-white text-black border-white"
                  : "border-line text-ink-2 hover:text-white hover:border-white/30"
              }`}
            >
              {st}
            </button>
          ))}
          <button
            onClick={() => fetchLogs(page, filterQuery, filterStatus)}
            disabled={loading}
            className="text-[10px] uppercase tracking-wider px-3 py-1 bg-white/[0.06] border border-line-strong hover:bg-white/10 text-white transition-colors ml-4"
          >
            {loading ? "Syncing..." : "Refresh"}
          </button>
        </div>
      </div>

      {/* ── Audit Logs List ── */}
      <div className="border border-line bg-surface divide-y divide-line">
        {logs.map((log) => {
          const isExpanded = expandedId === log.id;
          const hasDetails = log.details && Object.keys(log.details).length > 0;
          const relativeTime = new Date(log.timestamp).toLocaleString();
          const detailsList = log.details || {};

          return (
            <div key={log.id} className="transition-colors hover:bg-white/[0.005]">
              <div
                onClick={() => toggleExpand(log.id)}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 cursor-pointer"
              >
                <div className="flex items-start gap-4">
                  <span
                    className={`text-[9px] font-mono tracking-widest uppercase border px-2 py-0.5 mt-0.5 shrink-0 ${getJobBadgeColor(
                      log.job_name
                    )}`}
                  >
                    {log.job_name}
                  </span>
                  <div className="min-w-0">
                    <div className="text-sm font-light text-white flex items-center gap-2">
                      {log.job_name === "refresh-run" ? "Refresh Job Execution" : `Sync Step: ${log.job_name}`}
                      <span className="text-ink-4 font-mono text-[10px]">· {relativeTime}</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-6 shrink-0 font-mono text-xs">
                  <div className="flex gap-4">
                    <span className={log.records_added > 0 ? "text-success" : "text-ink-4"}>
                      +{log.records_added}
                    </span>
                    <span className={log.records_updated > 0 ? "text-accent-blue" : "text-ink-4"}>
                      {log.records_updated} mod
                    </span>
                  </div>

                  <span
                    className={`text-[9px] uppercase tracking-widest px-2 py-0.5 border ${
                      log.status === "success"
                        ? "border-emerald-500/20 text-success"
                        : "border-danger/20 text-danger animate-pulse"
                    }`}
                  >
                    {log.status}
                  </span>
                  <span className="text-ink-4">{isExpanded ? "▲" : "▼"}</span>
                </div>
              </div>

              {/* Expanded details section */}
              {isExpanded && (
                <div className="p-5 bg-black/40 border-t border-line space-y-4 text-xs font-mono text-ink-2">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <h4 className="text-[10px] uppercase tracking-widest text-ink-4 font-semibold mb-1">
                        Step Telemetry
                      </h4>
                      <div className="space-y-1">
                        <div>Step Name: <span className="text-white">{log.job_name}</span></div>
                        <div>Status: <span className={log.status === "success" ? "text-success" : "text-danger"}>{log.status}</span></div>
                        <div>Timestamp: <span className="text-white">{log.timestamp}</span></div>
                        {detailsList.duration_seconds !== undefined && (
                          <div>Duration: <span className="text-accent">{detailsList.duration_seconds} seconds</span></div>
                        )}
                      </div>
                    </div>

                    {/* Metadata details mapping */}
                    <div>
                      <h4 className="text-[10px] uppercase tracking-widest text-ink-4 font-semibold mb-1">
                        Transfer Details
                      </h4>
                      <div className="space-y-1">
                        {log.job_name.startsWith("tle-") && (
                          <>
                            <div>Group: <span className="text-white">{log.job_name.replace("tle-", "")}</span></div>
                            <div>Source API: <span className="text-white">CelesTrak GP-Data</span></div>
                            {detailsList.total_fetched !== undefined && (
                              <div>Total TLEs fetched: <span className="text-white">{detailsList.total_fetched}</span></div>
                            )}
                            {detailsList.tle_snapshots_added !== undefined && (
                              <div>Snapshots created: <span className="text-white">{detailsList.tle_snapshots_added}</span></div>
                            )}
                          </>
                        )}
                        {log.job_name === "launches" && (
                          <>
                            <div>Source API: <span className="text-white">Launch Library 2 (LL2)</span></div>
                            <div>Lookback Window: <span className="text-white">45 days</span></div>
                          </>
                        )}
                        {log.job_name === "news" && (
                          <>
                            <div>Source API: <span className="text-white">Spaceflight News API (SNAPI)</span></div>
                            {detailsList.links_created !== undefined && (
                              <div>Links created: <span className="text-white">{detailsList.links_created}</span></div>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Added/Updated Items Lists for Flat Structure (e.g. news, tle-*) */}
                  {renderItemList("Added Records", detailsList.added_items, "added", detailsList.added_items_total)}
                  {renderItemList("Updated Records", detailsList.updated_items, "updated", detailsList.updated_items_total)}

                  {/* Launches detailed statistics & Nested Lists */}
                  {log.job_name === "launches" && detailsList.agencies && (
                    <div className="space-y-4">
                      <div className="space-y-3">
                        <h4 className="text-[10px] uppercase tracking-widest text-ink-4 font-semibold">
                          Component Counts
                        </h4>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                          {["agencies", "rockets", "launch_sites", "launches"].map((k) => {
                            const val = detailsList[k] || { added: 0, updated: 0 };
                            return (
                              <div key={k} className="border border-line bg-black/20 p-2 text-center">
                                <span className="text-[9px] uppercase tracking-wider text-ink-4 block">{k}</span>
                                <span className="text-success font-bold">+{val.added || 0}</span>
                                <span className="text-ink-4 text-[10px] ml-1">/</span>
                                <span className="text-accent-blue font-bold ml-1">{val.updated || 0}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Render nested lists for launches job */}
                      <div className="space-y-4">
                        {["agencies", "rockets", "launch_sites", "launches"].map((k) => {
                          const val = detailsList[k];
                          if (!val || !val.details) return null;
                          const titleAdded = `Added ${k.replace('_', ' ')}`;
                          const titleUpdated = `Updated ${k.replace('_', ' ')}`;
                          return (
                            <div key={`lists-${k}`}>
                              {renderItemList(titleAdded, val.details.added_items, "added", val.details.added_items_total)}
                              {renderItemList(titleUpdated, val.details.updated_items, "updated", val.details.updated_items_total)}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Error Output */}
                  {detailsList.error && (
                    <div className="border border-danger/20 bg-danger/5 p-3 text-danger mt-4">
                      <div className="text-[10px] uppercase tracking-widest font-semibold mb-1">Execution Error</div>
                      <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed">{detailsList.error}</pre>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}

        {logs.length === 0 && (
          <div className="text-center py-16 text-ink-4 text-xs italic">
            No matching database sync logs found
          </div>
        )}
        
        {/* Pagination Controls */}
        {totalPages > 1 && (
          <div className="p-4 flex items-center justify-between border-t border-line bg-black/40">
            <span className="text-[10px] font-mono text-ink-4 uppercase tracking-widest">
              Page {page} of {totalPages} ({total} total records)
            </span>
            <div className="flex gap-2">
              <button 
                onClick={() => setPage(Math.max(1, page - 1))}
                disabled={page === 1}
                className="px-3 py-1 bg-white/5 hover:bg-white/10 text-[10px] uppercase tracking-widest text-white transition-colors disabled:opacity-30 border border-line"
              >
                Previous
              </button>
              <button 
                onClick={() => setPage(Math.min(totalPages, page + 1))}
                disabled={page === totalPages}
                className="px-3 py-1 bg-white/5 hover:bg-white/10 text-[10px] uppercase tracking-widest text-white transition-colors disabled:opacity-30 border border-line"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

