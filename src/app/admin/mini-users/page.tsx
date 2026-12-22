import { familyPassEnabled } from "@/server/family-pass";
import { FamilyPassSettings } from "@/components/admin/family-pass-settings";
import { MiniAccessSwitch } from "@/components/admin/mini-access-switch";
import { isStoryAccessOpen, storyTrialMinutes } from "@/server/mini-access";
import Link from "next/link";
import { ProtectedAdmin } from "@/components/admin/protected-admin";
import { MiniUserManager } from "@/components/admin/mini-user-manager";
import { ButtonLink } from "@/components/ui/button";
import { listMiniProgramUsers } from "@/server/mini-users";

export const dynamic = "force-dynamic";

export default async function AdminMiniUsersPage({
  searchParams
}: {
  searchParams: Promise<{ q?: string; allowed?: string; page?: string }>;
}) {
  const params = await searchParams;
  const page = Number(params.page || "1");
  const allowed = params.allowed === "true" ? true : params.allowed === "false" ? false : undefined;
  const [users, open, minutes, passEnabled] = await Promise.all([
    listMiniProgramUsers({ page, pageSize: 20, query: params.q, allowed }),
    isStoryAccessOpen(),
    storyTrialMinutes(),
    familyPassEnabled()
  ]);

  const pageHref = (nextPage: number) => {
    const query = new URLSearchParams();
    query.set("page", String(nextPage));
    if (params.q) query.set("q", params.q);
    if (params.allowed) query.set("allowed", params.allowed);
    return `/admin/mini-users?${query.toString()}`;
  };

  return (
    <ProtectedAdmin>
      <div className="grid gap-5">
        <div>
          <p className="font-semibold text-peach-600">小程序权限</p>
          <h1 className="mt-2 text-2xl font-extrabold">管理小程序访问权限</h1>
        </div>

        <MiniAccessSwitch key={String(open)} initial={open} minutes={minutes} />

        <FamilyPassSettings enabled={passEnabled} minutes={minutes} />

        <p className="text-sm text-susu-muted">个人审批记录按用户保存。允许访问前，请先核对申请人的称呼和留言。</p>
        <form className="flex flex-wrap gap-3 rounded-lg border border-susu-line bg-white p-4 shadow-soft">
          <input
            name="q"
            defaultValue={params.q || ""}
            placeholder="搜索昵称、申请留言、备注或 OpenID"
            className="h-10 min-w-64 rounded-lg border border-susu-line px-3 text-sm outline-none focus:border-peach-500"
          />
          <select name="allowed" defaultValue={params.allowed || ""} className="h-10 rounded-lg border border-susu-line bg-white px-3 text-sm outline-none focus:border-peach-500">
            <option value="">全部状态</option>
            <option value="true">已允许</option>
            <option value="false">未允许</option>
          </select>
          <button className="h-10 rounded-lg bg-peach-500 px-4 text-sm font-semibold text-white">筛选</button>
          <Link href="/admin/mini-users" className="inline-flex h-10 items-center rounded-lg px-3 text-sm font-semibold text-peach-600">
            清空
          </Link>
        </form>

        <MiniUserManager users={users.items} defaultMinutes={minutes} />

        <div className="flex justify-center gap-3">
          {page > 1 ? <ButtonLink href={pageHref(page - 1)}>上一页</ButtonLink> : null}
          {users.hasMore ? (
            <ButtonLink href={pageHref(page + 1)} variant="primary">
              下一页
            </ButtonLink>
          ) : null}
        </div>
      </div>
    </ProtectedAdmin>
  );
}
