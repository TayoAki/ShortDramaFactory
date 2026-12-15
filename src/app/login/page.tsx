"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Button, ErrorNote, Field, Input, useAction } from "@/components/ui";

export default function Login() {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const a = useAction();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      await api(`auth/${mode}`, { body: f });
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
        <form onSubmit={submit} className="mt-7 space-y-4">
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
        <button className="mt-5 text-sm text-dim hover:text-ink" onClick={() => { setMode(mode === "login" ? "signup" : "login"); a.setError(""); }}>
          {mode === "login" ? "New here? Create a studio" : "Have an account? Sign in"}
        </button>
      </div>
    </main>
  );
}
