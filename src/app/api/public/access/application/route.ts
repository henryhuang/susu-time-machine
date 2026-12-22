import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { miniProgramLoginSchema } from "@/lib/validators";
import { loginWechatMiniProgram } from "@/server/wechat";

export async function POST(request: Request) {
  const parsed = miniProgramLoginSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "请重新登录微信" }, { status: 400 });
  const login = await loginWechatMiniProgram(parsed.data).catch(() => null);
  if (!login) return NextResponse.json({ message: "微信登录失败，请重试" }, { status: 401 });

  const application = await prisma.miniProgramUser.findFirst({
    where: { openId: login.openId, allowed: false, applicationSubmittedAt: { not: null } },
    select: { nickname: true, applicationMessage: true }
  });
  return NextResponse.json({ application }, { headers: { "Cache-Control": "no-store" } });
}
