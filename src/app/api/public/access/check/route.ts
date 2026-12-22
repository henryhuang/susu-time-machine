import { isStoryAccessOpen, openStoryAccess } from "@/server/mini-access";
import { NextRequest, NextResponse } from "next/server";
import { miniProgramAccessCheckSchema } from "@/lib/validators";
import { checkMiniProgramAccess } from "@/server/mini-users";

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const parsed = miniProgramAccessCheckSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ message: parsed.error.issues[0]?.message || "用户信息不正确" }, { status: 400 });
  }

  if (await isStoryAccessOpen()) {
    return NextResponse.json(openStoryAccess(), { headers: { "Cache-Control": "no-store" } });
  }

  const token = typeof body.familyToken === "string" && /^[a-f0-9]{64}$/.test(body.familyToken)
    ? body.familyToken : undefined;
  const result = await checkMiniProgramAccess(parsed.data, token);
  return NextResponse.json(result);
}
