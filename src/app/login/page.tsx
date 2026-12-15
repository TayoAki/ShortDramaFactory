"use client";
import { use, useState } from "react";
import { api } from "@/lib/client";
import { Button, ErrorNote, Field, Input, cx, useAction } from "@/components/ui";

export default function Login({ searchParams }: { searchParams: Promise<{ signin?: string }> }) {
  // Someone who has signed in on this browser before is sent here with ?signin=1; a first visit opens on creating a studio.
  const [mode, setMode] = useState<"login" | "signup">(use(searchParams).signin ? "login" : "signup");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const a = useAction();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      await api(`auth/${mode}`, { body: f });
      window.localStorage.setItem("sdf_returning", "1");
      window.location.href = "/";
    });
  };
  return (
    <main className="grid min-h-screen place-items-center px-5 py-10">
      <div className="w-full max-w-sm">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/icon.svg" alt="" className="mb-5 size-11" />
        <h1 className="text-2xl font-semibold tracking-tight">Short Drama Factory</h1>
        <p className="mt-1.5 text-sm text-dim">Plan a series, make every shot, and export finished vertical episodes from one control room.</p>
        <div role="tablist" className="mt-7 grid grid-cols-2 border-b border-line">
          {([["signup", "Create studio"], ["login", "Sign in"]] as const).map(([m, label]) => (
            <button key={m} role="tab" aria-selected={mode === m} onClick={() => { setMode(m); a.setError(""); }} className={cx("-mb-px border-b-2 py-2.5 text-sm font-medium", mode === m ? "border-accent text-ink" : "border-transparent text-dim hover:text-ink")}>
              {label}
            </button>
          ))}
        </div>
        <form onSubmit={submit} className="mt-5 space-y-4">
          {mode === "signup" && (
            <Field label="Your name">
              <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" />
            </Field>
          )}
          <Field label="Email">
            <Input type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" />
          </Field>
          <Field label="Password" hint={mode === "signup" ? "At least 8 characters." : undefined}>
            <Input type="password" required minLength={mode === "signup" ? 8 : undefined} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete={mode === "signup" ? "new-password" : "current-password"} />
          </Field>
          <ErrorNote>{a.error}</ErrorNote>
          <Button kind="primary" type="submit" busy={a.busy} className="w-full">
            {mode === "login" ? "Sign in" : "Create studio"}
          </Button>
        </form>
      </div>
    </main>
  );
}
