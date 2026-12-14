"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";

export default function NewAnnouncementButton() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const create = async () => {
    setBusy(true);
    const res = await fetch("/api/admin/announcements", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) }).catch(() => null);
    const body = await res?.json().catch(() => ({}));
    if (!res?.ok || !body?.id) {
      toast.error(body?.error || "Could not start a new announcement.");
      setBusy(false);
      return;
    }
    router.push(`/admin/announcements/${body.id}`);
  };
  return (
    <button type="button" onClick={create} disabled={busy} className="shrink-0 rounded-xl bg-wgc-navy-950 px-4 py-2.5 text-sm font-bold text-white hover:bg-wgc-navy-900 disabled:opacity-50">
      {busy ? "Creating…" : "New announcement"}
    </button>
  );
}
