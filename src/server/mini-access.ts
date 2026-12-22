import { createHash } from "node:crypto";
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

const durationKey = "mini_story_trial_minutes";

export async function storyTrialMinutes() {
  const setting = await prisma.siteConfig.findUnique({ where: { key: durationKey } });
  const minutes = Number(setting?.value);
  return Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440 ? minutes : 60;
}

export async function setStoryTrialMinutes(minutes: number) {
  const value = String(minutes);
  await prisma.siteConfig.upsert({
    where: { key: durationKey }, create: { key: durationKey, value }, update: { value }
  });
}

// One permanent key per account, even if the application is later deleted.
export function storyTrialKey(openId: string) {
  return "mini_story_trial_v1:" + createHash("sha256").update(openId).digest("hex");
}
