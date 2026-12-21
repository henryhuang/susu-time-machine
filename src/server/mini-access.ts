import { prisma } from "@/lib/prisma";

const key = "mini_story_open_access";

export async function isStoryAccessOpen() {
  const setting = await prisma.siteConfig.findUnique({ where: { key }, select: { value: true } });
  return setting?.value === "true";
}

export async function setStoryAccessOpen(enabled: boolean) {
  const value = String(enabled);
  await prisma.siteConfig.upsert({ where: { key }, create: { key, value }, update: { value } });
}

// Only the story routes may grant temporary access. The asset app shares MiniProgramUser.
export function openStoryAccess() {
  return { allowed: true, permissions: ["story:read"], accessMode: "open" };
}
