import { prisma } from "../src/lib/prisma";
import { createStoryShortLinkSync } from "../src/server/short-links";

async function main() {
  const sync = createStoryShortLinkSync();
  if (!sync) throw new Error("请配置 SHORT_LINK_API_URL");

  const stories = await prisma.story.findMany({
    where: { shortUrl: null },
    select: { id: true, shortUrl: true },
    orderBy: { id: "asc" }
  });
  let failed = 0;
  for (const story of stories) {
    try {
      await sync(story);
    } catch (error) {
      failed++;
      console.error(`故事 ${story.id}：${error instanceof Error ? error.message : "同步失败"}`);
    }
  }
  console.log(`短链同步完成。成功 ${stories.length - failed}，失败 ${failed}。`);
  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "短链补建失败");
  process.exitCode = 1;
}).finally(() => prisma.$disconnect());
