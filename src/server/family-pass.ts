import bcrypt from "bcryptjs";
import { CompactEncrypt, compactDecrypt } from "jose";
import { createHash, hkdfSync, randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { storyTrialMinutes } from "@/server/mini-access";

const key = "mini_story_family_password";
const displayKey = "mini_story_family_display";
const prefix = "mini_story_family_grant:";
const digest = (value: string) => createHash("sha256").update(value).digest("hex");
export const familyGrantKey = (openId: string) => prefix + digest(openId);

async function passwordHash() {
  const setting = await prisma.siteConfig.findUnique({ where: { key }, select: { value: true } });
  return setting?.value;
}

export async function familyPassEnabled() {
  return Boolean(await passwordHash());
}

function displaySecret() {
  const secret = process.env.AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Missing server secret");
  return new Uint8Array(hkdfSync("sha256", secret, "susu-mini", displayKey, 32));
}

// Only called from the authenticated admin endpoint. Older hashes cannot be displayed.
export async function readFamilyPass() {
  const settings = await prisma.siteConfig.findMany({
    where: { key: { in: [key, displayKey] } }, select: { key: true, value: true }
  });
  const enabled = !!settings.find(item => item.key === key)?.value;
  const encrypted = settings.find(item => item.key === displayKey)?.value;
  if (!enabled || !encrypted) return { enabled, password: null };
  try {
    const { plaintext } = await compactDecrypt(encrypted, displaySecret(), {
      keyManagementAlgorithms: ["dir"], contentEncryptionAlgorithms: ["A256GCM"]
    });
    return { enabled, password: new TextDecoder().decode(plaintext) };
  } catch {
    return { enabled, password: null };
  }
}

export async function setFamilyPass(password: string | null) {
  const value = password ? await bcrypt.hash(password, 12) : "";
  const encrypted = password ? await new CompactEncrypt(new TextEncoder().encode(password))
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" }).encrypt(displaySecret()) : "";
  await prisma.$transaction([
    prisma.siteConfig.upsert({
      where: { key: displayKey }, create: { key: displayKey, value: encrypted }, update: { value: encrypted }
    }),
    prisma.siteConfig.upsert({ where: { key }, create: { key, value }, update: { value } }),
    prisma.siteConfig.deleteMany({ where: { key: { startsWith: prefix } } })
  ]);
}

// Limit attempts per verified WeChat account before running bcrypt.
const attempts = new Map<string, { until: number; count: number }>();

export async function redeemFamilyPass(openId: string, password: string) {
  const applicant = await prisma.miniProgramUser.findUnique({
    where: { openId }, select: { applicationSubmittedAt: true, allowed: true }
  });
  if (!applicant?.applicationSubmittedAt || applicant.allowed) return "not_pending";
  const hash = await passwordHash();
  if (!hash) return null;
  const now = Date.now();
  for (const [id, entry] of attempts) if (entry.until <= now) attempts.delete(id);
  const limit = attempts.get(openId) ?? { until: now + 10 * 60_000, count: 0 };
  if (limit.count >= 5) return "limited";
  limit.count++;
  attempts.set(openId, limit);
  if (!(await bcrypt.compare(password, hash))) return null;
  attempts.delete(openId);

  const minutes = await storyTrialMinutes();
  const token = randomBytes(32).toString("hex");
  return prisma.$transaction(async tx => {
    const config = await tx.siteConfig.findUnique({ where: { key } });
    if (config?.value !== hash) return null;
    const pending = await tx.miniProgramUser.findFirst({
      where: { openId, applicationSubmittedAt: { not: null }, allowed: false }, select: { id: true }
    });
    if (!pending) return "not_pending";
    const grantKey = familyGrantKey(openId);
    const expiresAt = new Date(Date.now() + minutes * 60_000).toISOString();
    const value = JSON.stringify({ expiresAt, tokenHash: digest(token) });
    await tx.siteConfig.upsert({ where: { key: grantKey }, create: { key: grantKey, value }, update: { value } });
    return { token, expiresAt };
  });
}

export function familyDeadline(value: string | undefined, token?: string): string | null {
  if (!value) return null;
  const grant = JSON.parse(value);
  if (token !== undefined && grant.tokenHash !== digest(token)) return null;
  return grant.expiresAt;
}
