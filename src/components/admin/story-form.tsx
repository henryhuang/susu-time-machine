"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/field";
import { Toast } from "@/components/ui/toast";
import { StoryDTO } from "@/types/story";
import { inputDate } from "@/lib/dates";
import { generateStoryDraft } from "@/lib/admin-api";
import { EditableImage, UploadWidget } from "@/components/admin/upload-widget";

export function StoryForm({
  story,
  defaultLocation = "",
  displayName
}: {
  story?: StoryDTO;
  defaultLocation?: string;
  displayName: string;
}) {
  const router = useRouter();
  const initialImages = useMemo<EditableImage[]>(
    () => story?.images.map((image, index) => ({ groupId: image.groupId, imageUrl: image.imageUrl, sortOrder: image.sortOrder ?? index })) || [],
    [story]
  );
  const [title, setTitle] = useState(story?.title || "");
  const [slug, setSlug] = useState(story?.slug || "");
  const [summary, setSummary] = useState(story?.summary || "");
  const [content, setContent] = useState(story?.content || "");
  const [location, setLocation] = useState(story?.location || defaultLocation);
  const [storyDate, setStoryDate] = useState(story ? inputDate(story.storyDate) : inputDate(new Date()));
  const [tags, setTags] = useState(story?.tags.join("，") || "");
  const [coverImage, setCoverImage] = useState(story?.coverImage || "");
  const [groups, setGroups] = useState(story?.groups ?? []);
  const [uploading, setUploading] = useState(false);
  const [images, setImages] = useState(initialImages);
  const [aiPrompt, setAiPrompt] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [toast, setToast] = useState("");

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (uploading || saving) return;
    setSaving(true);
    setError("");
    const payload = {
      title,
      slug: slug.trim() || undefined,
      summary,
      content,
      location,
      storyDate,
      tags: tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
      groups,
      coverImage,
      images
    };

    try {
      const response = await fetch(story ? `/api/admin/stories/${story.id}` : "/api/admin/stories", {
        method: story ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || "保存失败");
      router.push("/admin/stories");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  async function handleGenerate() {
    const shouldGenerateSummary = !summary.trim();
    const shouldGenerateContent = !content.trim();

    if (!shouldGenerateSummary && !shouldGenerateContent) {
      setToast("摘要和正文都已有内容，无需生成。");
      return;
    }

    setGenerating(true);
    setToast("");

    try {
      const data = await generateStoryDraft({
        title,
        summary,
        storyDate,
        location,
        tags: tags.split(/[,，]/).map((tag) => tag.trim()).filter(Boolean),
        content,
        aiPrompt,
        imageUrls: images.map((image) => image.imageUrl)
      });
      if (shouldGenerateContent && data.content?.trim()) {
        setContent(data.content.trim());
      }
      if (shouldGenerateSummary && data.summary?.trim()) {
        setSummary(data.summary.trim());
      }
    } catch (err) {
      setToast(err instanceof Error ? err.message : "正文生成失败");
    } finally {
      setGenerating(false);
    }
  }

  return (
    <>
      {toast ? <Toast message={toast} onClose={() => setToast("")} /> : null}
      <form onSubmit={submit} className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="grid gap-5">
        {error ? <div className="rounded-lg bg-[#fdecef] px-4 py-3 text-sm font-semibold text-susu-red">{error}</div> : null}
        <section className="grid gap-4 rounded-lg border border-susu-line bg-white p-4 shadow-card">
          <Field label="标题">
            <Input value={title} onChange={(event) => setTitle(event.target.value)} required maxLength={80} placeholder={`例如：${displayName}搭了一座小城堡`} />
          </Field>
          <Field label="摘要" hint="可选。只想记录标题和照片时可以留空。">
            <Textarea value={summary} onChange={(event) => setSummary(event.target.value)} maxLength={240} placeholder="用一两句话记住这个瞬间" />
          </Field>
          <Field label="正文" hint="可选。留空时详情页只展示标题和照片。">
            <Textarea value={content} onChange={(event) => setContent(event.target.value)} className="min-h-64" placeholder={`记录今天发生了什么，${displayName}说了什么，或者这一刻为什么值得留下。`} />
          </Field>
          <Field label="想表达的关键语句" hint="不会保存到数据库，只会在本次 AI 生成时作为写作方向。">
            <Textarea
              value={aiPrompt}
              onChange={(event) => setAiPrompt(event.target.value)}
              maxLength={500}
              className="min-h-24"
              placeholder="例如：想写出她第一次主动分享玩具时的认真和开心，不要写得太夸张。"
            />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="button" variant="secondary" onClick={handleGenerate} disabled={generating}>
              {generating ? "生成中..." : "让 AI 生成"}
            </Button>
            <p className="text-sm text-susu-muted">会根据标题、摘要、日期、地点、标签和已有正文生成，不会自动保存。</p>
          </div>
        </section>
        <UploadWidget groups={groups} onGroupsChange={setGroups} uploading={uploading} setUploading={setUploading} images={images} coverImage={coverImage} onImagesChange={setImages} onCoverChange={setCoverImage} />
        </div>
        <aside className="grid content-start gap-5">
          <section className="grid gap-4 rounded-lg border border-susu-line bg-white p-4 shadow-card">
            <Field label="自定义路径" hint="可选。填写后前台地址变为 /stories/你的路径，留空则使用默认 ID。仅支持小写字母、数字和连字符。">
              <Input
                value={slug}
                onChange={(event) => setSlug(event.target.value)}
                placeholder="例如：monthly-202604"
                maxLength={120}
                pattern="^[a-z0-9]+(?:-[a-z0-9]+)*$"
              />
            </Field>
            <Field label="故事日期">
              <Input type="date" value={storyDate} onChange={(event) => setStoryDate(event.target.value)} required />
            </Field>
            <Field label="地点" hint="新建故事时会自动带入站点设置中的默认地点。">
              <Input
                value={location}
                onChange={(event) => setLocation(event.target.value)}
                maxLength={120}
                placeholder="例如：上海植物园"
              />
            </Field>
            <Field label="标签" hint="用中文逗号或英文逗号分隔。">
              <Input value={tags} onChange={(event) => setTags(event.target.value)} placeholder="日常，成长，生日" />
            </Field>
            <div className="rounded-lg bg-peach-50 p-3 text-sm text-susu-muted">
              <div className="flex justify-between">
                <span>封面图</span>
                <strong className={coverImage ? "text-[#4c9f75]" : "text-susu-orange"}>{coverImage ? "已设置" : "未设置"}</strong>
              </div>
              <div className="mt-2 break-all text-xs">{coverImage || "上传图片后可设置封面"}</div>
            </div>
            <Button variant="primary" disabled={saving || uploading}>
              {saving ? "保存中..." : story ? "保存修改" : "发布故事"}
            </Button>
          </section>
        </aside>
      </form>
    </>
  );
}
