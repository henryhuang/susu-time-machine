// node --import tsx --test tests/mini-access.test.cjs
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { execFileSync } = require("node:child_process");

test("免权限仅限故事，保留已批准、待审批和个人资产权限，关闭后恢复", async t => {
  const dir = mkdtempSync(join(tmpdir(), "mini-access-"));
  process.env.DATABASE_URL = "file:" + join(dir, "test.db");
  writeFileSync(join(dir, "test.db"), "");
  process.env.PERSONAL_ASSET_AUTHORIZED_OPENIDS = "";
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync(process.execPath, [join(__dirname, "..", "node_modules", "prisma", "build", "index.js"), "migrate", "deploy"], { stdio: "pipe" });
  const { prisma } = require("../src/lib/prisma.ts");
  const { isStoryAccessOpen, setStoryAccessOpen } = require("../src/server/mini-access.ts");
  const { isPersonalAssetOpenIdAuthorized } = require("../src/server/personal-asset-config.ts");
  const { POST: check } = require("../src/app/api/public/access/check/route.ts");
  const { POST: apply } = require("../src/app/api/public/access/apply/route.ts");
  const post = async (route, body) => (await route(new Request("http://localhost", {
    method: "POST", body: JSON.stringify(body)
  }))).json();
  const users = () => prisma.miniProgramUser.findMany({ orderBy: { id: "asc" } });
  try {
    assert.equal(await isStoryAccessOpen(), false);
    await prisma.miniProgramUser.create({ data: { openId: "family", allowed: true } });
    const pending = { openId: "pending", nickname: "小姨", applicationMessage: "请核对" };
    assert.equal((await post(apply, pending)).applicationStatus, "pending");
    const before = await users();
    await setStoryAccessOpen(true);
    for (const openId of ["pending", "family", "visitor"]) {
      assert.deepEqual(await post(check, { openId }), { allowed: true, permissions: ["story:read"], accessMode: "open" });
    }
    assert.equal((await post(apply, { ...pending, nickname: "changed" })).allowed, true);
    assert.deepEqual(await users(), before);
    assert.equal(await isPersonalAssetOpenIdAuthorized("visitor"), false);
    assert.equal(await isPersonalAssetOpenIdAuthorized("pending"), false);
    await setStoryAccessOpen(false);
    assert.equal((await post(check, { openId: "pending" })).applicationStatus, "pending");
    assert.equal((await post(check, { openId: "family" })).allowed, true);
    assert.equal((await post(check, { openId: "visitor" })).allowed, false);
  } finally {
    await prisma.$disconnect();
  }
});
