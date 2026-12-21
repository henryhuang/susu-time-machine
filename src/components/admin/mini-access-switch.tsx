"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

export function MiniAccessSwitch({ initial }: { initial: boolean }) {
  const router = useRouter();
  const [enabled, setEnabled] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function toggle() {
    if (saving) return;
    const next = !enabled;
    if (next && !window.confirm("开启后，所有进入小程序的人都能查看家庭照片和故事，包括通过分享和扫码进入的访客。确认开启免权限模式？")) return;
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/admin/mini-access", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: next })
      });
      const result = await res.json();
      if (!res.ok || result.enabled !== next) throw new Error();
      setEnabled(next);
      router.refresh();
    } catch {
      setError("无法确认保存结果，请刷新页面核对当前状态。");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={`rounded-lg border p-4 shadow-soft ${enabled ? "border-amber-400 bg-amber-50" : "border-susu-line bg-white"}`}>
      <div className="flex items-center justify-between gap-4">
        <h2 className="text-lg font-bold">免权限模式</h2>
        <button type="button" role="switch" aria-label="免权限模式" aria-checked={enabled}
          disabled={saving} onClick={toggle} className="flex min-h-11 items-center gap-3 text-sm font-semibold disabled:opacity-60">
          {saving ? "保存中…" : enabled ? "已开启" : "已关闭"}
          <span className={`flex h-7 w-12 items-center rounded-full p-1 ${enabled ? "justify-end bg-peach-600" : "bg-gray-400"}`}>
            <span className="h-5 w-5 rounded-full bg-white shadow" />
          </span>
        </button>
      </div>
      <p className="mt-1 text-sm leading-6" aria-live="polite">
        {enabled ? "所有访客均可在小程序查看家庭照片和故事，无需申请。下方个人审批状态暂不限制浏览。"
          : "当前仅允许已获批的用户查看家庭故事。开启后，所有访客均可直接浏览，包括通过分享或扫码进入的访客。"}
      </p>
      <p className="mt-1 text-xs leading-5 text-susu-muted">仅影响小程序的故事浏览。关闭后，下次权限检查会恢复原审批规则，已有申请和个人授权均保留。</p>
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </section>
  );
}
