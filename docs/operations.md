# 酥酥时光机运维

## 发布

只有 main 推送和 main 的手动 CD 会发布。不要重跑旧 Docker 工作流。
GitHub Actions 在 Ubuntu x64 用 Node 22 构建。CI 和 CD 均执行 bash deploy/build.sh。
先对全新临时 SQLite 库执行迁移，再构建、打包、解压到独立目录做 HTTP 测试。
发布包包含 server.js、追踪依赖、.next、public、Prisma 模型和迁移、运行检查及短链补建入口。
体积按解压目录的磁盘占用统计，超过 200 MiB 发出警告。运行期间的缓存另计。
目标机需兼容构建机的 CPU、glibc、OpenSSL 与 Node 22。切换前以服务账号执行内存库查询、
sharp JPEG/WebP 转码和 COS SDK 加载检查。失败时保留现有服务，先核对构建机和目标机的原生平台。
需要 REMOTE_HOST、REMOTE_USER（部署脚本需要 root）、SSH_PRIVATE_KEY、SSH_KNOWN_HOSTS。
已验证的 SSH 公钥行以 susu-time-machine-production 为主机别名。REMOTE_PORT 默认 22。
APP_ENV_FILE 不再参与部署。

- /opt/susu-time-machine/runtime 为独立 Node 22 安装，包含 npm。
  服务账号为 susu-time-machine。服务器无需安装或复制依赖。
- /opt/susu-time-machine/current 指向 releases 中的活动版本。每次发布先校验并备份，
  再切换链接和重启。检查 MainPID 的工作目录、故事 API 和首页，失败自动切回原目录并复查。
  成功后只保留当前版和切换前的成功版。跳过软链接、非标准目录及仍有进程在用的目录。
  失败残留的标准版本在下次成功后清理。
- systemd 按顺序加载 /app/susu-time-machine/.env 和 /etc/default/susu-time-machine。
  后者来自 deploy/susu-time-machine.defaults。应用仅监听 127.0.0.1:5174。
  运行账号只需写数据目录和当前版本的 .next/cache。管理员、微信、COS、AI 配置留在服务器。
- systemd 模板安装在 /etc/systemd/system，backup.sh 安装在 /opt/susu-time-machine/。
  发布脚本自动写入 susu-time-machine.service.d/90-susu-standalone.conf 并 daemon-reload，
  只覆盖启动命令。新包使用 node server.js 并固定 HOSTNAME=127.0.0.1，旧包仍走 next start。
  首次发布前确认 current 指向正常运行的版本，且没有其他覆盖 ExecStart 的冲突配置。
  基础单元与备份脚本独立于应用发布。修改后需单独安装，执行 systemctl daemon-reload 并重启对应服务。
- 日常发布不执行 migrate、db push、seed 或补数据，Prisma 目录发生变化则停止。
  结构变更需独立评审，在副本上验证并规划回滚后另行发布。

```bash
systemctl status susu-time-machine
journalctl -u susu-time-machine -n 50 --no-pager
systemctl list-timers susu-time-machine-backup.timer
systemctl start susu-time-machine-backup.service
journalctl -u susu-time-machine-backup -n 30 --no-pager
```

## 备份与恢复

每天北京时间 03:30 由 systemd timer 调度，停机错过时补跑。SQLite 在线快照通过完整性、
外键和表检查后，与 .env 和 SHA-256 清单归档到 /var/backups/susu-time-machine。
每日保留最近 90 份，发布前保留最近 30 份。包含敏感数据，仅 root 可访问。

每日额外备份至独立的 restic 加密仓库，复用主机 /etc/server-config-backup/env 的凭据。
数据库与媒体快照以 susu-daily 和 susu-media-daily 标签各自保留 180 天窗口。妥善异地保管 restic 密码和 COS 恢复凭据。
初次迁移前的 pre-systemd 和 media-pre-systemd 快照分别包含数据库配置和当时引用的 COS 图片。
图片清单 manifest.json 记录原 URL、备份文件、长度与 SHA-256。数据库备份本身不包含图片原件。

每天数据库备份成功后，media.sh 从快照读取故事图片、封面和首页主图 URL，
用独立账号 susu-media 调用 backup-media.cjs。只读取指定 COS 前缀。
/var/lib/susu-media/media 由该账号独占，父目录归 root，组 susu-media 可遍历。
按上传时生成的唯一 URL 增量下载，并复核本地 SHA-256。该策略假设新照片使用新链接，
不捕获同名覆盖、未关联的对象和外部微信头像。源桶版本控制需要另行核实。
media.sh 和 backup-media.cjs 安装在 /opt/susu-time-machine，后者需允许 susu-media 读取。
请同时关注定时任务状态与日志，媒体任务失败时当天数据库备份仍然有效。

在受信任的 root 会话中恢复到全新临时目录。不要把恢复目标设为生产目录。

```bash
umask 077
source /etc/server-config-backup/env
export RESTIC_REPOSITORY="${RESTIC_REPOSITORY%/}-susu-private-v1"
restic snapshots
restore_dir=$(mktemp -d)
restic restore latest --tag susu-daily --target "$restore_dir" --verify
restic restore latest --tag susu-media-daily --target "$restore_dir/photos" --verify
(cd "$restore_dir" && sha256sum -c checksums && sqlite3 -readonly app.db 'PRAGMA integrity_check; PRAGMA foreign_key_check;')
```

应用异常优先切回旧程序，保留原数据库。仅在确认数据损坏且核对恢复点后才恢复数据。
先暂停写入和定时器，等待备份结束，停服务并另存现有数据目录。核实恢复库的迁移记录、
故事、图片和用户记录后再替换。禁止混用新旧 SQLite 日志。确认属主为 susu-time-machine，
目录权限 0700、数据库权限 0600，再启动服务和定时器。通过首页、故事接口和小程序核验。

## 故事短链

服务器 .env 中的 SHORT_LINK_API_URL 指向 http://127.0.0.1:9000，SHORT_LINK_API_TOKEN
为独立服务令牌。ShortLink 只存令牌摘要。不要把令牌放入浏览器、Git 或构建变量。
新增或编辑时补建缺失短链，失败不影响故事保存。微信卡片沿用原网址，复制和浏览器分享优先使用短链。
首次上线单独执行已审核的 Prisma 迁移 20261206000000_add_story_short_url。
补建命令为 npm run stories:short-links，须在当前发布目录以服务账号加载生产服务相同的环境文件后执行。
只更新 shortUrl 为空的故事，不修改编辑时间。可安全重试，停用或冲突的映射需人工核对。
