"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export function FamilyPassSettings({ enabled, minutes }: { enabled: boolean; minutes: number }) {
  const router = useRouter();
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function save(value: string | null) {
    if (busy) return;
    if (enabled && !window.confirm("更换或关闭口令后，现有亲友授权将在下次权限检查时失效。确认继续？")) return;
    setBusy(true);
    try {
      const response = await fetch("/api/admin/family-pass", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: value })
      });
      const data = await response.json();
      if (!response.ok) {
        setMessage(data.message || "保存失败");
        return;
      }
      setPassword("");
      setMessage(value ? "新口令已生效" : "口令已关闭");
      router.refresh();
    } catch {
      setMessage("请刷新页面核对保存结果");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-susu-line bg-white p-4 shadow-soft">
      <h2 className="text-lg font-bold">亲友口令 <span className="ml-2 text-sm text-peach-600">{enabled ? "已开启" : "已关闭"}</span></h2>
      <p className="mt-1 text-sm leading-6">持有口令的亲友无需申请，即可完整浏览故事和相册。每次有效 {minutes} 分钟，时长沿用上方短期访问设置，到期后可再次输入。</p>
      <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={event => {
        event.preventDefault();
        void save(password.trim());
      }}>
        <input type="password" required minLength={8} maxLength={64} autoComplete="new-password"
          aria-label="新亲友口令" placeholder="新口令（8–64 个字符）" disabled={busy}
          className="h-10 rounded-lg border border-susu-line px-3 text-sm" value={password}
          onChange={event => { setPassword(event.target.value); setMessage(""); }} />
        <Button type="submit" variant="primary" disabled={busy || password.trim().length < 8}>{enabled ? "更换口令" : "设置并开启"}</Button>
        {enabled && <Button type="button" disabled={busy} onClick={() => save(null)}>关闭口令</Button>}
        <span className="text-sm" role="status">{message}</span>
      </form>
      <p className="mt-2 text-xs text-susu-muted">保存后无法查看原口令，请提前记下并仅告知信任的亲友。</p>
    </section>
  );
}
