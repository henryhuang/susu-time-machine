import { NextResponse } from "next/server";
import { miniProgramLoginSchema } from "@/lib/validators";
import { isStoryAccessOpen, openStoryAccess } from "@/server/mini-access";
import { startStoryTrial } from "@/server/mini-users";
import { loginWechatMiniProgram } from "@/server/wechat";

export async function POST(request: Request) {
  const parsed = miniProgramLoginSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ message: "请重新登录微信" }, { status: 400 });
  const login = await loginWechatMiniProgram(parsed.data).catch(() => null);
  if (!login) return NextResponse.json({ message: "微信登录失败，请重试" }, { status: 401 });
  if (await isStoryAccessOpen()) return NextResponse.json(openStoryAccess());
  return NextResponse.json(await startStoryTrial(login.openId));
}
