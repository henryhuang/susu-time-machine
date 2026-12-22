const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");

test("管理员可查看、延长和重置单个待审核用户的短期访问", async t => {
  const dir = mkdtempSync(join(tmpdir(), "trial-admin-"));
  process.env.DATABASE_URL = "file:" + join(dir, "test.db");
  writeFileSync(join(dir, "test.db"), "");
  process.env.AUTH_SECRET = "test-only-secret-for-trial-admin-session";
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync(process.execPath, [join(__dirname, "..", "node_modules", "prisma", "build", "index.js"), "migrate", "deploy"]);
  const { prisma: db } = require("../src/lib/prisma.ts");
  t.after(() => db.$disconnect());
  const { createSession } = require("../src/server/auth.ts");
  const { POST } = require("../src/app/api/admin/mini-users/[id]/trial/route.ts");
  const { listMiniProgramUsers, startStoryTrial, checkMiniProgramAccess } = require("../src/server/mini-users.ts");
  const { storyTrialKey } = require("../src/server/mini-access.ts");
  let token;
  t.mock.method(require("next/headers"), "cookies", async () => ({
    get: () => token,
    set: (_, value) => { token = { value }; }
  }));
  const admin = await db.admin.create({ data: { username: "admin", passwordHash: "unused" } });
  const openId = "trial-user";
  const { id } = await db.miniProgramUser.create({ data: { openId, applicationSubmittedAt: new Date() } });
  const change = body => POST(new Request("http://localhost", {
    method: "POST", body: JSON.stringify(body)
  }), { params: Promise.resolve({ id }) });
  const listed = async () => (await listMiniProgramUsers()).items.find(item => item.id === id);
  assert.equal((await change({})).status, 401);
  await createSession(admin.id);
  assert.equal((await listed()).trialExpiresAt, null);
  const expiresAt = (await startStoryTrial(openId)).trialExpiresAt;
  assert.equal((await listed()).trialExpiresAt, expiresAt);
  const extend = { action: "extend", expiresAt, minutes: 30 };
  for (const minutes of [0, 1.5, 1441]) assert.equal((await change({ ...extend, minutes })).status, 400);
  const extended = (await (await change(extend)).json()).trialExpiresAt;
  assert.equal(Date.parse(extended), Date.parse(expiresAt) + 1800000);
  assert.equal((await change(extend)).status, 409);
  assert.equal((await change({ action: "reset", expiresAt })).status, 409);
  assert.equal((await checkMiniProgramAccess({ openId })).trialExpiresAt, extended);
  const past = new Date(0).toISOString();
  await db.siteConfig.update({ where: { key: storyTrialKey(openId) }, data: { value: past } });
  const now = Date.now();
  const renewed = (await (await change({ ...extend, expiresAt: past })).json()).trialExpiresAt;
  assert.ok(Date.parse(renewed) >= now + 1800000 && Date.parse(renewed) <= Date.now() + 1800000);
  assert.equal((await change({ action: "reset", expiresAt: renewed })).status, 200);
  const reset = await checkMiniProgramAccess({ openId });
  assert.equal(reset.allowed, false);
  assert.equal(reset.applicationStatus, "pending");
  assert.equal(reset.trialMinutes, 60);
  assert.equal((await listed()).trialExpiresAt, null);
  const fresh = await startStoryTrial(openId);
  assert.equal(fresh.allowed, true);
  await db.miniProgramUser.update({ where: { id }, data: { allowed: true } });
  assert.equal((await change({ ...extend, expiresAt: fresh.trialExpiresAt })).status, 409);

  const { DELETE } = require("../src/app/api/admin/mini-users/[id]/route.ts");
  const { applyMiniProgramAccess } = require("../src/server/mini-users.ts");
  const { familyGrantKey } = require("../src/server/family-pass.ts");
  const other = "unrelated";
  const keys = [storyTrialKey(openId), familyGrantKey(openId)];
  await db.siteConfig.create({ data: { key: familyGrantKey(openId), value: "{}" } });
  await db.siteConfig.create({ data: { key: storyTrialKey(other), value: renewed } });
  const response = await DELETE(new Request("http://localhost", { method: "DELETE" }), { params: Promise.resolve({ id }) });
  assert.equal(response.status, 200);
  assert.equal(await db.miniProgramUser.count({ where: { id } }), 0);
  assert.equal(await db.siteConfig.count({ where: { key: { in: keys } } }), 0);
  assert.equal(await db.siteConfig.count({ where: { key: storyTrialKey(other) } }), 1);
  assert.equal((await checkMiniProgramAccess({ openId })).applicationStatus, "not_applied");
  assert.equal((await applyMiniProgramAccess({ openId, nickname: "再次申请" })).trialMinutes, 60);
  const again = await startStoryTrial(openId);
  assert.equal((await applyMiniProgramAccess({ openId, nickname: "补充资料" })).trialExpiresAt, again.trialExpiresAt);
  const legacy = await applyMiniProgramAccess({ openId: other, nickname: "旧记录" });
  assert.equal(legacy.allowed, false);
  assert.equal(legacy.trialMinutes, 60);
});
