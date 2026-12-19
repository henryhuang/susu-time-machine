// Run as an isolated non-root account. Only read objects from the configured upload prefix.
const { createRequire } = require("node:module");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const COS = createRequire("/opt/susu-time-machine/current/package.json")("cos-nodejs-sdk-v5");
const e = process.env;
const cos = new COS({ SecretId: e.TENCENT_COS_SECRET_ID, SecretKey: e.TENCENT_COS_SECRET_KEY });
const base = e.TENCENT_COS_PUBLIC_BASE_URL.replace(/\/+$/, "") + "/";
const prefix = e.TENCENT_COS_UPLOAD_PREFIX.replace(/\/+$/, "") + "/";
const hash = (data) => createHash("sha256").update(data).digest("hex");
const manifest = "manifest.json";
const previous = new Map((fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest)) : [])
  .map(([url, , , digest]) => [url, digest]));

async function main() {
  const urls = JSON.parse(fs.readFileSync(0, "utf8"));
  const records = [];
  for (const url of urls) {
    if (!url.startsWith(base)) throw new Error("Unexpected asset host");
    const Key = decodeURIComponent(new URL(url).pathname.slice(1));
    if (!Key.startsWith(prefix) || Key.split("/").includes("..")) throw new Error("Unexpected asset prefix");
    const file = hash(url);
    let data = fs.existsSync(file) ? fs.readFileSync(file) : null;
    if (!data || hash(data) !== previous.get(url)) {
      const result = await cos.getObject({ Bucket: e.TENCENT_COS_BUCKET, Region: e.TENCENT_COS_REGION, Key });
      data = result.Body;
      if (!Buffer.isBuffer(data) || !data.length) throw new Error("Empty asset");
      fs.writeFileSync(file + ".part", data, { mode: 0o600 });
      fs.renameSync(file + ".part", file);
    }
    records.push([url, "media/" + file, data.length, hash(data)]);
  }
  if (!records.length) throw new Error("No image references");
  fs.writeFileSync(manifest + ".part", JSON.stringify(records));
  fs.renameSync(manifest + ".part", manifest);
  const keep = new Set(records.map(([url]) => hash(url)));
  for (const file of fs.readdirSync(".")) {
    if (/^[a-f0-9]{64}$/.test(file) && !keep.has(file)) fs.unlinkSync(file);
  }
  console.log("Verified media objects:", records.length);
}
main().catch(() => { console.error("Media backup failed. Check COS permissions and references."); process.exitCode = 1; });
