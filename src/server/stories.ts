import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { parseTags, normalizeTags } from "@/lib/tags";
import { storyGroupSchema, type StoryInput } from "@/lib/validators";
import { StoryDTO } from "@/types/story";

export function serializeStory<T extends { tags: string; storyDate: Date; createdAt: Date; updatedAt: Date }>(
  story: T & {
    id: string;
    title: string;
    slug: string | null;
    summary: string;
    content: string;
    location: string;
    coverImage: string | null;
    shortUrl: string | null;
    groups: Prisma.JsonValue;
    images?: { groupId: string | null; id?: string; imageUrl: string; sortOrder: number; createdAt: Date }[];
  }
): StoryDTO {
  return {
    id: story.id,
    title: story.title,
    slug: story.slug,
    summary: story.summary,
    content: story.content,
    location: story.location,
    coverImage: story.coverImage,
    shortUrl: story.shortUrl,
    tags: parseTags(story.tags),
    groups: storyGroupSchema.array().parse(story.groups),
    images: story.images?.map((image) => ({
      id: image.id,
      groupId: image.groupId,
      imageUrl: image.imageUrl,
      sortOrder: image.sortOrder,
      createdAt: image.createdAt.toISOString()
    })) ?? [],
    storyDate: story.storyDate.toISOString(),
    createdAt: story.createdAt.toISOString(),
    updatedAt: story.updatedAt.toISOString()
  };
}

const storyOrder: Prisma.StoryOrderByWithRelationInput[] = [
  { storyDate: "desc" },
  { createdAt: "desc" },
  { id: "desc" }
];

export async function listStories(options?: {
  page?: number;
  pageSize?: number;
  query?: string;
  tag?: string;
}) {
  const page = Math.max(options?.page || 1, 1);
  const pageSize = Math.min(Math.max(options?.pageSize || 10, 1), 50);
  const where: Prisma.StoryWhereInput = {};

  if (options?.query) {
    where.title = { contains: options.query };
  }

  if (options?.tag) {
    where.tags = { contains: options.tag };
  }

  const [items, total] = await Promise.all([
    prisma.story.findMany({
      where,
      include: { images: { orderBy: { sortOrder: "asc" } } },
      orderBy: storyOrder,
      skip: (page - 1) * pageSize,
      take: pageSize
    }),
    prisma.story.count({ where })
  ]);

  return {
    items: items.map(serializeStory),
    page,
    pageSize,
    total,
    hasMore: page * pageSize < total
  };
}

export async function getStory(idOrSlug: string) {
  const include = { images: { orderBy: { sortOrder: "asc" } } } as const;
  const story = await prisma.story.findUnique({ where: { id: idOrSlug }, include })
    ?? await prisma.story.findUnique({ where: { slug: idOrSlug }, include });

  return story ? serializeStory(story) : null;
}

export async function getStoryNeighbors(id: string) {
  const options = {
    cursor: { id },
    skip: 1,
    take: 1,
    select: { id: true, slug: true, title: true }
  } satisfies Prisma.StoryFindManyArgs;

  const [[previous], [next]] = await Promise.all([
    prisma.story.findMany({ ...options, orderBy: storyOrder }),
    prisma.story.findMany({
      ...options,
      orderBy: [{ storyDate: "asc" }, { createdAt: "asc" }, { id: "asc" }]
    })
  ]);

  return { previous, next };
}

export async function createStory(input: StoryInput) {
  return prisma.story.create({
    data: {
      title: input.title,
      slug: input.slug || null,
      summary: input.summary,
      content: input.content,
      location: input.location,
      storyDate: new Date(input.storyDate),
      coverImage: input.coverImage || input.images[0]?.imageUrl || null,
      groups: input.groups,
      tags: normalizeTags(input.tags),
      images: {
        create: input.images.map((image, index) => ({
          groupId: image.groupId,
          imageUrl: image.imageUrl,
          sortOrder: image.sortOrder ?? index
        }))
      }
    },
    include: { images: { orderBy: { sortOrder: "asc" } } }
  });
}

export async function updateStory(id: string, input: StoryInput) {
  return prisma.$transaction(async (tx) => {
    await tx.storyImage.deleteMany({ where: { storyId: id } });
    return tx.story.update({
      where: { id },
      data: {
        title: input.title,
        slug: input.slug || null,
        summary: input.summary,
        content: input.content,
        location: input.location,
        storyDate: new Date(input.storyDate),
        coverImage: input.coverImage || input.images[0]?.imageUrl || null,
        groups: input.groups,
        tags: normalizeTags(input.tags),
        images: {
          create: input.images.map((image, index) => ({
            groupId: image.groupId,
            imageUrl: image.imageUrl,
            sortOrder: image.sortOrder ?? index
          }))
        }
      },
      include: { images: { orderBy: { sortOrder: "asc" } } }
    });
  });
}
