import type { StoryInput } from "@/lib/validators";

export type StoryGroup = StoryInput["groups"][number];

export type StoryImageDTO = {
  groupId?: string | null;
  id?: string;
  imageUrl: string;
  sortOrder: number;
  createdAt?: string;
};

export type StoryDTO = {
  id: string;
  title: string;
  slug: string | null;
  summary: string;
  content: string;
  location: string;
  coverImage: string | null;
  shortUrl: string | null;
  storyDate: string;
  tags: string[];
  groups: StoryGroup[];
  images: StoryImageDTO[];
  createdAt: string;
  updatedAt: string;
};
