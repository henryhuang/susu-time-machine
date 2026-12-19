# 酥酥时光机

一个用于记录和展示酥酥成长故事的内容管理型网站。首版采用 Next.js App Router 一体化实现，包含前台展示、后台控制台、管理员登录、SQLite 数据存储、Prisma ORM 和腾讯云 COS 图片上传。

## 技术方案说明

- 前端与后端：Next.js + TypeScript + App Router
- 样式：Tailwind CSS，视觉沿用原型里的桃粉、浅蓝、浅绿、白色卡片和 8px 圆角
- 数据库：SQLite
- ORM：Prisma
- 鉴权：单管理员账号，bcrypt 密码哈希，HTTP Only JWT Cookie
- 图片：后台经服务端接口上传到腾讯云 COS，前端不暴露 SecretId / SecretKey
- 部署：Linux、Node.js 22 与 systemd

## 项目目录结构

```text
.
├─ prisma/
│  └─ schema.prisma
├─ public/
├─ scripts/
│  └─ seed-admin.ts
├─ src/
│  ├─ app/
│  │  ├─ (site)/
│  │  │  ├─ page.tsx
│  │  │  └─ stories/
│  │  ├─ admin/
│  │  │  ├─ login/
│  │  │  ├─ page.tsx
│  │  │  └─ stories/
│  │  └─ api/
│  │     ├─ auth/
│  │     ├─ public/
│  │     ├─ admin/
│  │     └─ upload/
│  ├─ components/
│  │  ├─ admin/
│  │  ├─ site/
│  │  └─ ui/
│  ├─ lib/
│  ├─ server/
│  └─ types/
├─ .env.example
├─ deploy/
├─ package.json
└─ README.md
```

## Prisma 数据模型设计

核心模型位于 `prisma/schema.prisma`：

```prisma
model Admin {
  id           String   @id @default(cuid())
  username     String   @unique
  passwordHash String
  createdAt    DateTime @default(now())
  updatedAt    DateTime @updatedAt
}

model Story {
  id          String       @id @default(cuid())
  title       String
  summary     String
  content     String
  location    String       @default("")
  coverImage  String?
  storyDate   DateTime
  tags        String       @default("[]")
  images      StoryImage[]
  createdAt   DateTime     @default(now())
  updatedAt   DateTime     @updatedAt
}

model StoryImage {
  id        String   @id @default(cuid())
  storyId   String
  imageUrl  String
  sortOrder Int      @default(0)
  createdAt DateTime @default(now())
  story     Story    @relation(fields: [storyId], references: [id], onDelete: Cascade)
}
```

`tags` 首版用 JSON 字符串保存，降低复杂度；后续如果需要标签页、统计和批量管理，可迁移为独立 Tag 表。

## 前台页面实现代码

- 首页：`src/app/(site)/page.tsx`
- 时间轴列表：`src/app/(site)/stories/page.tsx`
- 故事详情：`src/app/(site)/stories/[id]/page.tsx`
- 前台布局：`src/app/(site)/layout.tsx`
- 404：`src/app/not-found.tsx`
- 加载态：`src/app/(site)/loading.tsx`
- 故事卡片：`src/components/site/story-card.tsx`
- 图片预览：`src/components/site/image-preview.tsx`

## 后台控制台实现代码

- 登录页：`src/app/admin/login/page.tsx`
- 仪表盘：`src/app/admin/page.tsx`
- 故事列表：`src/app/admin/stories/page.tsx`
- 新增故事：`src/app/admin/stories/new/page.tsx`
- 编辑故事：`src/app/admin/stories/[id]/edit/page.tsx`
- 后台框架：`src/components/admin/admin-shell.tsx`
- 故事表单：`src/components/admin/story-form.tsx`
- 上传组件：`src/components/admin/upload-widget.tsx`
- 删除确认：`src/components/admin/delete-story-button.tsx`

## 登录鉴权实现代码

