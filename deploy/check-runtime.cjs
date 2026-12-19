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
  const db = new PrismaClient({ datasourceUrl: "file::memory:" });
  try {
    assert.equal((await db.$queryRawUnsafe("SELECT 1 AS ok"))[0].ok, 1n);
  } finally {
    await db.$disconnect();
  }
}
check().catch(error => { console.error(error); process.exitCode = 1; });
