const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");

test("亲友口令默认关闭、可重复使用、仅限本人且不影响审批或一次性机会", async t => {
  const dir = mkdtempSync(join(tmpdir(), "family-pass-"));
  process.env.DATABASE_URL = "file:" + join(dir, "test.db");
  writeFileSync(join(dir, "test.db"), "");
  process.env.AUTH_SECRET = "test-only-secret-for-family-pass-session";
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync(process.execPath, [join(__dirname, "..", "node_modules", "prisma", "build", "index.js"), "migrate", "deploy"]);
  const { prisma: db } = require("../src/lib/prisma.ts");
  t.after(() => db.$disconnect());
  const { createSession } = require("../src/server/auth.ts");
  let token;
  t.mock.method(require("next/headers"), "cookies", async () => ({
    get: () => token,
    set: (_, value) => { token = { value }; }
  }));
  const admin = await db.admin.create({ data: { username: "admin", passwordHash: "unused" } });
  const { PUT } = require("../src/app/api/admin/family-pass/route.ts");
  const { POST } = require("../src/app/api/public/access/family-pass/route.ts");
  const { POST: check } = require("../src/app/api/public/access/check/route.ts");
  const { familyGrantKey } = require("../src/server/family-pass.ts");
  const { setStoryTrialMinutes } = require("../src/server/mini-access.ts");
  const { listMiniProgramUsers, applyMiniProgramAccess } = require("../src/server/mini-users.ts");
  const openId = "guest";
  process.env.WECHAT_MINI_APP_ID = "test";
  process.env.WECHAT_MINI_APP_SECRET = "test";
  t.mock.method(global, "fetch", async () => Response.json({ openid: openId }));
  const call = (route, data) => route(new Request("http://localhost", {
    method: route === PUT ? "PUT" : "POST", body: JSON.stringify(data)
  }));
  const status = async (familyToken, id = openId) => (await call(check, { openId: id, familyToken })).json();
  const redeem = password => call(POST, { code: "mock", password });
  const password = "local-test-only";
  assert.equal((await status()).familyPassEnabled, false);
  assert.equal((await call(PUT, { password })).status, 401);
  await createSession(admin.id);
  assert.equal((await call(PUT, { password: "short" })).status, 400);
  assert.deepEqual(await (await call(PUT, { password })).json(), { enabled: true });
  assert.equal((await status()).familyPassEnabled, true);
  await setStoryTrialMinutes(17);
  assert.equal((await redeem("incorrect")).status, 403);
  const first = await (await redeem(password)).json();
  const grant = await status(first.token);
  assert.equal(grant.accessMode, "family");
  assert.equal(grant.applicationStatus, "not_applied");
  assert.ok(grant.remainingMs > 1010000 && grant.remainingMs <= 1020000);
  assert.equal((await status(first.token, "different")).allowed, false);
  assert.equal((await status()).allowed, false);
  const item = (await listMiniProgramUsers()).items.find(user => user.openId === openId);
  assert.equal(item.familyExpiresAt, first.expiresAt);
  assert.equal(item.allowed, false);
  const key = familyGrantKey(openId);
  const value = JSON.parse((await db.siteConfig.findUnique({ where: { key } })).value);
  value.expiresAt = new Date(0).toISOString();
  await db.siteConfig.update({ where: { key }, data: { value: JSON.stringify(value) } });
  assert.equal((await status(first.token)).allowed, false);
  await applyMiniProgramAccess({ openId, nickname: "亲友" });
  const second = await (await redeem(password)).json();
  assert.equal((await status(second.token)).accessMode, "family");
  assert.equal((await status(first.token)).trialMinutes, 17);
  await call(PUT, { password: "second-test-only" });
  assert.equal((await status(second.token)).allowed, false);
  for (let i = 0; i < 5; i++) assert.equal((await redeem(password)).status, 403);
  assert.equal((await redeem(password)).status, 429);
  await call(PUT, { password: null });
  assert.equal((await status()).familyPassEnabled, false);
});
