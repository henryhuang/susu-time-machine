import { prisma } from '@/lib/prisma'
import { storyMiniCode } from '@/server/story-mini-code'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ idOrSlug: string }> }) {
  const { idOrSlug } = await params
  const select = { id: true }
  const story = await prisma.story.findUnique({ where: { id: idOrSlug }, select })
    ?? await prisma.story.findUnique({ where: { slug: idOrSlug }, select })
  if (!story) return new Response(null, { status: 404 })
  const code = await storyMiniCode(story.id)
  if (!code) return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
  return new Response(code.bytes, {
    headers: {
      'Content-Type': code.type,
      'Cache-Control': 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff'
    }
  })
}
