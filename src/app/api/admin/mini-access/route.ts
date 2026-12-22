import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAdmin } from "@/server/auth";
import { setStoryAccessOpen, setStoryTrialMinutes } from "@/server/mini-access";

const schema = z.union([
  z.object({ enabled: z.boolean() }).strict(),
  z.object({ trialMinutes: z.number().int().min(1).max(1440) }).strict()
]);

export async function PUT(request: Request) {
  if (!(await getCurrentAdmin())) {
    return NextResponse.json({ message: "请重新登录后台" }, { status: 401 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: "访问设置无效" }, { status: 400 });
  }
  if ("enabled" in parsed.data) await setStoryAccessOpen(parsed.data.enabled);
  else await setStoryTrialMinutes(parsed.data.trialMinutes);
  return NextResponse.json(parsed.data);
}
