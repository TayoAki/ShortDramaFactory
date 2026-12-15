"use client";
import { useState } from "react";
import { api, useApi } from "@/lib/client";
import { Button, ErrorNote, Field, Input, useAction } from "@/components/ui";

type Step = "email" | "login" | "signup" | "verify" | "reset";

export default function Login() {
  // One form for both cases: email first, then a password, with creating a studio one link away on that step.
  // "verify" finishes a sign-up and "reset" sets a new password; both ask for the code sent by email.
  const [step, setStep] = useState<Step>("email");
  const [f, setF] = useState({ name: "", email: "", password: "", code: "" });
  const { data: config } = useApi<{ mail: boolean }>("auth/config");
  const a = useAction();
  const resend = useAction();
  const [resent, setResent] = useState(false);
  const go = (s: Step, keep: Partial<typeof f> = {}) => { setStep(s); setF({ ...f, password: "", code: "", ...keep }); a.setError(""); resend.setError(""); setResent(false); };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void a.run(async () => {
      if (step === "email") return go("login");
      if (step === "signup") {
        const r = await api<{ verify?: boolean }>("auth/signup", { body: f });
        // The answer is the same for a new address and for one that already has a studio.
        if (r.verify) return go("verify", { password: f.password });
      } else if (step === "verify") await api("auth/verify", { body: { email: f.email, code: f.code } });
      else if (step === "reset") await api("auth/reset", { body: { email: f.email, code: f.code, password: f.password } });
      else await api("auth/login", { body: f });
      window.location.href = "/";
    });
  };
  const sendAgain = () => resend.run(async () => {
    await api(step === "verify" ? "auth/signup" : "auth/forgot", { body: f });
    setResent(true);
  });
  const forgot = () => a.run(async () => { await api("auth/forgot", { body: { email: f.email } }); go("reset"); });

  const coded = step === "verify" || step === "reset";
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
                <button type="button" className="text-xs font-medium text-dim hover:text-ink" onClick={() => go("email")}>Change</button>
              </div>
              {coded && (
                <div data-region="code">
                  <h2 className="text-base font-semibold">Check your email</h2>
                  <p className="mt-1 text-sm text-dim">
                    {step === "verify" ? "We sent a six-digit code to this address. Type it to finish creating your studio." : "If this address has a studio, we sent it a six-digit code. Type it and choose a new password."}
                  </p>
                  <div className="mt-4">
                    <Field label="Code">
                      <Input required autoFocus inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.replace(/\D/g, "") })} autoComplete="one-time-code" className="font-mono text-lg tracking-[0.4em]" />
                    </Field>
                  </div>
                </div>
              )}
              {step === "signup" && (
                <Field label="Your name">
                  <Input autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" />
                </Field>
              )}
              {step !== "verify" && (
                <Field label={step === "reset" ? "New password" : "Password"} hint={step === "login" ? undefined : "At least 8 characters."}>
                  <Input type="password" required autoFocus={step === "login"} minLength={step === "login" ? undefined : 8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete={step === "login" ? "current-password" : "new-password"} />
                </Field>
              )}
              {step === "login" && config?.mail && (
                <button type="button" data-region="forgot" className="text-sm text-dim hover:text-ink" onClick={forgot}>Forgot password?</button>
              )}
            </>
          )}
          <ErrorNote>{a.error || resend.error}</ErrorNote>
          <Button kind="primary" type="submit" busy={a.busy} className="w-full">
            {step === "email" ? "Continue" : step === "login" ? "Sign in" : step === "signup" ? "Create studio" : step === "verify" ? "Verify code" : "Set new password"}
          </Button>
        </form>
        {(step === "login" || step === "signup") && (
          <button data-region="switch" className="mt-5 text-sm text-dim hover:text-ink" onClick={() => go(step === "login" ? "signup" : "login")}>
            {step === "login" ? "New here? Create a studio" : "Have an account? Sign in"}
          </button>
        )}
        {coded && (
          <div className="mt-5 flex items-center gap-3 text-sm text-dim">
            <button className="hover:text-ink disabled:opacity-50" disabled={resend.busy} onClick={sendAgain}>Resend code</button>
            {resent && <span role="status" className="text-good">Sent</span>}
            {step === "reset" && <button className="ml-auto hover:text-ink" onClick={() => go("login")}>Back to sign in</button>}
          </div>
        )}
      </div>
    </main>
  );
}
