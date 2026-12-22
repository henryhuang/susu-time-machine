"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import type { StoryGroup, StoryImageDTO } from "@/types/story";

export type EditableImage = StoryImageDTO;

export function UploadWidget({
  groups,
  onGroupsChange,
  uploading,
  setUploading,
  images,
  coverImage,
  onImagesChange,
  onCoverChange
}: {
  groups: StoryGroup[];
  onGroupsChange: (groups: StoryGroup[]) => void;
  uploading: boolean;
  setUploading: (value: boolean) => void;
  images: EditableImage[];
  coverImage: string;
  onImagesChange: (images: EditableImage[]) => void;
  onCoverChange: (url: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState("");
  const [target, setTarget] = useState<string | null>(null);
  const dragged = useRef<number | null>(null);
  const active = groups.find((group) => group.id === selected);
  const tabs = [{ id: "", title: "未分组" }, ...groups].map((group, index) => ({
    id: group.id,
    label: group.title.trim() || `分组 ${index}`,
    photos: images.map((image, index) => ({ image, index })).filter(({ image }) => (image.groupId || "") === group.id)
  }));
  const visible = tabs.find((tab) => tab.id === selected)!.photos;

  function addGroup() {
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    onGroupsChange([...groups, { id, title: "", description: "", date: "", location: "" }]);
    setSelected(id);
  }

  function editGroup(patch: Partial<StoryGroup>) {
    onGroupsChange(groups.map((group) => (group.id === selected ? { ...group, ...patch } : group)));
  }

  function deleteGroup() {
    if (!window.confirm("删除这个分组及其说明？组内照片会保留并移回未分组。")) return;
    onGroupsChange(groups.filter((group) => group.id !== selected));
    onImagesChange(images.map((image) => (image.groupId === selected ? { ...image, groupId: null } : image)));
    setSelected("");
  }

  function assign(index: number, id: string) {
    if (uploading || id === selected) return;
    onImagesChange(images.map((image, i) => (i === index ? { ...image, groupId: id || null } : image)));
  }
  const [error, setError] = useState("");

  async function upload(files: FileList | null) {
    if (!files?.length) return;
    setUploading(true);
    setError("");
    try {
      const next = [...images];
      for (const file of Array.from(files)) {
        const form = new FormData();
        form.append("file", file);
        const response = await fetch("/api/upload/image", { method: "POST", body: form });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || "上传失败");
        next.push({ groupId: selected || null, imageUrl: data.url, sortOrder: next.length });
        if (!coverImage && next.length === 1) onCoverChange(data.url);
        onImagesChange([...next]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "上传失败");
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function remove(index: number) {
    const next = images.filter((_, i) => i !== index).map((image, index) => ({ ...image, sortOrder: index }));
    onImagesChange(next);
    if (!next.some((image) => image.imageUrl === coverImage)) onCoverChange(next[0]?.imageUrl || "");
  }

  function move(index: number, delta: number) {
    const next = [...images];
    const target = visible[visible.findIndex((photo) => photo.index === index) + delta]?.index;
    if (target === undefined) return;
    [next[index], next[target]] = [next[target], next[index]];
    onImagesChange(next.map((image, order) => ({ ...image, sortOrder: order })));
  }

  return (
    <div id="images" className="rounded-lg border border-susu-line bg-white p-4 shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-bold">故事图片</h3>
          <p className="text-sm text-susu-muted">拖动照片到分组按钮，或在照片下方选择分组。新照片会上传到当前分组。</p>
        </div>
        <div className="flex gap-2">
          <Button type="button" onClick={addGroup} disabled={uploading}>
            ＋ 新建分组
          </Button>
          <Button type="button" variant="primary" onClick={() => inputRef.current?.click()} disabled={uploading}>
            {uploading ? "上传中..." : "上传图片"}
          </Button>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(event) => upload(event.target.files)}
        />
      </div>
      {error ? (
        <div className="mt-3 rounded-lg bg-[#fdecef] px-3 py-2 text-sm font-semibold text-susu-red">{error}</div>
      ) : null}
      <fieldset disabled={uploading} className="min-w-0">
        {groups.length > 0 && (
          <div className="sticky top-16 z-10 flex max-h-[35vh] flex-wrap overflow-y-auto gap-2 border-b border-susu-line bg-white py-3">
            {tabs.map((tab) => (
              <Button
                key={tab.id}
                type="button"
                aria-pressed={tab.id === selected}
                variant={tab.id === selected ? "primary" : "secondary"}
                className={target === tab.id ? "ring-4 ring-peach-100" : ""}
                onClick={() => setSelected(tab.id)}
                onDragOver={(event) => {
                  if (dragged.current === null) return;
                  event.preventDefault();
                  setTarget(tab.id);
                }}
                onDragLeave={() => setTarget(null)}
                onDrop={(event) => {
                  if (dragged.current === null) return;
                  event.preventDefault();
                  assign(dragged.current, tab.id);
                  dragged.current = null;
                  setTarget(null);
                }}
              >
                <span className="pointer-events-none max-w-40 truncate">{tab.label}</span>
                <span className="pointer-events-none text-xs">{tab.photos.length}</span>
              </Button>
            ))}
          </div>
        )}
        {active && (
          <div className="mt-4 grid gap-3 rounded-lg bg-peach-50 p-4 sm:grid-cols-2">
            <div className="flex items-center justify-between sm:col-span-2">
              <Field label="分组标题">
                <Input value={active.title} maxLength={80} onChange={(e) => editGroup({ title: e.target.value })} />
              </Field>
              <Button type="button" size="sm" variant="ghost" className="text-susu-red" onClick={deleteGroup}>
                删除分组
              </Button>
            </div>
            <Field label="日期">
              <Input type="date" value={active.date} onChange={(e) => editGroup({ date: e.target.value })} />
            </Field>
            <Field label="地点">
              <Input
                value={active.location}
                maxLength={120}
                onChange={(e) => editGroup({ location: e.target.value })}
              />
            </Field>
            <div className="sm:col-span-2">
              <Field label="描述">
                <Textarea value={active.description} onChange={(e) => editGroup({ description: e.target.value })} />
              </Field>
            </div>
          </div>
        )}
        {!visible.length && active && (
          <p className="mt-4 text-sm text-susu-muted">这里还没有照片。点击“未分组”，再把照片拖到上方的分组按钮。</p>
        )}
        <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map(({ image, index }, position) => (
            <div key={index} className="overflow-hidden rounded-lg border border-susu-line bg-white">
              <div
                className="relative aspect-[4/3] bg-peach-50 [&[draggable=true]]:cursor-grab"
                draggable={!uploading && groups.length > 0}
                onDragStart={(event) => {
                  dragged.current = index;
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", String(index));
                }}
                onDragEnd={() => {
                  dragged.current = null;
                  setTarget(null);
                }}
              >
                <Image
                  draggable={false}
                  src={image.imageUrl}
                  alt="故事图片"
                  fill
                  sizes="300px"
                  className="object-cover"
                />
                {coverImage === image.imageUrl ? (
                  <span className="absolute left-2 top-2 rounded-full bg-peach-500 px-3 py-1 text-xs font-bold text-white">
                    封面
                  </span>
                ) : null}
              </div>
              <div className="flex flex-wrap gap-2 p-3">
                {groups.length > 0 && (
                  <select
                    aria-label={`第 ${position + 1} 张照片的分组`}
                    value={selected}
                    className="w-full rounded-lg border border-susu-line bg-white p-2 text-sm"
                    onChange={(event) => assign(index, event.target.value)}
                  >
                    {tabs.map((tab) => (
                      <option key={tab.id} value={tab.id}>
                        {tab.label}
                      </option>
                    ))}
                  </select>
                )}
                <Button type="button" size="sm" variant="ghost" onClick={() => onCoverChange(image.imageUrl)}>
                  设为封面
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => move(index, -1)}>
                  上移
                </Button>
                <Button type="button" size="sm" variant="secondary" onClick={() => move(index, 1)}>
                  下移
                </Button>
                <Button type="button" size="sm" variant="ghost" className="text-susu-red" onClick={() => remove(index)}>
                  删除
                </Button>
              </div>
            </div>
          ))}
        </div>
      </fieldset>
    </div>
  );
}
