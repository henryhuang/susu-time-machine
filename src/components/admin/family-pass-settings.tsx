"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type PassState = { enabled: boolean; password: string | null };
const endpoint = "/api/admin/family-pass";

export function FamilyPassSettings({ minutes }: { minutes: number }) {
  const router = useRouter();
  const [current, setCurrent] = useState<PassState | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError("");
    fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(async response => {
      const data = await response.json();
      if (controller.signal.aborted) return;
      if (!response.ok) setError(data.message || "读取失败");
      else setCurrent(data);
    }).catch(() => {
      if (!controller.signal.aborted) setError("读取亲友口令失败，请重试");
    });
    return () => controller.abort();
  }, [attempt]);

  async function save(value: string | null) {
    if (busy || !current) return;
    setMessage("");
    setError("");
    if (value !== null) {
      if (!value) return setError("请先输入亲友口令");
      if (value.length < 8 || value.length > 64) return setError("亲友口令需要 8–64 个字符");
      if (new TextEncoder().encode(value).length > 72) return setError("口令超过 72 字节，请缩短口令");
      if (value === current.password) return setMessage("当前口令已生效，无需重复保存");
    }
    if (current.enabled && !window.confirm("更换或关闭口令后，现有亲友授权将在下次权限检查时失效。确认继续？")) return;
    setBusy(true);
    try {
      const response = await fetch(endpoint, {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password: value })
      });
      const data = await response.json();
      if (!response.ok) {
        setError(data.message || "保存失败，请重试");
        return;
      }
      setCurrent({ enabled: data.enabled, password: value });
      setPassword("");
      setMessage(value ? "已保存，亲友口令已生效" : "亲友口令已关闭");
      router.refresh();
    } catch {
      setError("无法确认保存结果，请刷新页面核对");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-lg border border-susu-line bg-white p-4 shadow-soft">
      <h2 className="text-lg font-bold">亲友口令 <span className="ml-2 text-sm text-peach-600">{!current ? (error ? "状态未知" : "读取中…") : current.enabled ? "已开启" : "已关闭"}</span></h2>
      <p className="mt-1 text-sm leading-6">亲友提交申请后，可在待审核页面输入口令，完整浏览故事和相册。每次有效 {minutes} 分钟，到期后可再次输入。</p>
      {current?.enabled && (
        <div className="mt-3 rounded-lg bg-peach-50 px-3 py-2 text-sm">
          {current.password ? <>当前口令 <strong className="ml-2 break-all font-mono text-base select-all">{current.password}</strong></>
            : "当前口令仍有效，暂时无法显示。请重新设置一次，保存后即可查看。"}
        </div>
      )}
      {current && (
        <form className="mt-3 flex flex-wrap items-center gap-2" noValidate onSubmit={event => {
          event.preventDefault();
          void save(password.trim());
        }}>
          <input type="text" autoComplete="off" autoCapitalize="none" spellCheck={false}
            aria-label="新亲友口令" placeholder="新口令（8–64 个字符）" disabled={busy}
            className="h-10 min-w-0 max-w-full rounded-lg border border-susu-line px-3 text-sm" value={password}
            onChange={event => { setPassword(event.target.value); setMessage(""); setError(""); }} />
          <Button type="submit" variant="primary" disabled={busy}>{busy ? "保存中…" : current.enabled ? "更换口令" : "设置并开启"}</Button>
          {current.enabled && <Button type="button" disabled={busy} onClick={() => save(null)}>关闭口令</Button>}
        </form>
      )}
      {error && <p className="mt-2 text-sm text-red-700" role="alert">{error}</p>}
      {!current && error && <Button type="button" size="sm" onClick={() => setAttempt(n => n + 1)}>重新读取</Button>}
      <p className="mt-2 text-sm text-peach-600" role="status">{message}</p>
    </section>
  );
}
