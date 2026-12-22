import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentAdmin } from "@/server/auth";
import { readFamilyPass, setFamilyPass } from "@/server/family-pass";

const schema = z.object({
  password: z.string().trim().min(8).max(64).refine(value => Buffer.byteLength(value) <= 72).nullable()
}).strict();

export async function GET() {
  const headers = { "Cache-Control": "private, no-store" };
  if (!(await getCurrentAdmin())) {
    return NextResponse.json({ message: "请重新登录后台" }, { status: 401, headers });
  }
  return NextResponse.json(await readFamilyPass(), { headers });
}

export async function PUT(request: Request) {
  if (!(await getCurrentAdmin())) {
    return NextResponse.json({ message: "请重新登录后台" }, { status: 401 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: "请输入 8–64 个字符，最多 72 字节" }, { status: 400 });
  }
  await setFamilyPass(parsed.data.password);
  return NextResponse.json({ enabled: parsed.data.password !== null });
}