- 会话逻辑：`src/server/auth.ts`
- 登录接口：`src/app/api/auth/login/route.ts`
- 登出接口：`src/app/api/auth/logout/route.ts`
- 当前管理员：`src/app/api/auth/me/route.ts`
- 后台页面保护：`src/components/admin/protected-admin.tsx`

鉴权使用 HTTP Only Cookie，Cookie 内是由 `AUTH_SECRET` 签名的 JWT。后台页面和管理接口都会校验登录状态。

## 图片上传实现代码

- COS 客户端与路径生成：`src/server/cos.ts`
- 上传接口：`src/app/api/upload/image/route.ts`
- 首页 Hero 专用上传接口：`src/app/api/upload/hero/route.ts`
- 首页 Hero 图片处理：`src/server/hero-image-processor.ts`
- 后台上传 UI：`src/components/admin/upload-widget.tsx`

上传路径格式示例：

```text
susu/stories/2026/04/xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.jpg
```

前端只把图片文件提交给 `/api/upload/image`，由服务端读取 COS 配置并上传。

## 首页 Hero 图片上传优化说明

后台“站点设置”中的首页主图使用专用上传流程：

- 支持 JPG/JPEG、PNG、WebP，单文件最大 10MB。
- 服务端使用 `sharp` 自动修正 EXIF 方向，并生成 800w、1200w WebP；原图宽度达到 1600px 时额外生成 1600w WebP。
- 同时居中裁剪生成 1200 × 630 的 JPG 和 WebP 分享图。首页 Open Graph 和微信分享优先使用 JPG。
- 原图会保留在 COS，但首页不会直接加载原图。
- 首页通过 `<picture>`、`srcset` 和 `sizes` 自动选择合适的 WebP 变体，默认图片为 1200w，并设置首屏高优先级加载。
- 原图宽度小于 800px 时上传仍会完成，后台会提示清晰度风险。

COS 对象路径按以下结构保存，实际前缀由 `TENCENT_COS_UPLOAD_PREFIX` 控制：

```text
<prefix>/hero/<year>/<month>/original/<uuid>.<ext>
<prefix>/hero/<year>/<month>/processed/<uuid>-800.webp
<prefix>/hero/<year>/<month>/processed/<uuid>-1200.webp
<prefix>/hero/<year>/<month>/processed/<uuid>-1600.webp
<prefix>/hero/<year>/<month>/processed/<uuid>-share-1200x630.jpg
<prefix>/hero/<year>/<month>/processed/<uuid>-share-1200x630.webp
```

`home_hero_image` 仍使用原有 `SiteConfig` 字符串字段：旧数据中的单一 URL 会继续使用；新上传图片保存为 JSON 元数据并优先使用 `variants`。手动输入外部 URL 仍会保存为旧格式。

如果以后迁移到 OSS、S3 或其他对象存储，只需替换 `src/server/cos.ts` 中的对象上传和公开 URL 生成逻辑；`src/server/hero-image-processor.ts`、配置结构和前端响应式渲染无需改变。

## API 接口实现代码

认证：

- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/auth/me`

公开接口：

- `GET /api/public/stories?page=1&pageSize=10`
- `GET /api/public/stories/:id`

后台管理接口：

- `GET /api/admin/stories`
- `POST /api/admin/stories`
- `GET /api/admin/stories/:id`
- `PUT /api/admin/stories/:id`
- `DELETE /api/admin/stories/:id`

上传：

- `POST /api/upload/image`
- `POST /api/admin/stories/ai-generate`

小程序展示端接入文档：

- `docs/miniprogram-api.md`

个人资产详情小程序接口：

- `POST /api/personal-asset/auth/login`：微信 `code` 换 `openid`、白名单状态和资产接口 token
- `GET /api/personal-asset/auth/state`：读取当前 token 对应访问状态
- `GET /api/personal-asset/snapshots`：快照列表
- `GET /api/personal-asset/snapshots/latest`：最近一条快照
- `GET /api/personal-asset/snapshots/:id`：快照详情
- `POST /api/personal-asset/snapshots`：新增快照
- `PUT /api/personal-asset/snapshots/:id`：更新快照
- `DELETE /api/personal-asset/snapshots/:id`：删除快照
- `GET /api/personal-asset/data/export`：导出全部快照
- `POST /api/personal-asset/data/import`：覆盖导入
- `POST /api/personal-asset/data/import/append`：追加导入
- `DELETE /api/personal-asset/data/all`：清空数据

资产接口需要在请求头携带登录接口返回的 token：

```http
Authorization: Bearer <token>
```

白名单用户读取和写入 `real` 数据；非白名单用户只读取和写入隔离的 `demo` 数据，不能访问真实资产快照。

AI 正文生成说明：

- 后台“新增故事 / 编辑故事”页支持点击“让 AI 生成”
- 根据标题、摘要、日期、标签、已有正文、想表达的关键语句和图片辅助生成正文
- “想表达的关键语句”只用于本次 AI 生成，不保存到数据库
- 如果摘要为空，会生成摘要并回填；如果摘要已有内容，不会覆盖摘要
- 如果正文为空，会生成正文并回填；如果正文已有内容，不会覆盖正文
- 当前接入阿里云百炼 OpenAI 兼容接口，模型默认使用 `qwen3.6-plus`
- `DASHSCOPE_API_KEY` 只在服务端使用

## 公共组件与工具函数

- 按钮：`src/components/ui/button.tsx`
- 输入框：`src/components/ui/field.tsx`
- 标签：`src/components/ui/tag.tsx`
- 日期格式化：`src/lib/dates.ts`
- 图片兜底：`src/lib/images.ts`
- 标签解析：`src/lib/tags.ts`
- 表单校验：`src/lib/validators.ts`
- Story 服务层：`src/server/stories.ts`

## .env.example

复制 `.env.example` 为 `.env`：

```bash
cp .env.example .env
```

关键配置：

```env
DATABASE_URL="file:./dev.db"
APP_URL="http://localhost:3000"
AUTH_SECRET="replace-with-at-least-32-random-characters"
ADMIN_USERNAME="admin"
ADMIN_PASSWORD="change-me-before-deploy"
DASHSCOPE_API_KEY=""
DASHSCOPE_BASE_URL="https://dashscope.aliyuncs.com/compatible-mode/v1"
QWEN_MODEL="qwen3.6-plus"
AI_REQUEST_TIMEOUT_MS="45000"
AI_MAX_IMAGE_INPUTS="3"

BAIDU_ANALYTICS_ID=""

WECHAT_PERSONAL_ASSET_APPID=""
WECHAT_PERSONAL_ASSET_SECRET=""
WECHAT_OFFICIAL_ACCOUNT_APP_ID=""
WECHAT_OFFICIAL_ACCOUNT_APP_SECRET=""
PERSONAL_ASSET_AUTHORIZED_OPENIDS=""

TENCENT_COS_SECRET_ID=""
TENCENT_COS_SECRET_KEY=""
TENCENT_COS_BUCKET=""
TENCENT_COS_REGION="ap-shanghai"
TENCENT_COS_PUBLIC_BASE_URL=""
TENCENT_COS_UPLOAD_PREFIX="susu/stories"
```

百度统计仅加载在前台页面，不统计后台控制台和 API 请求：

- `BAIDU_ANALYTICS_ID`：百度统计站点代码中 `hm.js?` 后面的 ID。
- 配置留空时，不会加载百度统计脚本。

## 搜索引擎隐私配置

网站默认不允许搜索引擎索引：

- 页面元数据输出 `noindex`、`nofollow` 和 `noimageindex`。
- `/robots.txt` 对所有爬虫返回全站禁止抓取规则。
- 所有响应附带 `X-Robots-Tag`，覆盖页面、API 和图片资源。

这些规则用于阻止合规搜索引擎收录，不能替代登录验证或访问控制。

## 微信公众号分享卡片

故事详情页会在微信内通过公众号 JS-SDK 设置分享给朋友和朋友圈时使用的标题、摘要、封面及链接。生产环境请配置：

```env
APP_URL="https://susu-time-machine.cnhalo.com"
WECHAT_OFFICIAL_ACCOUNT_APP_ID="公众号 AppID"
WECHAT_OFFICIAL_ACCOUNT_APP_SECRET="公众号 AppSecret"
```

同时在微信公众平台完成以下设置：

1. 在“设置与开发 → 公众号设置 → 功能设置”中，将 `susu-time-machine.cnhalo.com` 配置为 JS 接口安全域名。
2. 按公众平台提示完成域名校验；仓库已包含 `public/MP_verify_iggJCjmKa8xBPrpV.txt`，部署后应能通过 `https://susu-time-machine.cnhalo.com/MP_verify_iggJCjmKa8xBPrpV.txt` 访问。
3. 在“设置与开发 → 基本配置”中，把服务器出口公网 IP 加入 IP 白名单，否则服务端无法获取 `access_token`。
4. 确保公众号账号拥有 JS-SDK 分享接口权限，并使用 HTTPS 访问页面。

