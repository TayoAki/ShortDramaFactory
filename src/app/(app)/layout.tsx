"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { api, money, useApi } from "@/lib/client";
import { Bar, cx } from "@/components/ui";

const NAV = [
  { href: "/", label: "Monitor" },
  { href: "/dramas", label: "Dramas" },
  { href: "/settings", label: "Settings" },
];

export default function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const { data } = useApi("me", 15000);
  const s = data?.studio;
  const used = s ? s.spent + s.pending : 0;
  return (
    <div className="min-h-screen md:grid md:grid-cols-[220px_1fr]">
      <aside className="sticky top-0 z-30 flex items-center gap-1 border-b border-line bg-panel px-3 py-2 md:h-screen md:flex-col md:items-stretch md:gap-0 md:border-b-0 md:border-r md:px-3 md:py-5">
        <Link href="/" className="mr-1 flex items-center gap-2.5 px-1 md:mb-6 md:mr-0 md:px-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icon.svg" alt="" className="size-7" />
          <span className="hidden text-sm font-semibold leading-tight md:block">Short Drama<br />Factory</span>
        </Link>
        <nav className="flex gap-1 md:flex-col">
          {NAV.map((n) => {
            const on = n.href === "/" ? path === "/" : path.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} aria-current={on ? "page" : undefined} className={cx("rounded-md px-2.5 py-2 text-sm font-medium md:px-3", on ? "bg-raised text-ink" : "text-dim hover:text-ink")}>
                {n.label}
              </Link>
            );
          })}
        </nav>
        <div className="ml-auto md:ml-0 md:mt-auto">
          {s && (
            <Link href="/settings" className="hidden rounded-md border border-line p-3 md:block hover:border-dim">
              <div className="flex items-baseline justify-between text-xs text-dim">
                <span>This month</span>
                <span className="font-mono text-ink">{money(used)}</span>
              </div>
              <div className="my-2"><Bar value={s.budget ? used / s.budget : 0} tone={used > s.budget * 0.9 ? "bad" : "accent"} /></div>
              <div className="text-xs text-dim">of {money(s.budget)} budget</div>
            </Link>
          )}
          <div className="px-1 md:mt-3">
            <div className="hidden truncate text-xs text-dim md:block">{data?.user?.email}</div>
            <div className="flex items-center gap-2.5 md:mt-1.5 md:gap-3">
              <button className="whitespace-nowrap text-xs text-dim hover:text-ink" onClick={() => { const dark = document.documentElement.classList.toggle("dark"); try { localStorage.setItem("sdf_theme", dark ? "dark" : "light"); } catch {} }}>
                <span className="md:hidden">Theme</span>
                <span className="hidden md:inline">Light / dark</span>
              </button>
              <button className="whitespace-nowrap text-xs text-dim hover:text-ink md:ml-auto" onClick={async () => { await api("auth/logout", { method: "POST" }); window.location.href = "/login"; }}>
                Sign out
              </button>
            </div>
          </div>
        </div>
      </aside>
      <main className="min-w-0 px-4 py-6 md:px-8 md:py-8">
        {s && !s.hasKey && path !== "/" && !path.startsWith("/settings") && (
          <Link href="/settings" className="mb-6 block rounded-lg border border-accent/40 bg-accent/10 px-4 py-3 text-sm">
            <b className="text-accent">Add your OpenRouter key to start making things.</b> <span className="text-dim">Planning works without it. Open Settings.</span>
          </Link>
        )}
        {children}
      </main>
    </div>
  );
}
