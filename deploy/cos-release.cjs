// Only the runner signs requests. Neither the URLs nor credentials belong in logs.
const COS = require("cos-nodejs-sdk-v5");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");

const {
  DEPLOY_COS_BUCKET: Bucket, DEPLOY_COS_REGION: Region,
  DEPLOY_COS_SECRET_ID: SecretId, DEPLOY_COS_SECRET_KEY: SecretKey,
  RUNNER_TEMP,
} = process.env;
const id = process.argv[2];

function sign() {
  if (!SecretId || !SecretKey || !/^[a-z0-9-]+-\d+$/.test(Bucket || "") ||
      !/^[a-z]+-[a-z0-9-]+$/.test(Region || "") || !/^[a-f0-9]{40}-\d+-\d+$/.test(id)) {
    throw new Error("Invalid configuration");
  }
  const cos = new COS({ SecretId, SecretKey, Protocol: "https:" });
  const Key = `susu/releases/${id}.tar.gz`;
  for (const Method of ["PUT", "GET"]) {
    const url = cos.getObjectUrl({ Bucket, Region, Key, Method, Sign: true, Expires: 1800 });
    const parsed = new URL(url);
    if (parsed.origin !== `https://${Bucket}.cos.${Region}.myqcloud.com` ||
        parsed.pathname !== "/" + Key || !parsed.searchParams.get("q-signature") ||
        /["\\\s]/.test(url)) throw new Error("Invalid signed URL");
    writeFileSync(join(RUNNER_TEMP, "susu-ssh", Method), `url = "${url}"\n`,
      { mode: 0o600, flag: "wx" });
  }
}

try {
  sign();
} catch {
  console.error("Cannot sign COS release requests. Check deployment credentials, bucket and region.");
  process.exitCode = 1;
}
