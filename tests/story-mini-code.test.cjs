// node --import tsx --test tests/story-mini-code.test.cjs
const { test } = require('node:test')
const assert = require('node:assert/strict')
const sharp = require('sharp')
const { storyMiniCode } = require('../src/server/story-mini-code.ts')

test('release codes use distinct stable story IDs, cache successes and hide WeChat errors', async t => {
  process.env.WECHAT_MINI_APP_ID = 'test-app'
  process.env.WECHAT_MINI_APP_SECRET = 'test-only'
  const image = await sharp({ create: { width: 640, height: 640, channels: 3, background: 'white' } }).png().toBuffer()
  const scenes = []
  let tokens = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const body = JSON.parse(options.body)
    if (url.endsWith('/stable_token')) {
      tokens++
      assert.equal(body.force_refresh, false)
      return Response.json({ access_token: 'mock', expires_in: 7200 })
    }
    assert.equal(body.page, 'pages/story-detail/index')
    assert.equal(body.env_version, 'release')
    assert.equal(body.check_path, true)
    scenes.push(body.scene)
    if (body.scene === 'unverified') return Response.json({ errcode: 85412 })
    return new Response(image)
  })
  const [a,b,c] = await Promise.all(['first','first','second'].map(storyMiniCode))
  assert.equal(a.type, 'image/png')
  assert.equal(a, b)
  assert.ok(c)
  assert.equal(await storyMiniCode('first'), a)
  assert.equal(await storyMiniCode('bad&scene'), null)
  assert.equal(await storyMiniCode('unverified'), null)
  assert.equal(await storyMiniCode('third'), null)
  assert.deepEqual(scenes,['first','second','unverified'])
  assert.equal(tokens,1)
})
