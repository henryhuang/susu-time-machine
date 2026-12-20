# 酥酥时光机运维

## 发布

只有 main 推送和 main 的手动 CD 会发布。不要重跑旧 Docker 工作流。
GitHub Actions 在 Ubuntu x64 用 Node 22 构建。CI 和 CD 均执行 bash deploy/build.sh。
先对全新临时 SQLite 库执行迁移，再构建、打包、解压到独立目录做 HTTP 测试。
发布包包含 server.js、追踪依赖、.next、public、Prisma 模型和迁移、运行检查及短链补建入口。
体积按解压目录的磁盘占用统计，超过 200 MiB 发出警告。运行期间的缓存另计。
目标机需兼容构建机的 CPU、glibc、OpenSSL 与 Node 22。切换前以服务账号在私有临时目录执行 SQLite 查询、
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

### 配置腾讯云 COS 中转（可选）

未配置时自动使用 rsync，原有 SSH 配置仍然必需。启用后，Runner 将压缩包上传至 COS，
服务器使用 HTTPS 主动下载。生产服务器只需已有的 curl 和有效的 CA 证书，不保存 COS 密钥。

1. 创建部署专用的**私有读写**存储桶，优先选择靠近服务器的地域。确认桶策略未授权匿名读取，
   不要使用公开的故事图片桶或 CDN 域名。发布对象继承桶权限，签名 URL 不会把公开桶变成私有桶。
2. 在 COS 控制台为前缀 `susu/releases/` 配置上传 7 天后删除对象的生命周期规则。
   开启版本控制时同时配置历史版本过期。工作流不会更改桶策略、生命周期或删除云端对象。
