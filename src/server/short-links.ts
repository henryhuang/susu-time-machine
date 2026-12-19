import { createHash } from "node:crypto";
import { prisma } from "../lib/prisma";

type StoryLink = { id: string; shortUrl: string | null };

export function createStoryShortLinkSync() {
  const api = process.env.SHORT_LINK_API_URL?.trim();
  if (!api) return null;
  const token = process.env.SHORT_LINK_API_TOKEN?.trim();
  if (!token) throw new Error("未配置短链 Token");
  const endpoint = new URL("/api/integrations/susu/stories", api);
  if (endpoint.protocol !== "https:" && !(endpoint.protocol === "http:" && endpoint.hostname === "127.0.0.1")) {
    throw new Error("短链接口必须使用 HTTPS 或本机回环地址");
  }

  return async function syncStoryShortLink(story: StoryLink) {
    if (story.shortUrl) return story.shortUrl;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ storyId: story.id }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(3000)
    });
    if (!response.ok) throw new Error(`短链同步失败（HTTP ${response.status}）`);
    const { shortUrl } = await response.json();
    const code = createHash("sha256").update(story.id).digest("hex").slice(0, 12);
    if (shortUrl !== `https://l.cnhalo.com/r/susu-${code}`) throw new Error("短链返回值无效");
    // Preserve the story's editorial timestamp during backfill.
    const updated = await prisma.$executeRaw`
      UPDATE "Story" SET "shortUrl" = ${shortUrl}
      WHERE "id" = ${story.id} AND "shortUrl" IS NULL
    `;
    if (!updated) {
      const current = await prisma.story.findUnique({ where: { id: story.id }, select: { shortUrl: true } });
      if (current?.shortUrl !== shortUrl) throw new Error("故事状态已变化");
    }
    return shortUrl as string;
  };
}

export async function trySyncStoryShortLink(story: StoryLink) {
  if (story.shortUrl) return story.shortUrl;
  try {
    return (await createStoryShortLinkSync()?.(story)) ?? null;
  } catch {
    console.error("[short-link] 故事已保存，短链同步失败，可重新补建");
    return null;
  }
}
