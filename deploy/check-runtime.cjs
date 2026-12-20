// Run from the extracted release, including on the host before activation.
const { PrismaClient } = require("@prisma/client");
const sharp = require("sharp");
const COS = require("cos-nodejs-sdk-v5");
const assert = require("node:assert/strict");
async function check() {
  assert.equal(typeof COS, "function");
  const image = sharp({ create: { width: 4, height: 4, channels: 3, background: "white" } });
  await image.clone().jpeg().toBuffer();
  await image.webp().toBuffer();
  // Prisma can resolve file::memory: relative to its read-only schema directory.
  const fs = require("node:fs");
  const dir = fs.mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "susu-check-"));
  try {
    const db = new PrismaClient({ datasourceUrl: `file:${dir}/check.db` });
    try {
      assert.equal((await db.$queryRawUnsafe("SELECT 1 AS ok"))[0].ok, 1n);
    } finally {
      await db.$disconnect();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
