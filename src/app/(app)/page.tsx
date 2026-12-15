"use client";
import Link from "next/link";
import { useState } from "react";
import { ago, api, money, refresh, useApi } from "@/lib/client";
import { Bar, Button, Chip, Empty, Select } from "@/components/ui";
import { GettingStarted } from "@/components/getting-started";

type Job = { id: string; label: string; status: string; progress: number; detail: string; est_cents: number; cost_cents: number; error: string | null; finished_at: string; started_at: string | null; episode_id: string | null; drama_id: string | null; number?: number | null; drama?: string | null };

const link = (j: Job) => (j.episode_id && j.drama_id ? `/dramas/${j.drama_id}/episodes/${j.episode_id}` : j.drama_id ? `/dramas/${j.drama_id}` : null);
export default function Monitor() {
  const { data } = useApi("monitor", 2500);
  const [status, setStatus] = useState("all");
  if (!data) return <p className="text-sm text-dim">Loading the control room…</p>;
  const news: { episode_id: string; drama_id: string; number: number; drama: string; count: number; at: string; author: string; body: string }[] = data.comments ?? [];
  const running: Job[] = data.active.filter((j: Job) => j.status === "running");
  const queued: Job[] = data.active.filter((j: Job) => j.status === "queued");
  const queuedCost = queued.reduce((a, j) => a + j.est_cents, 0);
  const used = data.spent + data.pending;
  const count = (s: string) => data.recent.filter((j: Job) => j.status === s).length;
  const shownRecent: Job[] = status === "all" ? data.recent : data.recent.filter((j: Job) => j.status === status);
  const act = async (path: string) => { await api(path, { method: "POST" }); await refresh("monitor"); };

  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Monitor</h1>
        <p className="mt-1 text-sm text-dim">What the studio is making right now, what is waiting, and what it has cost.</p>
      </header>

      <GettingStarted setup={data.setup} />

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Making now" value={String(running.length)} />
        <Stat label="Waiting in line" value={String(queued.length)} sub={queued.length ? `about ${money(queuedCost)}` : undefined} />
        <Stat label="Finished, last 24 h" value={String(data.counts.done_24h)} sub={data.counts.failed_24h ? `${data.counts.failed_24h} failed` : undefined} bad={data.counts.failed_24h > 0} />
        <div className="rounded-xl border border-line bg-panel p-4">
          <div className="text-xs text-dim">Spent this month</div>
          <div className="mt-1 font-mono text-2xl">{money(data.spent)}</div>
          <div className="my-2"><Bar value={data.budget ? used / data.budget : 0} tone={used > data.budget * 0.9 ? "bad" : "accent"} /></div>
          <div className="text-xs text-dim">{money(data.budget)} budget{data.pending > 0 ? `, ${money(data.pending)} in progress` : ""}</div>
        </div>
      </section>

      {(data.failed.length > 0 || data.toPick.length > 0 || news.length > 0) && (
        <section data-region="needs-you" className="rounded-xl border border-line bg-panel p-4">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">Needs you</h2>
            <Chip tone={data.failed.length ? "bad" : "accent"}>{data.failed.length + data.toPick.length + news.length}</Chip>
          </div>
          {data.failed.length > 0 && (
            <div data-region="failed" className="mt-3">
              <h3 className="mb-2 text-xs font-medium text-dim">Failed</h3>
              <ul className="divide-y divide-line rounded-lg border border-line bg-bg">
                {data.failed.map((j: Job & { number: number | null; title: string | null; drama: string | null }) => (
                  <li key={j.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                    <div className="min-w-0 flex-1 basis-72">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-sm font-medium">{j.label}</span>
                        {j.drama && <span className="text-xs text-dim">{j.drama}{j.number ? ` · Episode ${j.number}` : ""}</span>}
                        <span className="text-xs text-dim">{j.finished_at ? ago(j.finished_at) : ""}</span>
                      </div>
                      {j.error && <p className="mt-0.5 text-sm text-bad">{j.error}</p>}
                    </div>
                    {link(j) && <Link href={link(j)!} className="inline-flex h-7 items-center rounded-md border border-line bg-raised px-2.5 text-xs font-medium hover:border-dim">{j.episode_id ? "Open episode" : "Open drama"}</Link>}
                    <Button small kind="ghost" onClick={() => act(`jobs/${j.id}/dismiss`)}>Dismiss</Button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {news.length > 0 && (
            <div data-region="new-comments" className="mt-3">
              <h3 className="mb-2 text-xs font-medium text-dim">New comments</h3>
              <ul className="divide-y divide-line rounded-lg border border-line bg-bg">
                {news.map((n) => (
                  <li key={n.episode_id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                    <div className="min-w-0 flex-1 basis-72">
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        <span className="text-sm font-medium">{n.count === 1 ? `${n.author} commented` : `${n.count} new comments`}</span>
                        <span className="text-xs text-dim">{n.drama} · Episode {n.number}</span>
                        <span className="text-xs text-dim">{ago(n.at)}</span>
                      </div>
                      <p className="mt-0.5 truncate text-sm text-dim">{n.count > 1 ? `${n.author}: ` : ""}{n.body}</p>
                    </div>
                    <Link href={`/dramas/${n.drama_id}/episodes/${n.episode_id}?comments`} className="inline-flex h-7 items-center rounded-md border border-line bg-raised px-2.5 text-xs font-medium hover:border-dim">Read and reply</Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {data.toPick.length > 0 && (
            <div className="mt-3">
              <h3 className="mb-2 text-xs font-medium text-dim">Waiting for your pick</h3>
              <div className="grid gap-3 sm:grid-cols-2">
                {data.toPick.map((e: { episode_id: string; drama_id: string; number: number; title: string; drama: string; shots: number }) => (
                  <Link key={e.episode_id} href={`/dramas/${e.drama_id}/episodes/${e.episode_id}`} className="rounded-lg border border-line bg-bg p-3 hover:border-accent">
                    <div className="text-xs text-dim">{e.drama}</div>
                    <div className="font-medium">Episode {e.number} · {e.title}</div>
                    <div className="mt-1 text-sm text-accent">{e.shots} {e.shots === 1 ? "shot has" : "shots have"} more than one take</div>
                  </Link>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <section>
        <h2 className="mb-3 text-sm font-semibold">Making now</h2>
        {running.length === 0 ? (
          <Empty title="Nothing is rendering">Queue pictures, videos or voices from an episode and they show up here while they run.</Empty>
        ) : (
          <ul className="space-y-2">
            {running.map((j) => (
              <li key={j.id} className="rounded-xl border border-line bg-panel p-4">
                <div className="flex items-center gap-3">
                  <JobName j={j} />
                  <span className="ml-auto text-xs text-dim">{j.detail || "Working"}</span>
                  <Button small kind="ghost" onClick={() => act(`jobs/${j.id}/cancel`)}>Stop</Button>
                </div>
                <div className="mt-3">{j.progress > 0 ? <Bar value={j.progress} /> : <div className="working h-1.5 rounded-full" />}</div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {queued.length > 0 && (
        <section>
          <div className="mb-3 flex items-center">
            <h2 className="text-sm font-semibold">Waiting in line</h2>
            <Button small kind="danger" className="ml-auto" onClick={() => act("jobs/cancel-all")}>Clear the line</Button>
          </div>
          <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
            {queued.slice(0, 30).map((j) => (
              <li key={j.id} className="flex items-center gap-3 px-4 py-2.5">
                <JobName j={j} />
                <span className="ml-auto font-mono text-xs text-dim">{j.est_cents ? `~${money(j.est_cents)}` : "free"}</span>
                <Button small kind="ghost" onClick={() => act(`jobs/${j.id}/cancel`)}>Remove</Button>
              </li>
            ))}
            {queued.length > 30 && <li className="px-4 py-2.5 text-sm text-dim">and {queued.length - 30} more</li>}
          </ul>
        </section>
      )}

      <section data-region="recent">
        <div data-region="recent-head" className="mb-3 flex items-center gap-3">
          <h2 className="text-sm font-semibold">Recent</h2>
          {data.recent.length > 0 && (
            <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)} className="ml-auto !h-8 !w-auto !py-0 text-xs">
              <option value="all">All statuses ({data.recent.length})</option>
              <option value="done">Done ({count("done")})</option>
              <option value="failed">Failed ({count("failed")})</option>
              <option value="canceled">Stopped ({count("canceled")})</option>
            </Select>
          )}
        </div>
        {data.recent.length === 0 ? (
          <p className="text-sm text-dim">Finished and failed jobs will be listed here.</p>
        ) : shownRecent.length === 0 ? (
          <p className="text-sm text-dim">No recent job has this status.</p>
        ) : (
          <ul className="divide-y divide-line rounded-xl border border-line bg-panel">
            {shownRecent.map((j: Job) => (
              <li key={j.id} className="px-4 py-2.5">
                <div className="flex items-center gap-3">
                  <JobName j={j} />
                  <Chip tone={j.status === "done" ? "good" : j.status === "failed" ? "bad" : "dim"}>{j.status === "done" ? "Done" : j.status === "failed" ? "Failed" : "Stopped"}</Chip>
                  <span className="ml-auto font-mono text-xs text-dim">{j.cost_cents ? money(j.cost_cents) : ""}</span>
                  <span className="w-20 text-right text-xs text-dim">{j.finished_at ? ago(j.finished_at) : ""}</span>
                </div>
                {j.error && <p className="mt-1 text-sm text-bad">{j.error}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function JobName({ j }: { j: Job }) {
  const href = link(j);
  const where = j.drama ? `${j.drama}${j.number ? ` · Episode ${j.number}` : ""}` : "";
  return (
    <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
      {href ? <Link href={href} className="truncate text-sm font-medium hover:text-accent">{j.label}</Link> : <span className="truncate text-sm font-medium">{j.label}</span>}
      {where && <span className="truncate text-xs text-dim">{where}</span>}
    </span>
  );
}

function Stat({ label, value, sub, bad }: { label: string; value: string; sub?: string; bad?: boolean }) {
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <div className="text-xs text-dim">{label}</div>
      <div className="mt-1 font-mono text-2xl">{value}</div>
      {sub && <div className={bad ? "mt-1 text-xs text-bad" : "mt-1 text-xs text-dim"}>{sub}</div>}
    </div>
  );
}
