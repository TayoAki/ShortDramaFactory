"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { Button, ErrorNote, Field, Input, Modal, useAction } from "@/components/ui";

export function NewDrama({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const a = useAction();
  const [f, setF] = useState({ title: "", logline: "", look: "Photorealistic, cinematic, shallow depth of field, warm practical lighting, 35mm film grain." });
  return (
    <Modal title="New drama" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void a.run(async () => { const r = await api<{ id: string }>("dramas", { body: f }); router.push(`/dramas/${r.id}`); }); }}>
        <Field label="Title"><Input autoFocus required value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="The Chairwoman" /></Field>
        <Field label="The story in one line"><Input value={f.logline} onChange={(e) => setF({ ...f, logline: e.target.value })} placeholder="A fired executive rebuilds her life from her mother's repair shop." /></Field>
        <Field label="Look" hint="Added to every picture so the series looks like one series.">
          <textarea rows={3} value={f.look} onChange={(e) => setF({ ...f, look: e.target.value })} className="w-full rounded-md border border-line bg-bg px-3 py-2 text-sm focus:border-accent focus:outline-none" />
        </Field>
        <ErrorNote>{a.error}</ErrorNote>
        <div className="flex justify-end gap-2">
          <Button type="button" kind="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" kind="primary" busy={a.busy}>Create drama</Button>
        </div>
      </form>
    </Modal>
  );
}
