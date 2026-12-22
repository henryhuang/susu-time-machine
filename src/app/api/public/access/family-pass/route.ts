import { NextResponse } from "next/server";
import { z } from "zod";
import { redeemFamilyPass } from "@/server/family-pass";
import { loginWechatMiniProgram } from "@/server/wechat";

const schema = z.object({
  code: z.string().trim().min(1).max(256),
  password: z.string().trim().min(1).max(64).refine(value => Buffer.byteLength(value) <= 72)
}).strict();

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "请检查亲友口令" }, { status: 400 });
  const login = await loginWechatMiniProgram({ code: parsed.data.code }).catch(() => null);
  if (!login) return NextResponse.json({ message: "微信登录失败，请重试" }, { status: 401 });
  const grant = await redeemFamilyPass(login.openId, parsed.data.password);
  if (grant === "not_pending") return NextResponse.json({ message: "请先提交访问申请或刷新审核状态" }, { status: 409 });
  if (grant === "limited") return NextResponse.json({ message: "尝试过多，请稍后再试" }, { status: 429 });
  if (!grant) return NextResponse.json({ message: "口令错误或已停用" }, { status: 403 });
  return NextResponse.json(grant, { headers: { "Cache-Control": "no-store" } });
}
