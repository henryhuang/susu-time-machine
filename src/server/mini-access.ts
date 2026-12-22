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

// One trial per account until an admin resets it or deletes the application.
export function storyTrialKey(openId: string) {
  return "mini_story_trial_v1:" + createHash("sha256").update(openId).digest("hex");
}

type TrialChange = { expiresAt: string } & (
  | { action: "reset" }
  | { action: "extend"; minutes: number }
);

export async function changeStoryTrial(id: string, change: TrialChange) {
  return prisma.$transaction(async tx => {
    const user = await tx.miniProgramUser.findUnique({
      where: { id }, select: { openId: true, allowed: true, applicationSubmittedAt: true }
    });
    if (!user?.openId || user.allowed || !user.applicationSubmittedAt) return null;

    // Compare the displayed deadline to prevent retries or stale tabs changing a new grant.
    const where = { key: storyTrialKey(user.openId), value: change.expiresAt };
    if (change.action === "reset") {
      const { count } = await tx.siteConfig.deleteMany({ where });
      return count ? { trialExpiresAt: null } : null;
    }
    const base = Math.max(Date.now(), Date.parse(change.expiresAt));
    const value = new Date(base + change.minutes * 60_000).toISOString();
    const { count } = await tx.siteConfig.updateMany({ where, data: { value } });
    return count ? { trialExpiresAt: value } : null;
  });
}
