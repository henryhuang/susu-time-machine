const { test } = require('node:test')
const assert = require('node:assert/strict')
const { storyInputSchema } = require('../src/lib/validators.ts')
const { storyGallery } = require('../src/lib/story-gallery.ts')

const story = { title: '散步', storyDate: '2026-12-22' }
const park = { id: 'park', title: '公园', description: '散步', date: '2026-12-20', location: '上海' }
const photo = (id, groupId) => ({ imageUrl: 'https://example.com/' + id, groupId })

test('旧故事保留原有顺序，独立封面不占用第一张配图的位置', () => {
  const images = [photo(1), photo(2)]
  const parsed = storyInputSchema.parse({ ...story, images, coverImage: photo(3).imageUrl })
  assert.deepEqual(parsed.groups, [])
  const gallery = storyGallery(parsed)
  assert.equal(gallery.heroIndex, 0)
  assert.deepEqual(gallery.sections[0].indexes, [1, 2])
  assert.deepEqual(gallery.photos, [3, 1, 2].map(id => photo(id).imageUrl))
})

test('分组在前，未分组在末尾，组内保序，封面在预览中只出现一次', () => {
  const images = [photo(1, 'home'), photo(2, 'park'), photo(3, null), photo(4, 'park')]
  const parsed = storyInputSchema.parse({ ...story, images, groups: [park, { id: 'home' }], coverImage: images[1].imageUrl })
  const gallery = storyGallery(parsed)
  assert.deepEqual(gallery.sections[0].group, park)
  assert.deepEqual(gallery.sections.map(s => s.indexes), [[0, 1], [2], [3]])
  assert.equal(gallery.sections[2].group, null)
  assert.deepEqual(gallery.photos, [2, 4, 1, 3].map(id => photo(id).imageUrl))
  assert.equal(gallery.heroIndex, 0)
})

test('拒绝重复分组、无效日期和不存在的分组引用', () => {
  for (const fields of [
    { groups: [park, park] },
    { groups: [{ ...park, date: '2026-02-30' }] },
    { groups: [park], images: [photo(1, 'home')] }
  ]) assert.equal(storyInputSchema.safeParse({ ...story, ...fields }).success, false)
})

test('更多仅计入正文可见的照片，空组和仅含封面的更多都隐藏', () => {
  const coverImage = photo(1).imageUrl
  const gallery = (...extras) => storyGallery({ groups: [park], coverImage, images: [photo(1), ...extras] })
  assert.deepEqual(gallery().sections, [])
  assert.deepEqual(gallery(photo(2, 'park')).sections, [{ group: park, indexes: [0] }])
  assert.deepEqual(gallery(photo(2)).sections, [{ group: null, indexes: [1] }])
})