3. 为部署单独创建 CAM 子用户，只允许对上述前缀执行 `name/cos:PutObject` 和
   `name/cos:GetObject`。按[腾讯云授权指引](https://cloud.tencent.com/document/practice/436/31923)替换示例的地域、APPID 和完整桶名，不需要全桶管理权限。

```json
{
  "version": "2.0",
  "statement": [{
    "effect": "allow",
    "action": ["name/cos:PutObject", "name/cos:GetObject"],
    "resource": ["qcs::cos:ap-shanghai:uid/1250000000:example-1250000000/susu/releases/*"]
  }]
}
```

4. 在 GitHub 仓库 Settings → Secrets and variables → Actions 中配置下表四项。
   不要把密钥放在 Variables、仓库文件或命令行参数中。部署凭证与业务的 `TENCENT_COS_*` 分开管理。

| 类型 | 名称 | 值 |
| --- | --- | --- |
| Repository variable | `DEPLOY_COS_BUCKET` | 完整桶名，如 `example-1250000000`，含 APPID |
| Repository variable | `DEPLOY_COS_REGION` | 桶地域，如 `ap-shanghai` |
| Repository secret | `DEPLOY_COS_SECRET_ID` | 部署子用户的 SecretId |
| Repository secret | `DEPLOY_COS_SECRET_KEY` | 部署子用户的 SecretKey |

Runner 用现有 COS SDK 分别签发 30 分钟有效的 PUT、GET 请求，签名仅适用于
`susu/releases/<commit SHA>-<run ID>-<run attempt>.tar.gz`。签名文件权限为 0600，
下载地址通过 SSH 标准输入传递给 curl，摘要另经 SSH 传递。禁止输出签名文件或启用 curl 详细跟踪。
清空四项配置可恢复纯 rsync。凭证泄露时立即禁用对应密钥。

首次使用时检查 CD 的 `COS upload HTTP 200`、`COS download HTTP 200`（续传为 206）、
两次 SHA256 校验及健康检查。对比上传和下载总耗时与之前 rsync 耗时。
403 时检查子用户权限、完整桶名、地域和时钟，连接超时则分别检查 Runner 和服务器到桶域名的网络。

### 上传、校验与重试

CD 总时限 60 分钟，从首个步骤开始计时。构建和传输共用前 48 分钟，
留出远端校验和激活时间。构建日志记录压缩包字节数与 SHA256。SSH 凭证只写入
Runner 临时目录，结束时由 always() 步骤删除。连接超时 20 秒，心跳间隔 30 秒，
连续 3 次无回应则断开。主机密钥不匹配时通过独立渠道核对并更新 SSH_KNOWN_HOSTS，
始终启用严格校验。服务器使用现有 rsync 3.2.7、flock 和 GNU coreutils。

1. COS 发布单次限时 160 秒，前 25 秒内的瞬时错误可重试一次。
   上传速度连续 30 秒低于包大小除以 160 秒所需的平均速率时，提前回退，避免从头重传。
   curl 退出码 28 表示超时（含低速中止），HTTP 100 仅为临时响应，只有最终 HTTP 200 才算发布成功。未配置、签名或发布失败、时间不足时直接使用 rsync。
   发布成功后最多尝试两次 HTTPS 下载，单次限时 400 秒，断开后从已有字节续传。第三次改用 rsync。
   服务端下载与 rsync 合计最多三次，校验不符后的重传也计入。两条路径共用同一临时文件
   `releases/<commit SHA>-<run ID>-<run attempt>.tar.gz.part`。
   rsync over SSH 使用 `--partial --append-verify --info=progress2`，两端均关闭额外压缩。
   查看带 UTC 时间的字节数、速度、预计剩余时间及每次实际用时。rsync 的 I/O 超时为 180 秒，
   在剩余预算内先后等待 15、30 秒，最多传输 3 次，同一次运行始终复用该路径。
2. 远端计算 SHA256，匹配后在同一目录原子改名为 `.tar.gz`。追加模式可能跳过等长或更大的文件，
   因此不依赖 rsync 退出码判断完整性。摘要不符时删除损坏包（退出码 42），在校验步骤用剩余次数从头上传。
   远端校验限时 60 秒，连接异常、锁冲突或耗尽次数均停止激活。
3. 激活只接受正式包，在独占锁内再次核对摘要，再解压、比较 Prisma 目录、检查依赖、备份、切换并检查服务。
   远端激活限时 7 分钟，超时后预留 3 分钟处理回滚。单次重启限时 60 秒，健康检查约 60 秒。
   若出现 SQLite 错误 14，检查服务账号的临时目录权限，勿放开发布目录写权限。

### 中断处理与验证

- GitHub 生产并发组串行运行。接收端 rsync 持有 `releases/.deploy.lock` 共享锁，
  COS 下载、清理、校验改名和激活使用同一把独占锁，最多等待 20 秒。遇到锁冲突先核实其他发布进度，勿删除锁文件。
- 上传失败或强制取消后，无需 Runner 登录清理。后续 SSH 准备步骤按服务器 ctime 清理超过 24 小时的
  标准命名普通包和残包，跳过本次 ID、软链接及非标准名称。重新运行 Actions 会分配新 ID，不能跨运行续传。
  失败目录在下一次健康发布后过期，按 current、切换前版本及进程工作目录保护，连续失败时需监控磁盘占用。
- 如在切换期间强制终止，先核实 `readlink -f /opt/susu-time-machine/current`、
  `systemctl show -p MainPID --value susu-time-machine` 对应的 `/proc/<pid>/cwd`、服务日志及
  `http://127.0.0.1:5174/api/public/stories?pageSize=1` 和首页。SIGKILL 或断电无法保证退出钩子执行。
  如自动回滚失败，确认没有部署占锁，依据日志中上一健康版本的路径，在独占锁内原子切回并重启复查。
- Ubuntu CI 执行 `bash deploy/test-release.sh`，本机 rsync 通过模拟 SSH 截断数据流，
  检查续传字节数、校验、并发、回滚与清理。systemd、HTTP 和备份为模拟，随后独立构建和冒烟测试使用真实包。
  安装 npm 依赖后，`python3 deploy/test-cos.py` 使用测试密钥、本机 HTTPS 服务和真实 curl 验证签名请求、
  断点续传与回退，不向腾讯云发请求，也不验证真实 CAM 权限。
  需要验证公网链路时，在隔离测试主机设置独立密钥和已核验的主机公钥，用临时非生产工作流运行相同步骤。
  测试时可给 rsync 添加 `--bwlimit=32`，中途断开一次再核对续传与摘要，另一次在上传中取消任务，
  确认仅遗留残包且 current 和 MainPID 未变。不要用生产 CD 做故障注入。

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