服务端接口 `GET /api/public/wechat/jssdk?url=...` 负责缓存 `access_token` 和 `jsapi_ticket` 并生成页面签名；公众号 AppSecret 不会发送到浏览器。

COS 说明：

- `TENCENT_COS_SECRET_ID` 和 `TENCENT_COS_SECRET_KEY` 只配置在服务端
- `TENCENT_COS_BUCKET` 示例：`my-bucket-1250000000`
- `TENCENT_COS_REGION` 示例：`ap-shanghai`
- 如果绑定了 CDN 或自定义域名，把 `TENCENT_COS_PUBLIC_BASE_URL` 设置为公开访问域名
- 如果不设置公开域名，系统会使用 `https://{Bucket}.cos.{Region}.myqcloud.com/{key}`

## 本地运行

```bash
npm install
cp .env.example .env
npx prisma migrate dev --name init
npm run seed
npm run dev
```

打开：

- 前台：http://localhost:3000
- 后台：http://localhost:3000/admin

## 生产部署

Node.js 22 和 systemd 的部署、每日备份与恢复方法见 [运维说明](docs/operations.md)。
生产数据库保留在 /app/susu-time-machine/data/app.db。发布包不包含生产配置、数据库和本地草稿。

## Nginx 反向代理

已提供一份宿主机 Nginx 配置：

```text
nginx/susu-time-machine.conf
```

默认反代到 应用监听的本机端口：

```text
127.0.0.1:5174
```

使用步骤：

```bash
sudo cp nginx/susu-time-machine.conf /etc/nginx/conf.d/susu-time-machine.conf
sudo nginx -t
sudo systemctl reload nginx
```

上线前需要替换配置里的：

```text
your-domain.com
www.your-domain.com
```

这份配置只启用 HTTP，不包含 HTTPS 跳转和证书配置。如果后续要启用 HTTPS，再增加 `443 ssl` server 即可。

## 初始化管理员的方法

首版使用 Prisma seed 脚本初始化或更新单管理员：

```bash
ADMIN_USERNAME=admin ADMIN_PASSWORD='your-strong-password' npm run seed
```

脚本会执行 upsert：

- 管理员不存在时创建
- 管理员已存在时更新密码哈希

生产部署不会运行 seed。请务必把 `.env` 中的 `ADMIN_PASSWORD` 改成强密码。

## 后续第二阶段优化建议

1. 增加 COS 临时密钥直传，保留服务端签发权限，减少服务器带宽压力。
2. 引入轻量富文本，例如 Markdown 编辑与安全渲染。
3. 标签独立建表，支持标签页、聚合统计和批量维护。
4. 增加故事草稿、发布状态和预览链接。
5. 增加图片压缩、缩略图和 EXIF 日期读取。
6. 增加 Playwright 端到端测试，覆盖登录、增删改和前台展示。
7. 数据库迁移到 PostgreSQL，适配更长期的数据增长。
