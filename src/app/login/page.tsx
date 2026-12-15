"use client";
import { use, useState } from "react";
import { api } from "@/lib/client";
import { Button, ErrorNote, Field, Input, useAction } from "@/components/ui";

export default function Login({ searchParams }: { searchParams: Promise<{ link?: string }> }) {
  const expired = use(searchParams).link === "expired";
  // One form for both cases: email first, then a password, with creating a studio one link away on that step.
  const [step, setStep] = useState<"email" | "login" | "signup" | "sent">("email");
  const [f, setF] = useState({ name: "", email: "", password: "" });
  const a = useAction();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      if (step === "email") {
        // The password step is the same for every email, so the page never shows whether one has a studio.
        setStep("login");
        return;
      }
      const r = await api<{ verify?: boolean }>(`auth/${step === "sent" ? "signup" : step}`, { body: f });
      if (r.verify) {
        // The answer is the same for a new address and for one that already has a studio.
        setStep("sent");
        return;
      }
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
        {expired && step === "email" && <p className="mt-5 text-sm text-dim">That link has expired or was already used. Enter your email to start again.</p>}
        {step === "sent" && (
          <form data-region="sent" onSubmit={submit} className="mt-7">
            <h2 className="text-base font-semibold">Check your email</h2>
            <p className="mt-1.5 text-sm text-dim">We sent a link to <span className="text-ink">{f.email}</span>. Open it to finish creating your studio. The link works for one hour.</p>
            <div className="mt-4"><ErrorNote>{a.error}</ErrorNote></div>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button type="submit" busy={a.busy}>Resend email</Button>
              <button type="button" className="text-sm text-dim hover:text-ink" onClick={() => { setStep("email"); setF({ ...f, password: "" }); a.setError(""); }}>Use a different email</button>
            </div>
          </form>
        )}
        <form onSubmit={submit} className={step === "sent" ? "hidden" : "mt-7 space-y-4"}>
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
        {(step === "login" || step === "signup") && (
          <button data-region="switch" className="mt-5 text-sm text-dim hover:text-ink" onClick={() => { setStep(step === "login" ? "signup" : "login"); a.setError(""); }}>
            {step === "login" ? "New here? Create a studio" : "Have an account? Sign in"}
          </button>
        )}
      </div>
    </main>
  );
}
