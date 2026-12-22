import { familyDeadline, familyGrantKey, familyPassEnabled } from "@/server/family-pass";
import { storyTrialKey, storyTrialMinutes } from "@/server/mini-access";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { MiniProgramAccessApplyInput, MiniProgramAccessCheckInput, MiniProgramUserInput } from "@/lib/validators";

type MiniProgramUserRecord = NonNullable<Awaited<ReturnType<typeof prisma.miniProgramUser.findFirst>>>;

export function serializeMiniProgramUser(user: MiniProgramUserRecord) {
  return {
    id: user.id,
    openId: user.openId,
    unionId: user.unionId,
    nickname: user.nickname,
    avatarUrl: user.avatarUrl,
    phone: user.phone,
    remark: user.remark,
    applicationMessage: user.applicationMessage,
    allowed: user.allowed,
    source: user.source,
    lastCheckedAt: user.lastCheckedAt?.toISOString() ?? null,
    lastAllowedAt: user.lastAllowedAt?.toISOString() ?? null,
    applicationSubmittedAt: user.applicationSubmittedAt?.toISOString() ?? null,
    createdAt: user.createdAt.toISOString(),
    updatedAt: user.updatedAt.toISOString()
  };
}

function getApplicationStatus(user: MiniProgramUserRecord) {
  if (user.allowed) return "approved" as const;
  if (user.applicationSubmittedAt) return "pending" as const;
  return "not_applied" as const;
}

async function accessResponse(user: MiniProgramUserRecord, familyToken?: string) {
  const pendingOpenId = !user.allowed && user.applicationSubmittedAt ? user.openId : null;
  if (pendingOpenId && familyToken) {
    const grant = await prisma.siteConfig.findUnique({ where: { key: familyGrantKey(pendingOpenId) } });
    const expiresAt = familyDeadline(grant?.value, familyToken);
    const remainingMs = expiresAt ? Date.parse(expiresAt) - Date.now() : 0;
    if (remainingMs > 0) {
      return {
        allowed: true, familyPassEnabled: true, accessMode: "family", permissions: ["story:read"], remainingMs,
        applicationStatus: getApplicationStatus(user)
      };
    }
  }
  const trial = pendingOpenId ? await prisma.siteConfig.findUnique({ where: { key: storyTrialKey(pendingOpenId) } }) : null;
  const remainingMs = trial ? Math.max(0, Date.parse(trial.value) - Date.now()) : 0;
  const allowed = user.allowed || remainingMs > 0;
  return {
    allowed,
    familyPassEnabled: pendingOpenId ? await familyPassEnabled() : false,
    ...(pendingOpenId && !trial ? { trialMinutes: await storyTrialMinutes() } : {}),
    ...(trial ? { trialExpiresAt: trial.value } : {}),
    ...(remainingMs ? { accessMode: "trial", remainingMs } : {}),
    permissions: allowed ? ["story:read"] : [],
    applicationStatus: getApplicationStatus(user),
    applicationSubmittedAt: user.applicationSubmittedAt?.toISOString() ?? null,
    user: { ...serializeMiniProgramUser(user), applicationMessage: undefined }
  };
}

export async function startStoryTrial(openId: string) {
  const minutes = await storyTrialMinutes();
  const user = await prisma.$transaction(async tx => {
    const applicant = await tx.miniProgramUser.findUnique({ where: { openId } });
    if (applicant?.applicationSubmittedAt && !applicant.allowed) {
      // A retry, including after expiry, must never move the original deadline.
      const key = storyTrialKey(openId);
      await tx.siteConfig.upsert({
        where: { key }, update: {},
        create: { key, value: new Date(Date.now() + minutes * 60_000).toISOString() }
      });
    }
    return applicant;
  });
  return user ? accessResponse(user) : { allowed: false, permissions: [], applicationStatus: "not_applied" };
}

function identityWhere(input: { openId?: string; unionId?: string }) {
  return [
    input.unionId ? { unionId: input.unionId } : null,
    input.openId ? { openId: input.openId } : null
  ].filter(Boolean) as Prisma.MiniProgramUserWhereInput[];
}

function identityData(input: MiniProgramAccessCheckInput | MiniProgramAccessApplyInput) {
  return {
    ...(input.openId ? { openId: input.openId } : {}),
    ...(input.unionId ? { unionId: input.unionId } : {})
  };
}

function applicationProfileData(input: MiniProgramAccessApplyInput) {
  return {
    ...identityData(input),
    ...(input.applicationMessage !== undefined ? { applicationMessage: input.applicationMessage || null } : {}),
    ...(input.nickname ? { nickname: input.nickname } : {}),
    ...(input.avatarUrl ? { avatarUrl: input.avatarUrl } : {})
  };
}

function editableProfileData(input: MiniProgramUserInput) {
  return {
    openId: input.openId,
    unionId: input.unionId,
    nickname: input.nickname,
    avatarUrl: input.avatarUrl,
    phone: input.phone
  };
}

