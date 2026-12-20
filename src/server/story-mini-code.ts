type Code = { bytes: ArrayBuffer; type: string }
type Token = { value: string; expires: number }

const cache = new Map<string, { code: Code; expires: number }>()
const pending = new Map<string, Promise<Code | null>>()
let token: Token | undefined
let refreshing: Promise<Token> | undefined
let retryAfter = 0

async function wechat(path: string, body: object) {
  const response = await fetch('https://api.weixin.qq.com/' + path, {
    method: 'POST', cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(6000)
  })
  if (!response.ok) throw new Error('WeChat request failed')
  return response
}

class WechatError extends Error {
  constructor(readonly code: number) { super('WeChat API error') }
}

async function refreshToken(): Promise<Token> {
  const appid = process.env.WECHAT_MINI_APP_ID
  const secret = process.env.WECHAT_MINI_APP_SECRET
  if (!appid || !secret) throw new Error('Missing mini program configuration')
  const res = await wechat('cgi-bin/stable_token', {
    grant_type: 'client_credential', appid, secret, force_refresh: false
  })
  const data = await res.json()
  if (!data.access_token) throw new WechatError(Number(data.errcode))
  return { value: data.access_token, expires: Date.now() + Math.max(0, Number(data.expires_in) - 300) * 1000 }
}

async function getToken() {
  if (token && token.expires > Date.now()) return token
  refreshing ??= refreshToken().then(result => token = result).finally(() => { refreshing = undefined })
  return refreshing
}

async function generate(id: string, retry = true): Promise<Code> {
  const current = await getToken()
  const res = await wechat('wxa/getwxacodeunlimit?access_token=' + encodeURIComponent(current.value), {
    page: 'pages/story-detail/index', scene: id, env_version: 'release', check_path: true, width: 640
  })
  // WeChat also returns errors with HTTP 200. Only serve a decoded, square image.
  const bytes = await res.arrayBuffer()
  const signature = new Uint8Array(bytes)
  if (signature[0] === 0xff || signature[0] === 0x89) {
    const sharp = (await import('sharp')).default
    const meta = await sharp(Buffer.from(bytes), { limitInputPixels: 4096000 }).metadata()
    if ((meta.format === 'png' || meta.format === 'jpeg') && meta.width === meta.height && meta.width >= 280) {
      return { bytes, type: 'image/' + meta.format }
    }
    throw new Error('Unexpected image')
  }
  const code = Number(JSON.parse(new TextDecoder().decode(bytes)).errcode)
  if (retry && [40001, 40014, 42001].includes(code)) {
    if (token === current) token = undefined
    return generate(id, false)
  }
  throw new WechatError(code)
}

export async function storyMiniCode(id: string): Promise<Code | null> {
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(id)) return null
  const hit = cache.get(id)
  if (hit && hit.expires > Date.now()) return hit.code
  const running = pending.get(id)
  if (running) return running
  if (Date.now() < retryAfter || pending.size >= 8) return null
  const job = generate(id).then(code => {
    if (cache.size >= 100) cache.delete(cache.keys().next().value!)
    cache.set(id, { code, expires: Date.now() + 86400000 })
    return code
  }).catch((error: unknown) => {
    // Verification or release may be pending. Avoid repeated requests and never log tokens.
    const code = error instanceof WechatError ? error.code : undefined
    retryAfter = Date.now() + (code === 85412 || code === 41030 ? 300000 : 30000)
    console.warn('Story mini code unavailable', code ?? 'request failed')
    return null
  }).finally(() => { pending.delete(id) })
  pending.set(id, job)
  return job
}
