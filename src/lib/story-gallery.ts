import type { StoryDTO } from "@/types/story";

export function storyGallery(story: Pick<StoryDTO, "images" | "groups" | "coverImage">) {
  const cover = story.coverImage?.trim();
  const byGroup = new Map<string, string[]>();
  for (const image of story.images) {
    const url = image.imageUrl.trim();
    if (!url) continue;
    const key = image.groupId ?? "";
    const urls = byGroup.get(key) ?? [];
    urls.push(url);
    byGroup.set(key, urls);
  }

  // A separate cover leads the preview. A grouped cover keeps its place in the group.
  const photos = cover && !story.images.some(image => image.imageUrl.trim() === cover) ? [cover] : [];
  const sections = [...story.groups, null].map(group => {
    const urls = byGroup.get(group?.id ?? "") ?? [];
    const start = photos.length;
    photos.push(...urls);
    return { group, indexes: urls.map((_, i) => start + i) };
  });
  const heroIndex = cover ? photos.indexOf(cover) : -1;
  // The cover is already shown above the gallery. Count only visible photos in “更多”.
  const visible = sections.map(section => section.group ? section : {
    ...section, indexes: section.indexes.filter(index => index !== heroIndex)
  }).filter(section => section.indexes.length > 0);
  return { photos, sections: visible, heroIndex };
}