export async function checkMiniProgramAccess(input: MiniProgramAccessCheckInput, familyToken?: string) {
  const now = new Date();
  const existing = await prisma.miniProgramUser.findFirst({
    where: { OR: identityWhere(input) }
  });

  const user = existing
    ? await prisma.miniProgramUser.update({
        where: { id: existing.id },
        data: {
          ...identityData(input),
          lastCheckedAt: now,
          lastAllowedAt: existing.allowed ? now : existing.lastAllowedAt
        }
      })
    : await prisma.miniProgramUser.create({
        data: {
          ...identityData(input),
          source: "mini-program",
          allowed: false,
          lastCheckedAt: now
        }
      });

  return accessResponse(user, familyToken);
}

async function clearTemporaryAccess(tx: Prisma.TransactionClient, openId: string) {
  await tx.siteConfig.deleteMany({
    where: { key: { in: [storyTrialKey(openId), familyGrantKey(openId)] } }
  });
}

export async function deleteMiniProgramUser(id: string) {
  await prisma.$transaction(async tx => {
    const user = await tx.miniProgramUser.delete({ where: { id }, select: { openId: true } });
    if (user.openId) await clearTemporaryAccess(tx, user.openId);
  });
}

export async function applyMiniProgramAccess(input: MiniProgramAccessApplyInput) {
  const user = await prisma.$transaction(async tx => {
    const now = new Date();
    const existing = await tx.miniProgramUser.findFirst({ where: { OR: identityWhere(input) } });
    const data = {
      ...applicationProfileData(input),
      applicationSubmittedAt: existing?.applicationSubmittedAt ?? now,
      lastCheckedAt: now
    };
    const applicant = existing
      ? await tx.miniProgramUser.update({
          where: { id: existing.id },
          data: { ...data, lastAllowedAt: existing.allowed ? now : existing.lastAllowedAt }
        })
      : await tx.miniProgramUser.create({ data: { ...data, source: "mini-program", allowed: false } });

    // A previous version could leave grants behind when the admin deleted a user.
    if (!existing?.applicationSubmittedAt && applicant.openId) await clearTemporaryAccess(tx, applicant.openId);
    return applicant;
  });
  return accessResponse(user);
}

export async function listMiniProgramUsers(options?: {
  page?: number;
  pageSize?: number;
  query?: string;
  allowed?: boolean;
}) {
  const page = Math.max(options?.page || 1, 1);
  const pageSize = Math.min(Math.max(options?.pageSize || 20, 1), 100);
  const where: Prisma.MiniProgramUserWhereInput = {};

  if (typeof options?.allowed === "boolean") {
    where.allowed = options.allowed;
  }

  if (options?.query) {
    where.OR = [
      { openId: { contains: options.query } },
      { unionId: { contains: options.query } },
      { nickname: { contains: options.query } },
      { applicationMessage: { contains: options.query } },
      { phone: { contains: options.query } },
      { remark: { contains: options.query } }
    ];
  }

  const [items, total] = await Promise.all([
    prisma.miniProgramUser.findMany({
      where,
      orderBy: [{ updatedAt: "desc" }],
      skip: (page - 1) * pageSize,
      take: pageSize
    }),
    prisma.miniProgramUser.count({ where })
  ]);

  const keys = items.flatMap(user => user.openId ? [storyTrialKey(user.openId), familyGrantKey(user.openId)] : []);
  const trials = await prisma.siteConfig.findMany({
    where: { key: { in: keys } }, select: { key: true, value: true }
  });
  const deadlines = new Map(trials.map(trial => [trial.key, trial.value]));

  return {
    items: items.map(user => ({
      ...serializeMiniProgramUser(user),
      familyExpiresAt: user.openId ? familyDeadline(deadlines.get(familyGrantKey(user.openId))) : null,
      trialExpiresAt: user.openId ? deadlines.get(storyTrialKey(user.openId)) ?? null : null
    })),
    page,
    pageSize,
    total,
    hasMore: page * pageSize < total
  };
}

export async function createMiniProgramUser(input: MiniProgramUserInput) {
  return prisma.miniProgramUser.create({
    data: {
      ...editableProfileData(input),
      remark: input.remark,
      allowed: input.allowed,
      source: "manual"
    }
  });
}

export async function updateMiniProgramUser(id: string, input: MiniProgramUserInput) {
  return prisma.$transaction(async tx => {
    const previous = await tx.miniProgramUser.findUniqueOrThrow({ where: { id } });
    if (previous.allowed && !input.allowed && previous.openId) {
      await tx.siteConfig.deleteMany({ where: { key: familyGrantKey(previous.openId) } });
      const now = new Date().toISOString();
      await tx.siteConfig.updateMany({
        where: { key: storyTrialKey(previous.openId), value: { gt: now } }, data: { value: now }
      });
    }
    return tx.miniProgramUser.update({
      where: { id },
      data: {
        ...editableProfileData(input),
        remark: input.remark,
        allowed: input.allowed
      }
    });
  });
}
