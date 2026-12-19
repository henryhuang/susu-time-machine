import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { storyInputSchema } from "@/lib/validators";
import { requireAdmin } from "@/server/auth";
import { getStory, serializeStory, updateStory } from "@/server/stories";
import { trySyncStoryShortLink } from "@/server/short-links";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ idOrSlug: string }> }) {
  await requireAdmin();
  const { idOrSlug } = await params;
  const story = await getStory(idOrSlug);
  if (!story) {
    return NextResponse.json({ message: "故事不存在" }, { status: 404 });
  }
  return NextResponse.json({ story });
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ idOrSlug: string }> }) {
  await requireAdmin();
  const { idOrSlug } = await params;
  const body = await request.json().catch(() => null);
  const parsed = storyInputSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ message: parsed.error.issues[0]?.message || "表单数据不正确" }, { status: 400 });
  }

  const existing = await getStory(idOrSlug);
  if (!existing) {
    return NextResponse.json({ message: "故事不存在" }, { status: 404 });
  }

  try {
    const story = await updateStory(existing.id, parsed.data);
    const shortUrl = await trySyncStoryShortLink(story);
    return NextResponse.json({ story: serializeStory({ ...story, shortUrl }) });
  } catch {
    return NextResponse.json({ message: "保存失败" }, { status: 500 });
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ idOrSlug: string }> }) {
  await requireAdmin();
  const { idOrSlug } = await params;
  const existing = await getStory(idOrSlug);
  if (!existing) {
    return NextResponse.json({ message: "故事不存在" }, { status: 404 });
  }
  try {
    await prisma.story.delete({ where: { id: existing.id } });
    return NextResponse.json({ ok: true, message: "故事已删除，COS 原图文件未自动删除。" });
  } catch {
    return NextResponse.json({ message: "删除失败" }, { status: 500 });
  }
}
