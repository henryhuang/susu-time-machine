import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAdmin } from "@/server/auth";
import { changeStoryTrial } from "@/server/mini-access";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reset"), expiresAt: z.string().datetime() }).strict(),
  z.object({
    action: z.literal("extend"),
    expiresAt: z.string().datetime(),
    minutes: z.number().int().min(1).max(1440)
  }).strict()
]);

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await getCurrentAdmin())) {
    return NextResponse.json({ message: "请重新登录后台" }, { status: 401 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: "请检查操作和延长时长（1–1440 分钟）" }, { status: 400 });
  }
  const { id } = await params;
  const result = await changeStoryTrial(id, parsed.data);
  if (!result) {
    return NextResponse.json({ message: "申请或截止时间已变化，请刷新后再操作" }, { status: 409 });
  }
  return NextResponse.json(result);
}
