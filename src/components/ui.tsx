"use client";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";

const cx = (...a: (string | false | null | undefined)[]) => a.filter(Boolean).join(" ");
export { cx };

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "plain" | "ghost" | "danger"; small?: boolean; busy?: boolean };
export function Button({ kind = "plain", small, busy, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
        small ? "h-7 px-2.5 text-xs" : "h-9 px-3.5 text-sm",
        kind === "primary" && "bg-accent text-accent-ink hover:brightness-110",
        kind === "plain" && "bg-raised text-ink border border-line hover:border-dim",
        kind === "ghost" && "text-dim hover:text-ink hover:bg-raised",
        kind === "danger" && "text-bad border border-line hover:border-bad",
        className,
      )}
    >
      {busy && <Spinner />}
      {children}
    </button>
  );
}

export function Spinner() {
  return <span aria-hidden className="inline-block size-3.5 rounded-full border-2 border-current border-r-transparent animate-spin" />;
}

const fieldCls = "w-full rounded-md bg-bg border border-line px-3 py-2 text-sm text-ink placeholder:text-dim/60 focus:border-accent focus:outline-none";

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-dim">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-dim/80">{hint}</span>}
    </label>
  );
}
export function Input(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(fieldCls, props.className)} />;
}
export function Select(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(fieldCls, "pr-8", props.className)} />;
}

/** A text box that saves when you leave it, and only if it changed. */
export function AutoText({ value, onSave, rows, placeholder, className }: { value: string; onSave: (v: string) => void; rows?: number; placeholder?: string; className?: string }) {
  const [v, setV] = useState(value);
  const last = useRef(value);
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      setV(value);
    }
  }, [value]);
  const commit = () => {
    if (v !== last.current) {
      last.current = v;
      onSave(v);
    }
  };
  return rows ? (
    <textarea value={v} rows={rows} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} className={cx(fieldCls, "resize-y leading-relaxed", className)} />
  ) : (
    <input value={v} placeholder={placeholder} onChange={(e) => setV(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()} className={cx(fieldCls, className)} />
  );
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  // Drawn at the top of the page so a moved or zoomed parent, like a card on the canvas, cannot trap it.
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 p-0 sm:p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal aria-label={title} className={cx("w-full rounded-t-xl sm:rounded-xl border border-line bg-panel p-5 shadow-2xl max-h-[90vh] overflow-y-auto", wide ? "sm:max-w-2xl" : "sm:max-w-md")}>
        <h2 className="mb-4 text-base font-semibold">{title}</h2>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Chip({ tone = "dim", children }: { tone?: "dim" | "good" | "bad" | "accent"; children: React.ReactNode }) {
  const tones = { dim: "text-dim border-line", good: "text-good border-good/40", bad: "text-bad border-bad/40", accent: "text-accent border-accent/40" };
  return <span className={cx("inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4", tones[tone])}>{children}</span>;
}

export function Bar({ value, tone = "accent" }: { value: number; tone?: "accent" | "bad" }) {
  return (
    <div className="h-1.5 w-full overflow-hidden rounded-full bg-raised">
      <div className={cx("h-full rounded-full transition-[width] duration-500", tone === "bad" ? "bg-bad" : "bg-accent")} style={{ width: `${Math.max(0, Math.min(1, value)) * 100}%` }} />
    </div>
  );
}

export function ErrorNote({ children }: { children: React.ReactNode }) {
  if (!children) return null;
  return <p role="alert" className="rounded-md border border-bad/40 bg-bad/10 px-3 py-2 text-sm text-bad">{children}</p>;
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line px-6 py-10 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mx-auto mt-1.5 max-w-md text-sm text-dim">{children}</div>}
    </div>
  );
}

/** Runs an async action and exposes its busy state and error. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}
