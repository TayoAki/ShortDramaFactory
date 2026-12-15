"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { Button, ErrorNote, Field, Input, useAction } from "@/components/ui";

export default function Login() {
  // One form for both cases: the email decides whether the next step signs in or creates a studio.
  const [step, setStep] = useState<"email" | "login" | "signup">("email");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const a = useAction();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      if (step === "email") {
        const r = await api<{ exists: boolean }>("auth/check", { body: { email: f.email } });
        setStep(r.exists ? "login" : "signup");
        return;
      }
      await api(`auth/${step}`, { body: f });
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
          {step === "email" ? (
            <Field label="Email" hint="Enter your email to sign in or create a studio.">
              <Input type="email" required autoFocus value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" />
            </Field>
          ) : (
            <>
              <div data-region="email-set" className="flex items-center gap-3 rounded-md border border-line bg-raised px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate">{f.email}</span>
                <button type="button" className="text-xs font-medium text-dim hover:text-ink" onClick={() => { setStep("email"); setF({ ...f, password: "" }); a.setError(""); }}>Change</button>
              </div>
              {step === "signup" && (
                <>
                  <p className="text-sm text-dim">No studio uses this email yet, so this creates one.</p>
                  <Field label="Your name">
                    <Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" />
                  </Field>
                </>
              )}
              <Field label="Password" hint={step === "signup" ? "At least 8 characters." : undefined}>
                <Input type="password" required autoFocus={step === "login"} minLength={step === "signup" ? 8 : undefined} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete={step === "signup" ? "new-password" : "current-password"} />
              </Field>
            </>
          )}
          <ErrorNote>{a.error}</ErrorNote>
          <Button kind="primary" type="submit" busy={a.busy} className="w-full">
            {step === "email" ? "Continue" : step === "login" ? "Sign in" : "Create studio"}
          </Button>
        </form>
      </div>
    </main>
  );
}
