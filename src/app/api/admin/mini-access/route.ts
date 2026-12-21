import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAdmin } from "@/server/auth";
import { setStoryAccessOpen } from "@/server/mini-access";

const schema = z.object({ enabled: z.boolean() }).strict();

export async function PUT(request: Request) {
  if (!(await getCurrentAdmin())) {
    return NextResponse.json({ message: "请重新登录后台" }, { status: 401 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: "开关状态无效" }, { status: 400 });
  }
  await setStoryAccessOpen(parsed.data.enabled);
  return NextResponse.json(parsed.data);
}
