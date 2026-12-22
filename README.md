# CloudPhoto — 全栈私有云相册系统

> 一款生产级全栈私有云相册，基于 **React 18 + Azure Functions v4 + Azure Blob Storage + Cosmos DB** 独立设计与实现，具备完整的用户认证、群组共享、多媒体管理、智能推荐与渐进式性能优化体系，累计实现 **85+ 功能迭代**，全程使用 GitHub Actions + OIDC 自动化部署至 Azure。

**用户手册：** [USER_GUIDE.md](doc/USER_GUIDE.md)

| 层 | 技术栈 | 托管 |
|---|---|---|
| 前端 | React 18 · TypeScript 5 · Vite 5 · CSS Modules | Azure Static Web Apps |
| 后端 | Azure Functions v4 · Node.js 24 · TypeScript | Azure Functions (Consumption) |
| 算法库 | `@cloudphoto/algorithm` — 带宽 / 渲染 / 分页 / 优先级算法（纯 TS，无平台依赖）| monorepo 内部包 |
| 存储 | Azure Blob Storage（用户委托 SAS，无账户密钥） | East Asia |
| 数据库 | Azure Cosmos DB NoSQL（托管身份，无连接字符串） | East Asia |
| 反向代理 | Nginx 1.24 · HTTP/2 · Let's Encrypt SSL · TCP BBR 拥塞控制（中国大陆入口） | Azure VM B2s · Southeast Asia |
| CI/CD | GitHub Actions · Node 24 · OIDC 无密码部署 | GitHub |

---

## 架构

### 直连模式（国际访问）

```text
brave-sand-053b07a00.7.azurestaticapps.net   ← Azure Static Web Apps（前端）
        │
        │  HTTPS + CORS
        ▼
cloudphoto-api.azurewebsites.net/api/*       ← Azure Functions v4（后端）
        │
        ├── Azure Cosmos DB NoSQL (cloudphoto)
        │       ├── users      (分区键: /id)
        │       ├── admins     (分区键: /id)
        │       ├── groups     (分区键: /id)
        │       ├── invites    (分区键: /id)
        │       ├── sharelinks (分区键: /id)
        │       ├── changelogs (分区键: /id)
        │       └── moments    (分区键: /id)
        │
        └── Azure Blob Storage (photostorage / photos)
                └── 时效用户委托 SAS（2小时，无密钥）
```

### VM 反向代理模式（中国大陆访问）

```text
用户浏览器
    │
    │  https://cloudphotos.top
    ▼
cloudphotos.top  ← Azure VM · Southeast Asia（当前 A 记录：20.195.27.151）
Nginx 反向代理  ← Let's Encrypt SSL · 自动续签
    │
    ├── /api/*  ──►  cloudphoto-api.azurewebsites.net/api/*
    ├── /media/* ─►  photostorage.blob.core.windows.net/photos/*
    │
    └── /*      ──►  brave-sand-053b07a00.7.azurestaticapps.net
```

`azurewebsites.net` 和 `azurestaticapps.net` 在中国大陆访问不稳定；VM 作为境外中转，所有请求统一走 `cloudphotos.top`，用户无需翻墙。

详细部署步骤见 [DEPLOYMENT.md](doc/DEPLOYMENT.md)。

本地开发时，Vite 将所有 `/api/*` 请求代理到 `localhost:7071`。生产环境当前已部署的 `cloudphotos.top` 与 `www.cloudphotos.top` 都解析到 Nginx，优先走同源 `/api`；SWA 默认域名直达 Azure Functions。`cn.cloudphotos.top`、`global.cloudphotos.top` 与 `www` 智能 DNS 分流仍是规划配置，启用前不能作为可用入口。只读请求在线路网络或网关故障时双向回退；照片列表、动态视频、回收站和地理搜索等高成本读取不会仅因 5 秒内未返回响应头就向同一后端重放。写请求默认不重放；精确 `POST /auth/login` 因只执行凭据校验、幂等 `lastLoginAt` upsert 与无状态 token 签发，可在同源线路 transport failure 或 502/503/504/521-524 后串行尝试一次 Azure，绝不 hedge 并发。注册始终只提交一次：`www` 会先识别 Nginx/SWA 落点并选择同源 `/api` 或 Azure Functions，默认 SWA 域名继续固定走主域代理。Backend 发布会幂等确保主域、`www` 与精确 SWA 源都在 Function App CORS allowlist 中并拒绝通配。若注册表单 lazy chunk 被瞬时网络或浏览器策略拦截，失败只降级注册面板并提供“刷新新版”，登录表单继续可用；loader 同时处理普通 rejection 和 Vite 安全接管错误后产生的空模块，hover、focus 和 click 预载都不会再触发整个认证页错误边界。精确 `POST /photos/locations/recover` 不执行任何写入，也可串行回退和在 token refresh 后重放；其他 POST，包括上传、分享创建和位置修改，仍只调用一次。登录页同时监听已持久化和新到达的 PWA update-ready 状态，旧 Service Worker 客户端在未登录时也可通过“立即更新”显式激活等待版本；更新继续复用危险操作门禁，缺少 updater 或失败会显示错误。API 双线路竞速实现保留在独立 lazy chunk 中，登录的串行回退不加载该 chunk；已有会话恢复或用户提交登录/注册时会与认证工作区并行预热，避免把首个认证后请求的延迟转嫁给用户。

上传使用网络感知的加权并发：4G/快网预算 3，未知网络或 3G 预算 2，`saveData`/2G 预算 1；图片权重 1，视频或大文件权重 2，因此快网最多同时 3 张图片或 1 个视频 + 1 张图片，未知网络仍可并发 2 张小图。暂停只冻结新任务，已开始的 XHR 继续完成；批次进度只把成功文件计为完整大小，进行中、失败和取消项保留真实已上传字节。重试及线路回退的实际线传输单调累计并单独用于速度采样，不会把进度重置误算为负速度或把失败补成整文件。仅网络错误、超时、408/425/429/5xx 使用稳定 `uploadId` 重试，并遵守 `Retry-After` 与 60 秒上限的指数 full jitter；其余 4xx 立即显式失败。批次结束会在刷新照片库期间保留传输守卫，并明确显示成功、失败和取消数量；旧暂停状态不会覆盖 settled 结果，最终通知始终同时报告成功与失败数，并在存在时报告取消数。

新上传照片的位置链路不依赖浏览器 MIME 完整性：空 MIME、`application/octet-stream` 和 JPEG/HEIC 非标准 MIME 会通过最多 64 字节文件头及扩展名识别，客户端 `exifr` 与服务端 legacy upload 都能独立恢复 GPS。客户端坐标必须成对、finite 且在纬度 ±90°/经度 ±180° 内，否则服务端先读取 TIFF/HEIC EXIF GPS；若照片只含 Adobe/Microsoft XMP 的 `exif:GPSLatitude/GPSLongitude`，再从已受 20 MiB 上传上限约束的同一正文解析单段或 Extended XMP 中的数值/度分秒与方向，并执行相同的原子范围校验。最终坐标写入 Blob metadata、同步 Cosmos 并随上传响应返回。同名缓存照片会采用最新 GPS、拍摄时间、SAS 与派生图，记忆地图随上传显式刷新。`GET /photos` 会在一次授权 scope 内批量读取 Cosmos 位置索引，只为 Blob metadata 中完全没有 GPS 键的历史照片补齐合法坐标；查询以 1.5 秒真实 wall-clock timer 与 SDK AbortSignal 同时限界，即使 SDK 重试忽略取消也会及时非致命降级。位置行可使用当前 `name` 或历史 `photoName` 标识，同一行同时提供且值不一致时拒绝，别名不能让孤儿或跨空间行通过授权交集。带 `sourceBlobEtag` 的索引必须匹配当前 Blob ETag，旧版无来源 ETag 的合法行继续兼容，任何 versioned 行存在时都不得回退到 legacy 行；当前 Blob GPS、单边/非法 metadata、跨空间行、孤儿、重复、非法坐标与已证实过期的索引均不会被覆盖。列表返回显式 `gpsMetadataPresent` 与当前 Blob ETag，位置接口同时返回 `scope`、`name`/`photoName` 与索引来源 ETag，因此地图只有在服务端确认两个 GPS metadata 键都不存在时才接受 Cosmos-only 历史位置，并使用同一来源版本与空间校验。若合法索引根本不存在，记忆地图会把这类已证明 metadata 完全缺失的当前照片按每批最多 64 张提交到只读恢复端点；服务端先验证 personal/group/admin 空间，再以当前 ETag 的 `If-Match`、顺序扫描、8 MiB 总 Range 预算和 2.5 秒真实 wall-clock deadline 读取原图内 TIFF/HEIC、标准或 Extended XMP GPS，避免并发大图同时占满预算却没有候选完成。deadline 从认证后的 group membership 与 96 KiB 请求体门禁开始，授权或解析停滞也不会无限占用请求。该路径不写 Blob metadata、Cosmos 或扫描标记；客户端只接受同名、finite/range 且 `sourceBlobEtag` 精确匹配当前照片的结果，并把它视为当前 Blob 权威坐标。单次地图会话最多检查 512 张当前照片，并受 64 个批次与 128 MiB 实际/保守读取量共同限制，避免 N+1 HTTP 与无界正文扫描；超时或预算未完成的批次只读重试，不会触发回填。时间线计数、无位置筛选和地图共用同一有限坐标对分类；当前有效 Blob GPS 与索引冲突时仍以 Blob 为准，用户可见的有/无位置集合互斥且总数闭合。持久化照片列表使用版本化 schema 路径，升级后不会恢复缺少补齐 GPS 的旧缓存。位置编辑按当前 workspace 与照片名重新解析目标，目标离开当前照片分区时会中止等待中的 PATCH 并安全关闭。反向地理编码失败显示“地址暂不可用”，不会被误报为无 GPS，也不会在状态文案中回显坐标。

服务端在读取正文前检查 `Content-Length`，声明超限直接返回 413，缺失返回 411、非法返回 400；`arrayBuffer()` 后再次验证真实长度不超限且与声明一致。每个 Function 实例使用总权重 3、总声明字节 256 MiB，每用户权重 3、声明字节 220 MiB 的进程内准入，超限返回 `429 + Retry-After: 3`，lease 覆盖 Blob 写入及图片派生图生成并在 `finally` 释放。该限制明确只保护单实例内存，不是分布式限流；没有修改 `host.json` 的全站 HTTP concurrency，避免无证据地压低登录、列表和下载票据等轻请求吞吐。原文件下载继续由浏览器使用附件 SAS 直连 Blob，不经过 Functions 正文转发。

媒体也使用双线路：派生图继续用无响应体的 `HEAD` 在 Blob 直连和 `/media` 代理中选择线路；视频打开时只对浏览器可读的 `/media` 代理发送 `Range: bytes=0-1`，仅接受 `206` 并立即取消响应体，代理返回 `200`、失败或超时则让媒体元素直接尝试 Blob，避免用一个必然被存储 CORS 拒绝的 browser fetch 误判直连。播放中的 `waiting` / `stalled` 只有在可见、未暂停、未 seek、未结束且 4 秒没有时间进展时才切换一次线路；`readyState=4` 也不能覆盖真实的时间轴停滞。新线路在 metadata 恢复后还原位置、播放意图、静音、音量和倍速。跨域 Blob 播放不强制 CORS 模式，也不尝试可能污染 canvas 的 playback thumbnail capture；同源代理仍可安全执行封面截帧。两条线路耗尽后明确显示失败与重试，不会永久转圈或在直连/代理间循环；所有代理探测的非 `206` Range 响应都会主动取消响应体，避免忽略 Range 的线路继续下载完整视频。低信息或失效派生图会按登录代次与完整 workspace Blob 名进入内存 registry；即使 93 MB 大视频因 48 MiB 被动修复上限而不自动下载，用户主动播放后也会复用同一个已解码 viewer，在 `playing/timeupdate` 的非零时间点评分第一个有效画面并只持久化一次。第 0 帧、纯白/纯灰帧和 direct CORS-tainted 帧不会上传或消耗后续代理线路的修复机会，也不会创建第二个 video 或额外下载原文件。

照片列表使用按 `userId + role + groupId` 隔离的一小时 SWR 缓存：冷启动只发起一次列表请求；刷新页面时可先绘制最近的非空列表，再后台刷新，刷新失败仍显示错误提示。内存和 Cache Storage 各最多保留 24 个列表，过期项会清除。PWA 仅缓存可验证的 `200 GET` 媒体响应，Range/HEAD 和跨域 opaque 响应绕过缓存；媒体缓存保留 SAS 查询作为授权边界并限制为一小时，避免注销竞态中的迟到写入被其他账号复用。重要片段的离线浏览统计和诊断按 `userId + role + groupId` 派生本地键，浏览器内的近期公开分享链接按 `userId + role` 派生本地键；所有私有本地 JSON 都执行结构、大小和条目上限校验。注销、401、无效会话恢复、角色变化或账号切换会在认证 UI 更新前同步失效内存并删除照片列表、私有媒体、重要片段数据和近期分享链接；同时定向清除 Workbox expiration 数据库中仅属于私有照片缓存的元数据，并在活动写入结束后重复执行以阻止迟到记录复活。登录入口只保留轻量生命周期 shell；私有清理调用先 await 预缓存但不由 HTML preload 的最小 Cache Storage/fence reset chunk，再从该边界按需加载并 await 独立的 Workbox IndexedDB 扫描与删除实现。IDB purge chunk 不进入登录入口静态依赖或 service worker precache，且清理只通过 `cacheName` 索引游标删除，不读取 URL、SAS、照片名或包含 URL 的主键。私有媒体 Workbox 请求在开始时捕获清理 generation；SW 启动默认禁止私有写入，认证 owner 完成准备后才通过受确认的 fence 恢复，cleanup 则在删除前再次禁止写入。列表单独失效不会重开媒体 fence；Cache Storage、IDB、chunk 或 fence 任一失败都不会采用新 owner，并保留重试状态。应用壳/precache、`app-code-v1` 的 Cache Storage 与 expiration 元数据以及 service worker 注册均保持不变；数据库或对象仓库不存在时也不会创建、升级或整库删除。

个人和群组照片列表使用服务端目录游标分页：每页默认 24 张、最多 100 张，游标绑定授权 scope、目录 revision、不可变 snapshot 和最后一个稳定排序键。每次重建只写自己的 snapshot，Cosmos summary 通过 ETag 原子切换 active snapshot；同一 Blob 容器内按 scope 哈希保存的强一致 ETag fence 先后包围每次媒体 mutation、目录扫描和发布，跨 Functions 实例的分页读也必须在 Cosmos 查询前后看到同一 ready fence，且其 snapshot/revision 与 summary 完全一致。被取代或失败的重建不能覆盖当前目录行；每次兼容读取、成功发布及每个 revision 的后续首 page 会在同一 ready fence 下有界续清非 active snapshot，失败后由后续请求继续。目录就绪后，分页请求只查询同一 Cosmos partition 的 active snapshot，并仅为本页生成 SAS，不再扫描 Blob prefix、逐项读取属性或先签发整个图库。冷启动会立即显示最多 24 张仅含 thumbnail/preview 的只读预览和精确加载进度；完整数组到达前，筛选、周报、侧边栏统计、文件夹、重要片段、地图、胶囊与故事保持明确加载态。已有完整 SWR 缓存时继续显示旧完整图库，直到新完整结果原子替换；partial page 永不写入内存或持久化列表缓存。首次上线必须先发布 `writers-only` Backend，使所有媒体写入参与 fence 且分页请求继续回退完整数组；等待旧实例超过恢复窗口并核对健康后，再以独立提交切换到 `enabled`。首次访问尚未建立目录的 scope 才会兼容性执行一次完整列表并原子建目录；旧 Backend 返回数组时，新客户端也把它作为完整单页处理。

旧版全局 `cloudphoto_moments_*_v1` 和 `cf_recent_share_links` 数据没有可信账号归属，首次会话准备或退出页刷新时会直接删除而不会自动迁移给当前账号；只留下不含照片名、账号、诊断正文或公开分享 token 的清理标记。所有延迟写入都携带授权 owner + generation，分享请求在联网前固定 generation，退出或切号后返回的旧响应无法重建旧全局键或已失效范围的数据。私有键清理通过标准 `Storage.length` / `Storage.key()` 快照枚举，不依赖浏览器是否把存储键暴露为可枚举对象属性。云端托管分享仍由服务端管理；网格大小、FAB 位置、安装提示和按工作区限定的文件夹路径不属于这次私有数据清理范围。

公开分享链接由服务端成功创建后，即使浏览器因配额、隐私模式或存储权限无法写入近期记录，当前链接仍会正常显示并复制，界面会单独提示“未保存到最近记录”且不会重试非幂等的创建请求。近期记录的读取、删除和清空也会安全处理浏览器存储异常；认证 generation 失效仍优先中止显示与持久化，避免旧账号链接跨会话出现。

Blob 与 Nginx `/media` 的浏览器缓存均为 `private, max-age=3600, immutable`，短于 2 小时 SAS；Nginx CORS 仅回显 `cloudphotos.top` 受信域和实际 SWA 源 `https://brave-sand-053b07a00.7.azurestaticapps.net`，不会接受任意 `*.azurestaticapps.net`。

SWA 与 Nginx 模板统一使用 `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`。静态契约强制两端配置统一；生产 smoke 要求 SWA 直连值唯一且严格 canonical，并要求 Nginx 入口的第一个 effective HSTS 严格 canonical。Nginx 前端代理模板隐藏 SWA 上游的 HSTS、X-Content-Type-Options 与 X-Frame-Options，再由本地统一发出。仓库中的 Nginx 模板不会自动热加载到 VM，必须按部署文档手动应用后，线上尾部旧值与重复头才会消失；发布期间首值已 canonical 但尾部仍有旧本地值属于不阻断浏览器策略的基础设施 drift，不能宣称已完成 VM 热加载。

### 全球与中国大陆入口

#### 当前已部署（2026-08-11 权威 DNS 实测）

| 主机名 | 当前权威解析 | 状态 |
|---|---|---|
| `cloudphotos.top` | `A 20.195.27.151` | Nginx 生产入口 |
| `www.cloudphotos.top` | `A 20.195.27.151` | Nginx 生产入口 |
| `cn.cloudphotos.top` | `NXDOMAIN` | 未部署 |
| `global.cloudphotos.top` | `NXDOMAIN` | 未部署 |

以上结果来自权威服务器 `dns23.hichina.com`。生产 smoke 只检查实际可用的 `cloudphotos.top` 与 SWA 默认域名，不宣称 `cn`、`global` 或智能 DNS 已上线。

#### 规划 / 需 DNS 提供商配置

客户端回退只能处理 API/媒体故障；如果 HTML 入口本身在某个地区不可达，必须在 DNS 层分流。以下仅为规划记录，需先在 SWA/Nginx 配置对应自定义域名和证书，再由 DNS 提供商实施：

| 主机名 | DNS 记录 | 用途 |
|---|---|---|
| `cn.cloudphotos.top` | `A 20.195.27.151` | 大陆/受限网络备用入口 |
| `global.cloudphotos.top` | `CNAME brave-sand-053b07a00.7.azurestaticapps.net` | 海外直连入口 |
| `www.cloudphotos.top`（中国大陆线路） | `CNAME cn.cloudphotos.top` | 智能 DNS 大陆解析 |
| `www.cloudphotos.top`（境外线路） | `CNAME global.cloudphotos.top` | 智能 DNS 境外解析 |

`infra/nginx.conf` 提供不落入 SPA 的 `/healthz`，返回 `cloudphoto-proxy` 供未来智能 DNS 与客户端识别；SWA 同一路径提供 `cloudphoto-frontend` JSON 兜底。旧 Nginx 尚未热重载时可能把该 frontend JSON 继续反代给 `www`，客户端会同时检查同源响应的 Nginx `Server` 标识，避免把仍可用的 `/api` 错判为跨域直连。定时线上 smoke 会校验入口标识并分别检查两套 API。`www` 同时落到两个平台时必须使用可自动续签的 DNS-01 插件签发证书，避免 HTTP-01 校验被地域解析到另一端；`infra/setup.sh` 会拒绝缺少 DNS 插件参数或不可续签的 `--manual` 模式。裸域名 `cloudphotos.top` 可继续作为稳定的代理兜底入口。

---

## 功能列表

- **JWT 认证与自动刷新** — 2 小时访问令牌 + 30 天滚动刷新令牌；收到 401 时客户端静默刷新并重试原请求；并发 401 共享同一个刷新请求（互斥锁），注销/切号会中止并作废旧会话刷新，迟到的 401 不会退出新账号
- **API 双向故障回退** — 大陆入口优先同源 `/api`，全球入口优先 Azure Functions；读取请求在网络或网关故障时切换线路，高成本读取仅在明确失败后换线，非幂等认证与写入请求不重复发送
- **媒体自适应线路** — 图片用轻量 `HEAD` 选择 Blob 直连或 Nginx `/media`；视频用 2-byte Range/206 探测，并在真实播放停滞 4 秒后有限换线、原位恢复，双线路失败时提供明确重试
- **媒体首显快路径** — 首屏前 6 张派生图使用 eager/high priority，其余继续 lazy；线路探测结果会刷新已渲染卡片，查看器首次只选 400px 缩略图或 2048px 预览，原图仅在显式预览时获取
- **轻量图库复访** — 客户端首批取 24 张，续页最多 100 张。完整缓存未过期且全部媒体链接剩余有效期超过 10 分钟时，首批可带 `ifCatalogTag`。服务端重新核验身份、群组权限及目录快照；未变化只返回版本确认，不重签媒体链接、不延长缓存寿命。
- **稳定批选** — 勾选标记位于封面右上角，收藏、删除等图标保持可见并原位禁用。文件夹先显示 6 张，主动展开后按 24 张逐批渲染，切换批选不改变展开程度。窄屏工具栏可横滑，全选仍覆盖当前文件夹全部直属照片。
- **历史视频封面自修复** — 仅接近视口且缺少、加载失败或内容近乎纯白/纯灰的派生图在浏览器空闲时进入全局去重队列；未知网络并发 1、明确快速网络最多 2，省流量/离线/2G 自动暂停，并受 48 MiB 单文件与 160 MiB 会话估算预算约束。修复会在视频稍后位置采样多个候选帧、选择信息量最高的画面，再复用既有 ETag 持久化端点。超过被动上限的视频仍可在用户主动播放、已有同源代理帧解码后修复，不创建第二个媒体元素，不上传低信息帧；成功 URL 立即同步时间线、重要片段与文件夹
- **按需预览与下载** — 打开静态照片复用卡片封面，只请求选中照片的预览，不预取相邻照片；鼠标进入下载按钮或按钮获焦时预热非视频附件 SAS，按登录代次隔离、最多 8 条，点击仍由浏览器原生下载，不串行等待媒体 HEAD
- **用户隔离照片 SWR** — 最近非空照片列表按用户/群组持久化并限量保留；刷新先本地绘制再联网，注销/切号清除列表与私有媒体缓存
- **服务端照片目录分页** — 个人/群组目录按 scope partition、revision、不可变 active snapshot 与稳定时间键分页，每页默认 24 张；Cosmos summary ETag 负责原子换代，同容器 Blob ETag fence 负责跨实例 mutation/rebuild/read 一致性，旧重建与 session-stale Cosmos 读都无法发布旧目录；首次上线先经过 `writers-only` 排空旧实例，再独立激活分页，非 active snapshot 按固定上限可恢复清理；首批只读预览先显示，完整消费者与私有 cache 仅接受 exact-total 完整结果
- **认证限流** — 内存中按 IP 滑动窗口：登录 10 次/分，注册 5 次/分，刷新 20 次/分；超限返回 `429 + Retry-After: 60`
- **委托密钥缓存** — Azure 用户委托密钥进程内缓存，有效期剩余 > 10 分钟时复用，省去每次列表请求的一次控制面调用
- **角色系统** — 全局 `admin` / `viewer`；群组内 `admin` / `member`
- **个人私有空间** — 个人文件夹仅对本人可见（管理员可看全部）
- **群组共享** — 创建群组并通过用户名或邮箱邀请成员；所有加入均通过邮件邀请流程，收件人接受邀请链接后才正式加入；邀请 7 天后过期，群组管理员可取消
- **子文件夹导航** — 支持嵌套文件夹（如 `旅游/北京`）；面包屑导航；文件夹间拖拽移动；额外文件夹按上下文存入 `localStorage`
- **文件夹返回栈** — 文件夹视图中，系统/浏览器返回键先逐级返回上层文件夹，再退出应用
- **会话持久化** — 最近使用的群组空间和当前文件夹路径按用户存入 `localStorage`；刷新后恢复原位
- **回收站** — 删除照片时软删除（blob 元数据 `deletedAt`）；专用 🗑️ 回收站标签支持恢复到原文件夹或彻底删除；「清空回收站」批量永久删除
- **移动端固定回收站操作** — 小屏上恢复和永久删除操作固定在底部操作栏，支持单手操作
- **受保护的回收站任务** — 单张恢复/永久删除、全部恢复、清空回收站和文件夹级恢复/删除共用同步 operation gate；任务按稳定快照串行处理并隔离单项失败，桌面、卡片、文件夹和移动端固定操作均真实禁用
- **可停止的永久操作** — 回收站任务可停止当前请求且不会启动下一项；已完成的永久删除不会伪造回滚，界面保留完成/失败统计并重新加载远端状态。运行期间关闭设置、切 Tab/空间、关闭页面和 PWA 更新均受统一保护
- **受保护的批量操作** — 多选模式支持批量删除、移动、重命名、设置拍摄时间和修改 GPS；mutation 期间禁用选择、编辑、移动与上传冲突入口，并纳入全局离开/更新守卫
- **原子且可恢复的文件夹重命名** — 仅允许同级改名；服务端以最多 101/1 条的分页预检检查源/目标前缀，并为整批 copy 复用一次可取消的 delegation-key 请求，再以目标端 `ifNoneMatch=*` 和源 ETag 条件复制全部原图与派生媒体。copy 后复核完整 inventory，删除每个源前以 60 秒短租约锁住并核验对应目标的 copyId + final ETag，源删除关键区最多 20 秒，再按源 ETag 条件删除。copy/delete 使用独立的 4 路小并发，故障期 rollback 降为 2 路；首个 copy 失败即停止派发新任务，已启动任务 settle 后统一安全回滚。单次最多处理 100 个 Blob，copy phase 120 秒后按 copyId 直接终止在途 Azure copy，rollback 最长 60 秒，服务端 210 秒总边界低于客户端 220 秒上限；429/503/ServerBusy 只使用 Azure SDK 的 Retry-After/指数退避，不叠加应用层重试。目标已存在时拒绝覆盖/合并；复制失败只回滚仍可证明归属本操作的目标，任何并发变化或部分删除都保留至少一份并明确报告。根目录与递归文件夹卡片外层是有稳定名称的非交互 group；独立原生按钮提供 Enter/Space 进入和包含完整文件夹名、照片数的可访问名称，busy 时真实 disabled，重命名/删除按钮保持为非嵌套兄弟 Tab stop、至少 44×44 命中区域并具备可见焦点
- **照片卡片键盘主操作** — 时间线、历史回忆、重要片段和文件夹共用语义 `group` PhotoCard；独立原生按钮以文件名、媒体类型和日期命名，且内部只使用符合原生按钮 content model 的 phrasing content，普通模式 Enter/Space 打开 viewer，批量模式复用选择动作并通过 `aria-pressed` 表达状态。收藏/删除保持为非嵌套兄弟按钮和至少 44×44 命中区域；普通模式还可用 Shift+F10 或菜单键打开具名操作菜单，复用共享键盘模型支持方向键/Home/End 导航、Enter/Space 执行、Escape/外部点击关闭并安全恢复焦点，Tab 关闭后继续原生焦点顺序。删除确认复用共享 `alertdialog` 边界，默认聚焦取消、约束 Tab、支持 Escape/外部关闭，并在请求进行中保护关闭及恢复仍连接的删除或照片主按钮。文件名、日期和文件夹计数至少满足 4.5:1，操作图标、选择边界与焦点环至少满足 3:1；音频卡只渲染本地“语音备忘录”占位与类型徽章，不挂载原始或派生媒体 URL，同时继续复用同一键盘主操作、删除和操作菜单；批量选择或 busy 时保留并禁用 GIF 播放按钮，立即回到派生静态封面，不继续挂载原 GIF；视频封面修复、拖放与 touch 继续独立
- **受保护的文件夹重命名等待** — 同步 operation gate 防双击，运行期间真实禁用文件夹、批量、上传、移动与删除冲突入口，并纳入 Tab、群组、beforeunload 与 PWA 更新守卫；空间漂移会中止客户端等待，成功、失败或超时都会使用当前空间的最新刷新回调重新对账，不把旧空间结果应用到新空间
- **网络感知的有界并发上传** — 4G 最多并行 3 张图片或 1 视频 + 1 图片，未知/3G 并行 2 张小图，省流/2G 串行；真实批次字节、单调线传输速度、独立成功/失败/取消统计、暂停新任务、稳定 uploadId 和状态型重试保持部分失败可对账
- **照片下载** — 浏览器通过附件 SAS 直连 Blob 下载原始文件，不经 Functions 缓冲（移动端与桌面端均支持）
- **过期分享链接** — 生成单张照片的公开可读链接，TTL 可选（1小时 / 24小时 / 3天 / 7天）
- **一键分享复制** — 优先使用 Clipboard API，自动兜底到传统复制，最后降级为手动复制提示
- **托管分享链接（云端）** — 设置页可提前吊销链接或延长有效期，维护每条链接的状态与生命周期
- **文件夹分享对话框** — 分享当前文件夹时弹出专用对话框并明确选择时长，工具栏保持紧凑
- **托管分享筛选** — 云端分享链接支持按状态（有效/已过期/已吊销）和文件名模糊搜索
- **灵活延长分享** — 托管链接可按预设时长延长（1小时 / 24小时 / 3天 / 7天 / 30天）
- **分享统计** — 每条托管分享链接记录创建时间、浏览次数和最近访问时间
- **自动过期对齐** — 列出托管链接时，后端自动将时间已过期的有效链接标准化为「已过期」
- **乐观并发与上传幂等** — 元数据更新/移动/删除/恢复/分享维护均使用条件写入（ETag + 重试）；每个上传文件携带稳定 UUID，网络重试只会命中同一 Blob
- **统一照片路径授权** — 下载、元数据、移动、motion-video、Moments 统计、公开分享、缩略图、删除、恢复与永久删除统一验证个人所有权或群组成员关系；上传、文件夹改名与公开文件夹分享不能进入内部命名空间，managed share 打开时会重新验证持久化 scope/prefix 且只为普通照片签发 SAS；未知命名空间、内部缩略图/语音路径、跨空间移动和跨空间语音引用均 fail closed，列表也不会为无效历史语音指针签发 SAS
- **角色感知的私有缓存** — 照片列表、媒体缓存与本地重要片段统计按 `用户 + 角色 + 工作区` 授权快照管理，近期公开分享链接按 `用户 + 角色` 管理；管理员降权、切号或注销会立即清理旧列表、SAS 媒体、浏览统计、诊断和本地分享 token，同时保留应用代码缓存
- **统一冲突 UX** — 后端返回 `409` 时，前端显示统一 toast（`资源已被他人修改，请刷新后重试`）
- **本地分享链接管理器** — 设置 → 📱 应用只展示当前账号与角色范围内的近期有效分享链接，支持一键复制/打开/删除和批量清除
- **照片重命名** — 不重新上传即可更改任意照片的显示名称
- **移动照片** — 通过 UI 或拖拽在文件夹间移动照片
- **时间线视图** — 按日期分组的照片时间线，默认最新在前
- **📷/☁ 排序方式切换** — 可在「拍摄时间」与「上传时间」两种排序之间切换；无拍摄时间时自动回退到上传时间
- **受保护的历史维护任务** — 历史缩略图生成与照片元数据回填按绑定账号空间的不透明游标逐页执行；位置恢复先做只读 dry-run，展示候选数和预计读取量并要求确认，执行时显示恢复、真实缺失、无效清理、预算跳过和实际读取字节。任务期间禁止重复启动、关闭设置、切 Tab/空间、关闭页面或激活 PWA 更新；切号、卸载或空间漂移会中止当前请求及后续分页
- **照片地点可靠恢复** — 照片 GPS 继续以 Blob metadata 为事实源；纬度/经度按有限数值和 `[-90,90]`/`[-180,180]` 原子校验，空白、`NaN`、Infinity、越界及单边值均进入恢复。维护仅对非删除图片做按 MIME 分层、每文件硬上限和每页 8 MiB 预算的 Blob range 扫描，并与上传共用 TIFF/HEIC + 标准/Extended XMP GPS reader；scan version 3 会重新检查此前被 TIFF-only 扫描标记为无位置的原图。完整无 GPS 才清理无效 pair 并删除陈旧索引，不完整扫描保留为可重试。已有合法 GPS 不下载原图并可幂等重建索引
- **记忆地图键盘与触控访问** — 每个照片标记使用稳定文件名作为可访问名称，并以不偏移地理坐标的 44×44px 命中区支持 Tab、Enter、Space 和清晰焦点；详情与位置编辑统一采用共享 modal boundary，具备初始焦点、动态 Tab 循环、Escape/背景关闭和仅向仍连接触发器回焦。手动坐标在所有入口统一执行完整数值与纬经度范围校验
- **以照片为主的聚焦工具栏** — 首页顶部工具栏轻量展示当前空间、数量、运行模式及高价值导航入口
- **全高局部宽侧边栏** — 时间线和重要片段使用占横向 80%–90% 的右侧全高面板，其余区域变暗，视觉上明确是「侧面弹出工具面板」
- **侧栏筛选自适应重排** — 时间线 `FilterBar` 通过显式 sidebar variant 按容器宽度重排：搜索与清空保持独立首行，快捷筛选和网格尺寸自动换行；320–480px、200% 缩放、长中英文标签和激活 chip 均保持完整可见及 44px 触控目标，桌面默认布局不变
- **侧栏键盘与辅助技术隔离** — 关闭的侧栏保留滑出动画但通过原生 `inert` 和 `aria-hidden` 退出 Tab 顺序与辅助技术树；打开后作为有标题的 modal drawer 聚焦关闭按钮、动态循环 Tab、支持 Escape/背景关闭，并只向仍连接的桌面 FAB 或紧凑触发器恢复焦点
- **移动端控件与中文日期一致性** — 真实 320px 视口下 262px 抽屉的筛选行稳定为 224/224px client/scroll width，控件边界与页面均无横向溢出。筛选器、拍摄时间编辑和时光胶囊复用同一原生控件字体/高度规范，日期数字使用等宽数字并保留系统日历入口；时光胶囊的默认、最小与创建日期按本地日历序列化，不受 UTC 跨日影响。时间线分组、照片卡片及时间线/文件夹查看器复用显式 `zh-CN` 格式化。390px 触屏下仅将照片收藏/删除与头像命中区提升到 44×44px；320/360px 文件夹卡片改为单列。≤480px 的 WorkspaceFab 默认收成 48px 启动器，展开面板始终留在视口内，点击外部或执行动作后收起且不从新界面抢回焦点；隐藏时同时退出 Tab 顺序和辅助技术树，拖拽取消会恢复起点，旋转或缩放后会重新约束保存位置且不依赖浏览器存储成功
- **快速日期筛选 chip** — 「今日 / 本周 / 本月 / ⭐ 收藏」一键 chip 行，无需打开侧边栏即可即时按日期范围筛选；激活时高亮并出现「✕ 清空」
- **激活筛选指示点** — 任意筛选激活时时间线页签标签上出现橙色小点
- **空相册首次引导** — 空图库直接引导上传第一张照片，不加载照片查看器或空筛选栏；上传卡片支持键盘操作
- **传输进度横幅** — 上传、下载、回收站 mutation、批量 mutation、文件夹重命名与历史维护任务共用固定横幅；文件夹重命名明确显示 `旧名称 → 新名称`，未知服务端进度时不伪造百分比
- **跨部署 lazy chunk 自恢复** — 每次生产发布保留最多 24 代、合计不超过 64 MiB 的历史 hashed JS/CSS；首次迁移也会从受 pin 的当前生产 HTML 出发，同源递归抓取其完整 hashed JS/CSS 原始字节，因此发布瞬间仍由旧 active Service Worker 控制的应用壳不会丢失当前代依赖。未来超出窗口的可信同源 chunk 失败再由 React 启动前恢复器最多自动恢复一次。上传、下载、语音、批量、回收站、维护或文件夹重命名期间不激活 waiting worker、不刷新，任务结束后才继续；每个 Tab 使用独立错误边界，界面不显示 chunk URL、SAS 或技术错误
- **手机登录恢复** — 登录、注册和会话恢复期间，代码加载失败不会自动刷新页面或排队等提交后刷新。后台缓存清理失败时暂停私有缓存，线路优化模块不可用时改用普通串行请求。只在工作区已挂载时允许一次自动恢复；恢复页面即使丢失会话存储也不会再次自动刷新。
- **更新卡住时联网恢复** — 更新信号会先比较当前页面和线上入口，同一版本不重复提示。更新超时后，只有确认同源入口不同、在线且没有登录或传输任务时，才通过 `__cf_reload` 绕过旧离线页面；不会注销 Service Worker 或清空账号数据。
- **返回顶部按钮** — 滚动 500px 后出现悬浮圆形按钮，一键平滑回顶；侧边栏锁定滚动时隐藏
- **窗口聚焦自动刷新** — 切回应用时按工作区静默刷新照片页序列（同一完整工作区 5 分钟内不重复，进行中的分页也不重启），多设备编辑无需手动刷新
- **键盘快捷键** — R=刷新；1–6=切换 Tab；S=切换侧边栏；Backspace/Delete=清空筛选；?=快捷键速查表；Esc=关闭任意浮层；输入、按钮、链接、可编辑控件、IME、已处理事件与打开的模态层均不会触发背景快捷键，长按 R/数字也不会重复刷新或切换
- **无障碍工作区页签** — 六个主视图使用具名 WAI-ARIA tablist/tab/tabpanel 关系、稳定 ID 与 roving tabindex；左右方向键循环自动激活，Home/End 跳到首尾，Enter/Space 保留原生按钮行为。所有入口继续复用统一切换与 mutation guard，拒绝切换时 selected 和焦点留在原页签；弹窗打开时不允许后台页签响应，移动端聚焦页签仅在横向条内滚动到可见位置；浅色界面的默认、悬停、选中与禁用文字及数字徽章满足 4.5:1，实色焦点环满足 3:1，选中状态同时使用粗体、底边和底纹
- **跳到主要内容** — 已登录工作区的首个键盘焦点是仅在聚焦时显示的中文 skip link，动态指向当前 active tabpanel；聚焦使用受控滚动且不改变横向文档位置，320px 仍保留 12px 边距。侧边栏打开时该入口退出 Tab 序列，模态层继续通过共享 inert/focus boundary 阻止焦点逃到后台
- **全局文件意图隔离** — 截图粘贴与桌面文件拖入复用快捷键的交互控件/模态层判定，并读取最新的上传、下载、删除、语音、批量、回收站与维护 activity；弹窗后方不会上传或切换 Tab，受阻拖放仍阻止浏览器打开本地文件
- **时间线排序切换** — 「↓ 最新 / ↑ 最早」chip 即时翻转日期分组顺序，无需修改任何筛选条件
- **群组上下文 header badge** — 浏览群组空间时，`👥 群组名` 徽章出现在应用标题旁
- **Toast 关闭按钮** — 每条 toast 通知含 ✕ 按钮，可在 3.5 秒自动消失前手动关闭
- **FAB 筛选数量 badge** — 任意时间线筛选激活时，悬浮胶囊显示橙/红渐变 badge 标注激活数量
- **安装横幅自动消失** — PWA 安装建议横幅 10 秒无操作后自动隐藏
- **群组切换筛选重置** — 切换个人空间与群组时自动清空所有时间线筛选，防止跨空间搜索残留
- **上传文件名进度** — 上传进度追踪当前正在发送的文件名，而非通用计数
- **照片数量 header badge** — 数量显示千分位格式（如「1,234 张」），近 7 天有上传时显示绿色「+N 近7天」徽章
- **历史回忆** — 自动显示往年同月同日拍摄的「历史回忆」照片
- **重要片段 Tab** — 照片按互动热度排序，显示在独立 ⭐ Tab 中；独立筛选和排序方式；固定展示前 20 张最佳照片
- **重要片段跨设备统计** — 在重要片段中打开/切换记录浏览量到后端（Cosmos），包含总浏览量、最近查看时间、常看用户和高峰日；计数器在 Cosmos 中原子更新
- **重要片段计数稳定** — 客户端合并乐观更新与服务端响应，防止延迟响应导致可见数字回退或抖动
- **重要片段本地兜底** — 后端 moments 暂时不可用时，客户端只在当前账号、角色和个人/群组工作区范围内跨刷新保存浏览计数，并将该范围标记为「仅本地」直到服务端同步恢复
- **重要片段诊断页** — 设置中专用诊断 Tab，显示前端版本/构建时间、Service Worker 数量、当前授权工作区的本地 moments 缓存大小及持久化状态
- **卡片化设置面板** — 设置使用更强的视觉层级：hero header、分组卡片、更密集的信息块，个人资料/安全/应用/诊断内容更易扫读
- **设置图标克制化** — 设置 hero 图标改用场景分色色调，不再全部使用饱和蓝渐变
- **设置深度链接** — 首页操作卡可直接打开设置中的应用或诊断页签并滚动到对应区域
- **重要片段详情聚焦** — 重要片段弹窗详情优先展示推荐值 + 互动指标，而非时间线风格的上传/修改元数据
- **可恢复空状态** — 时间线和重要片段空结果状态提供一键重置/跳转到文件夹等恢复操作，替代被动空白屏幕
- **时间线分页** — 时间线优先加载最新一批，可渐进式「加载更多」，保持首屏速度
- **搜索与筛选** — 按名称、主题、上传者、日期范围、缺少主题、未分类筛选
- **全屏弹窗** — 查看完整详情，内联编辑主题/重命名/下载
- **弹窗长文件名安全** — 超长文件名省略显示，不遮挡重命名等操作按钮
- **弹窗键盘导航** — ← / → 在文件夹或时间线中切换照片；Esc 关闭；prev/next 按钮支持鼠标/触摸
- **图标控件无障碍名称** — 关闭、清空、导航、播放、收藏和编辑按钮提供准确 ARIA 名称；网格、收藏、全屏与照片选择状态可由屏幕阅读器识别
- **Toast 通知系统** — 轻量 React-Context toast 队列（success/error/info）；3.5 秒后自动消失
- **图片加载骨架屏** — 每张缩略图加载时显示闪光骨架，加载完成后淡入，消除布局偏移
- **激活筛选 chip** — 已应用的主题/上传者/日期筛选以可关闭 chip 形式显示在搜索栏下方
- **名称搜索防抖** — 名称筛选 300ms 防抖，提交时合并最新主题、日期和收藏状态；清空、外部重置或侧栏卸载会取消旧任务，连续输入只提交最后值
- **本地自然日一致性** — 时间线分组、日期筛选、今日上传、时光胶囊和重要片段日统计共用本地日历 key；时光胶囊的“明天”通过本地日历加日计算，锁定倒计时通过本地 date-only 日历序号计算，不把固定 24 小时误当成夏令时下一个自然日。跨 UTC 与夏令时边界不会归入前一天；持久化的无效胶囊日期会被安全丢弃并提示，运行时异常值进入明确的无效解锁日期状态而不会显示 NaN
- **全选 / 取消全选** — 批量模式下时间线和文件夹视图均支持一键全选切换
- **批量删除确认对话框** — 批量删除前需明确确认
- **有界并发批量移动** — 文件夹批量移动最多同时发出 4 个请求；reject 与 `false` 结果逐项计入失败，单项失败不会跳过剩余照片或最终清理
- **加载 spinner** — 照片获取期间动态 CSS spinner 替代静态「加载中...」文字
- **重试按钮** — 加载失败状态显示「重试」按钮，无需刷新页面即可重新获取
- **丰富空状态** — 照片图标 + 中文提示替代纯文字占位符
- **删除二次确认** — 自定义确认对话框（不使用浏览器 `alert`）
- **移动端响应式** — 320–680px 两列，320px 以下单列；窄屏快捷筛选横向滚动，今日上传与本周概况共用一行
- **图库与详情** — 平板保留缩略图密度选择；翻页、关闭和全屏按钮限定在照片区域，长文件名与编辑表单在独立信息区换行。时间线、文件夹和重要片段按访问挂载，恢复到文件夹根目录不会请求隐藏时间线封面
- **移动端横向稳定** — 本周概况继续贴合视口 full-bleed，但 320/390px 下根文档不再横向滚动；Tab 导航仍保留自身独立横向滑动
- **认证首屏窄屏稳定** — 登录/注册页在 320/390/500px 下由根文档承担长表单纵向滚动，不再产生固定横向溢出或 auth-page 双轴嵌套滚动；桌面装饰也保持在 1440px 容器边界内
- **认证控件一致可用** — 登录/注册页签、输入框、密码显示按钮、提交与安装入口统一继承系统字体并保持至少 44×44px 命中区；Edge/Chrome 即使使用英文区域设置，必填项与邮箱格式仍显示字段特定中文原生提示，输入后会清除旧提示
- **移动端悬浮操作收纳** — 320–480px 常见手机宽度默认只显示 safe-area 对齐的 48px 快捷入口；展开面板在 200% 缩放下不越界，执行操作、点按外部或按 Escape 后自动收起，并保留焦点回归和 `aria-expanded`
- **统一中文照片日期** — 时间线分组、照片卡片、时间线详情与文件夹详情统一使用显式 `zh-CN` formatter；无效时间安全显示为空，日期筛选和 API 值仍保持 `YYYY-MM-DD`
- **照片操作触控目标** — 移动、收藏、删除和账号头像提供至少 44×44px 的非重叠命中区，图标视觉密度保持不变
- **管理员工具** — 超级管理员（通过 `SUPER_ADMIN_USERNAME` 环境变量配置）可将其他用户提升为 admin
- **PWA 应用模式** — 可安装为桌面/移动应用；中文 manifest、标准 192/512 PNG、iOS 180px 主屏幕图标及标准/Apple mobile-capable meta 保持跨平台安装兼容
- **PWA 安装入口不占 Header** — 已登录 Header 只保留空间切换、照片数量和用户菜单；安装能力保留在登录页、用户菜单与「设置 → 应用」
- **Header 菜单完整键盘访问** — 空间切换与用户菜单使用一致的 menu 键盘模型，支持方向键、Home/End、Escape、Tab 和焦点恢复；禁用项会被跳过，受保护的空间切换不会改变当前空间或意外关闭菜单；菜单正文、图标与焦点环分别满足 4.5:1、3:1 对比度
- **自动隐藏导航保持焦点可见** — Header 或工作区页签通过 Tab、Shift+Tab、方向键、Home/End 接收焦点时会同步恢复到视口，并以 `nearest` 校正焦点矩形；焦点留在任一导航容器、菜单/侧栏打开或任意模态层活跃期间，后续滚动不能再次隐藏导航。控件保持正常 Tab 可达而不使用 inert，共享弹窗边界仍只向已连接且可见的触发器恢复焦点
- **共享弹窗焦点边界** — 新建群组、群组设置、快捷键帮助、安装指引和添加管理员提供标准 dialog 语义、动态 Tab/Shift+Tab 循环、嵌套弹窗隔离及 connected-only 焦点恢复；保存、邀请、添加或删除进行中时不能通过遮罩或 Escape 提前关闭
- **时光胶囊有界且隔离的记忆选择** — 新建胶囊首批只挂载 18 个记忆项；滚动到底或用键盘遍历到当前批次末项时每次追加 12 项。同一空间内切换来源或重开创建器会重置窗口但保留完整选择 Set，切换空间会挂载该空间的新选择状态；视频只显示静态派生封面，音频只显示零网络本地占位。本地胶囊按用户与空间分区，旧数据只迁入个人空间；读写失败会显式提示，损坏、越界或含 SAS URL 的记录会被安全丢弃
- **自动故事语义进度轴** — 自动故事只纳入图片和已有安全派生封面的视频，音频及无封面视频不进入预览、计数或播放器；任意媒体数量都只渲染一个原生 range scrubber，支持方向键、Home/End、点击与拖动跳转并同步自动播放、前后切换和计数；关闭、卸载或快速连续导航会清理 200ms 过渡任务
- **批量与文件夹操作焦点边界** — 时间线/文件夹批量删除、文件夹分享与快速移动统一使用共享 dialog boundary，具备命名/描述、合理初焦、动态 Tab 循环、Escape 和 connected-only 焦点恢复；分享或移动 mutation 期间禁止提前关闭
- **PWA 快速更新模式** — 网页与已安装 App 共用自动更新 Service Worker；首装只预缓存应用壳，功能 chunk 首次使用后缓存；检测到新版本后仅提示并持久化 `update-ready` 状态，必须由用户点击触发更新
- **PWA 更新传输守卫** — 上传/下载/批量删除/回收站 mutation/语音备注录制或上传/批量 mutation/历史维护任务进行中时，更新按钮禁用并提示任务完成后更新；同一守卫阻止切 Tab、切群组和关闭页面
- **登录首屏分包** — 未认证访客只加载鉴权壳；工作区、图库与注册表单按用户意图加载，入口 JS 从 179.82 kB 降至 26.58 kB（约 -85%），首屏 CSS 从 128.56 kB 降至 9.38 kB
- **注册加载失败隔离** — 注册表单 chunk 的一次瞬时失败只显示注册专用降级面板并提供“刷新新版”，不会再让仍可工作的登录表单一起进入总错误页
- **更新弹窗延后挂载** — `WhatsNewPopup` 改为独立 lazy chunk，并仅在照片列表完成后通过 `requestIdleCallback(timeout=2000)+fallback` 调度挂载；`AuthenticatedApp` 初始 chunk 从 95.43 kB 降至 92.59 kB（gzip 30.80 kB → 29.98 kB），避免与首批照片请求争抢关键路径
- **最近更新键盘无障碍** — 弹窗打开后聚焦关闭按钮，Escape 可关闭，Tab/Shift+Tab 会按当前展开内容循环；键盘聚焦会停止自动淡出，关闭动画结束或卸载时仅向仍连接的原元素恢复焦点，更新条目改用带稳定 `aria-controls` 的原生按钮
- **设置模态键盘隔离** — 设置面板与侧栏共用可堆叠 modal boundary 和 `body` 级 portal；打开后聚焦关闭按钮并动态 trap Tab，Escape 复用维护/回收站关闭保护，从侧栏动作进入设置再关闭时会恢复到原动作，其他按键不会穿透背景
- **阅读进度条** — 视口最顶部一条渐变细条，随时间线滚动填充，提供即时空间定位感
- **全局拖拽提示** — 向应用窗口拖入图片文件时触发全屏引导覆盖层，drop 后自动跳转文件夹视图
- **键盘快捷键帮助面板** — 随时按 `?`（或点击 header 中 ⌨️）打开悬浮快捷键速查表；再按 Escape 或 `?` 关闭
- **Backspace/Delete 清空筛选** — 任意筛选激活且焦点不在输入框时，按 Backspace/Delete 一键清空所有时间线筛选并附 toast 确认
- **文件夹快速筛选 chip** — 时间线 chip 行最多显示 4 个文件夹 chip，一键将时间线限定在某一文件夹内
- **今日上传提示** — 今日有上传时，时间线网格上方显示绿色提示条并含一键切换「今日」筛选的按钮
- **时间段问候语** — header 标题显示上下文问候（「早上好」、「下午好」、「晚上好」）
- **上传文件大小摘要** — 上传进度横幅同时显示总文件数和 MB（如「5 张 · 12.3 MB」）
- **本周概况卡** — 可折叠「📊 本周概况」卡片，显示本周上传、总收藏、文件夹数、已用存储（从 blob size 元数据聚合）和今日数量；含「📋 复制周报」按钮
- **开发刷新稳定** — Vite 开发模式下 SW 注册默认禁用，避免本地开发刷新循环
- **传输安全守卫** — 上传/下载、批量删除、回收站 mutation、语音、批量 mutation 与历史维护任务进行中时阻止 Tab/空间切换，浏览器刷新或关闭显示 unload 确认
- **无密钥安全** — 存储和数据库均无账户密钥；使用 `DefaultAzureCredential`（Azure 上托管身份，本地 Azure CLI）
- **统一前端安全头** — 主域与 Azure 直连入口均限制跨站 iframe 嵌入，并锁定 MIME 嗅探和 referrer 基线
- **CI/CD** — GitHub Actions + OIDC 认证（无存储密码）；前后端分离 workflow，仅在相关路径变更时触发
- **自动隐藏 header** — 向下滚动时顶部导航栏滑出，向上滚动或回顶时立即重现；键盘焦点、Header 菜单与其弹窗会暂时锁定可见状态并跳过过渡，其他场景保留 300ms cubic-bezier 平滑动画
- **导航圆角遮罩** — 全宽页面背景覆盖层包裹 sticky tab shell，遮蔽透明圆角区域，防止照片内容在滚动时透过卡片边缘渗出
- **弹窗双指缩放** — 照片详情弹窗支持双指捏合缩放和双击缩放，自然的移动端检视；平滑 CSS transform + 惯性释放
- **弹窗滑动切换** — 详情弹窗中水平滑动手势切换上/下一张照片
- **批量主题标签编辑** — 批量选择模式下为多张照片一次性应用或替换主题标签
- **照片搜索栏** — 持久搜索输入框，同时模糊匹配文件名和主题；300ms 防抖；激活时显示清除按钮和结果计数
- **上传拖拽预览** — 文件拖入时全屏覆盖层显示拖拽目标和来自拖拽载荷的文件数，在 drop 前提供即时反馈
- **文件夹配额指示** — 文件夹视图每个文件夹显示照片数相对于软上限的小进度条
- **智能日期分组标签** — 时间线日期分组 header 对近期使用相对标签（「今天」、「昨天」、「本周」、「上个月」），较早的使用 ISO yyyy-mm-dd
- **上下文空状态操作** — 空文件夹视图显示「上传照片」和「新建子文件夹」两个 CTA

---

## 角色系统

| 角色 | 权限 |
|------|------|
| `admin` | 查看全部照片（私有 + 所有群组）；可添加管理员 |
| `viewer` | 查看自己的私有照片 + 已加入群组的照片 |

群组内：

| 群组角色 | 权限 |
|----------|------|
| `admin` | 添加/移除成员，更新或删除群组 |
| `member` | 查看并上传照片到群组 |

仅超级管理员（通过 `SUPER_ADMIN_USERNAME` 环境变量配置）可将用户提升为全局 `admin`。

---

## 数据模型

### UserDoc（`users` 容器）
```jsonc
{
  "id": "<uuid>",
  "username": "alice",
  "email": "alice@example.com",
  "displayName": "Alice",
  "passwordHash": "<bcrypt, cost 10>",
  "role": "admin" | "viewer",
  "privateFolders": ["Holidays", "Work"],
  "createdAt": "2025-01-01T00:00:00Z",
  "lastLoginAt": "2025-06-01T12:00:00Z"
}
```

### GroupDoc（`groups` 容器）
```jsonc
{
  "id": "<uuid>",
  "name": "家庭旅行",
  "description": "2025 年夏",
  "createdBy": "<userId>",
  "createdAt": "2025-06-01T00:00:00Z",
  "members": [
    { "userId": "...", "username": "alice", "email": "...",
      "displayName": "Alice", "role": "admin",
      "joinedAt": "...", "addedBy": "..." }
  ],
  "folders": ["到达", "海滩", "告别"]
}
```

### InviteDoc（`invites` 容器）
```jsonc
{
  "id": "<uuid token>",        // 同时是分区键；在邀请链接中发送
  "groupId": "<uuid>",
  "groupName": "家庭旅行",
  "email": "bob@example.com",  // 小写；必须匹配收件人账户邮箱
  "invitedByUserId": "<uuid>",
  "invitedByName": "Alice",
  "status": "pending",         // pending | accepted | declined | cancelled
  "createdAt": "2025-06-01T00:00:00Z",
  "expiresAt": "2025-06-08T00:00:00Z",  // 创建后 7 天
  "respondedAt": "2025-06-02T10:00:00Z"
}
```

### MomentInsightDoc（`moments` 容器）
```jsonc
{
  "id": "moment:<base64url(photoName)>",
  "photoName": "personal/<userId>/<folder>/<file>",
  "scopeType": "personal" | "group",
  "scopeId": "<userId or groupId>",
  "totalViews": 12,
  "lastViewedAt": "2026-05-28T09:30:00Z",
  "lastViewedBy": "Alice",
  "viewers": { "Alice": 9, "Bob": 3 },
  "dailyViews": { "2026-05-27": 4, "2026-05-28": 8 },
  "createdAt": "2026-05-25T10:00:00Z",
  "updatedAt": "2026-05-28T09:30:00Z"
}
```

重要片段评分模型（前端）：

$$
\text{推荐值} = (\text{已收藏}?120:0) + (\text{有主题}?20:0) + \max(0, 40-\text{距今天数})
$$

$$
\text{互动热度} = \text{推荐值} + 24 \times \text{总浏览量} + \text{近期浏览加成}(0..72h)
$$

### Blob 元数据（Azure Blob Storage 每张照片）
```
originalName      Base64 编码的原始文件名
subject           可选主题/说明
folder            文件夹名（空 = 未分类）
groupId           所属群组（空 = 私有）
createdBy         上传者显示名
createdById       上传者 userId
createdAt         ISO 8601 时间戳（上传时间）
takenAt           拍摄时间（naive datetime，不带 Z，EXIF 提取或手动设置）
gpsLat            GPS 纬度（字符串，EXIF 提取或手动设置）
gpsLon            GPS 经度（字符串，EXIF 提取或手动设置）
lastModifiedBy    最后编辑者显示名
lastModifiedAt    ISO 8601 时间戳
thumbnailName     400 px WebP 名称（仅在 derivative 上传成功后以 ETag 条件写入）
previewName       2048 px WebP 名称（仅在 derivative 上传成功后以 ETag 条件写入）
```

原图及 derivative 的 Blob HTTP 缓存头统一为 `private, max-age=3600, immutable`；授权 URL 的 SAS 有效期为 2 小时，不配置超出授权期的浏览器 stale window。

---

## API 参考

所有受保护路由均需 `Authorization: Bearer <accessToken>`。

### 认证

| 方法 | 路由 | 鉴权 | 说明 |
|------|------|------|------|
| `POST` | `/api/auth/register` | — | 注册；返回 `{ token, refreshToken, user }` |
| `POST` | `/api/auth/login` | — | 登录；返回 `{ token, refreshToken, user }` |
| `GET`  | `/api/auth/me` | ✓ | 获取当前用户信息 |
| `POST` | `/api/auth/refresh` | 刷新令牌 | 用刷新令牌换取新访问令牌 + 刷新令牌（滚动） |
| `POST` | `/api/auth/admins` | 仅管理员 | 将用户提升为管理员 |

### 照片

| 方法 | 路由 | 鉴权 | 说明 |
|------|------|------|------|
| `GET`    | `/api/photos[?groupId=<id>&limit=24&cursor=<opaque>&ifCatalogTag=<tag>]` | ✓ | 分页返回 `{ items, nextCursor, done, revision, total, catalogTag? }`（默认 24、最大 100）；只在无游标首批比较 `ifCatalogTag`，匹配返回 `{ unchanged: true, catalogTag, revision, total }`。省略 `limit/cursor` 仍返回数组；媒体 URL 为 2 小时用户委托 SAS |
| `POST`   | `/api/photos/upload?filename=<name>[&uploadId=<uuid>&folder=<path>&groupId=<id>&gpsLat=<lat>&gpsLon=<lon>]` | ✓ | 上传（原始二进制 body）；`uploadId` 令重试幂等，群组上传要求成员身份；拒绝非图片/视频 MIME（415）和超大文件（413） |
| `GET`    | `/api/photos/download?name=<blobName>&filename=<displayName>` | ✓ | 校验个人/群组路径后返回短效附件 SAS；不代理文件体 |
| `GET`    | `/api/photos/share?name=<blobName>&hours=<1..168>` | ✓ | 创建过期分享链接（`{ url, expiresAt }`） |
| `GET`    | `/api/photos/share/open/{linkId}` | — | 打开托管公开分享链接（重定向到短效 SAS 并增加浏览统计） |
| `GET`    | `/api/photos/share/links[?status=active|expired|revoked&q=<keyword>]` | ✓ | 列出当前用户的托管分享链接，支持状态/名称筛选 |
| `PATCH`  | `/api/photos/share/links/{linkId}` | ✓ | 立即吊销（`action=revoke`）或延长有效期（`action=extend`, `hours=1..720`）；冲突返回 `409` |
| `POST`   | `/api/photos/moments/insights` | ✓ | 批量查询指定照片的 moments 统计，通过 JSON body `{ photoNames: string[] }`（跨设备持久化） |
| `POST`   | `/api/photos/moments/view` | ✓ | 记录一次 moments 浏览（`photoName`, `localDateKey: YYYY-MM-DD`，可选 `viewerName`），按客户端本地自然日持久化并使用乐观并发 |
| `POST`   | `/api/photos/move` | ✓ | 将照片移动到其他文件夹 |
| `PATCH`  | `/api/photos/metadata?name=<blobName>` | ✓ | 更新主题/文件夹/原始名称/拍摄时间/GPS；冲突返回 `409` |
| `DELETE` | `/api/photos?name=<blobName>` | ✓ | 软删除照片；冲突返回 `409` |
| `POST`   | `/api/photos/backfill?limit=30[&groupId=<id>&cursor=<opaque>&dryRun=true]` | ✓ | 分页恢复非删除图片元数据；`dryRun=true` 只读 metadata 并估算候选/字节，执行时以 ETag 条件 range 读取和写回。返回 `{ processed, updated, candidates, estimatedBytes, bytesRead, recovered, cleanedInvalid, trulyMissing, skippedBudget, indexReconciled, failed, hasMore, cursor }` |

**`GET /api/photos` 所有权规则：**
- `?groupId=<id>` — 请求者必须是该群组成员
- 无 `groupId` — 返回请求者的私有照片（管理员可看全部私有照片）
- 个人 viewer 与群组列表可使用 scope/revision 绑定的不透明游标；管理员跨全部 personal partition 的列表暂时保留完整数组路径，不伪造跨 partition 全局游标
- `photo-catalog-mutating` / `photo-catalog-rebuilding` 表示目录处于受保护写入或重建窗口，客户端不得绕过为实时 Blob 扫描；旧 journal 超过恢复窗口后会通过下一次完整兼容请求自动重建
- 目录与位置索引共用容器，但位置查询只接受未定义 `docType` 且经纬度为数值的文档；分页首屏的只读卡片会在授权 thumbnail、preview 及 direct/proxy 线路间有界回退

### 地理编码

| 方法 | 路由 | 鉴权 | 说明 |
|------|------|------|------|
| `GET` | `/api/geocode/search?q=<query>` | ✓ | 地点正向搜索 |
| `GET` | `/api/geocode/reverse?lat=<lat>&lon=<lon>` | ✓ | GPS 反向解析为最小 `{ address }`；严格校验范围，Nominatim 429 透传 `Retry-After` |

正向与反向请求共用每 worker 约 1 req/s 的有界队列、并发去重及 TTL/LRU 缓存；失败不进入长缓存。客户端反向解析缓存只存在于内存，并按认证 generation 与个人/群组 workspace 隔离。

### 群组

| 方法 | 路由 | 鉴权 | 说明 |
|------|------|------|------|
| `POST`   | `/api/groups` | ✓ | 创建群组（创建者成为群组管理员） |
| `GET`    | `/api/groups` | ✓ | 列出用户所在的群组 |
| `GET`    | `/api/groups/{groupId}` | 成员 | 获取群组详情 + 成员列表 |
| `PATCH`  | `/api/groups/{groupId}` | 群组管理员 | 更新名称/描述 |
| `DELETE` | `/api/groups/{groupId}` | 群组管理员 | 删除群组 |
| `POST`   | `/api/groups/{groupId}/members` | 群组管理员 | 通过**用户名**邀请——查找邮箱并创建邀请（返回 202，接受前不加入） |
| `DELETE` | `/api/groups/{groupId}/members/{memberId}` | 群组管理员/本人 | 移除成员 |

### 邀请

| 方法 | 路由 | 鉴权 | 说明 |
|------|------|------|------|
| `POST`   | `/api/groups/{groupId}/invites` | 群组管理员 | 通过**邮箱**发送邀请；创建 InviteDoc，发送接受链接 |
| `GET`    | `/api/groups/{groupId}/invites` | 群组管理员 | 列出群组待处理邀请 |
| `GET`    | `/api/invites/{token}` | —（公开）| 获取邀请信息（供接受页使用）；已过期返回 410 |
| `POST`   | `/api/invites/{token}/respond` | ✓（邮箱须匹配）| 接受或拒绝；接受时将用户加入群组 |
| `DELETE` | `/api/invites/{token}` | 群组管理员 | 取消待处理邀请 |

> `/api/groups/{groupId}/members`（用户名）和 `/api/groups/{groupId}/invites`（邮箱）均使用同一邀请流程：无人可在未明确接受邀请链接的情况下加入群组。

---

## 认证流程

### 注册 / 登录
1. 客户端发送凭据；服务端响应 `{ token, refreshToken, user }`
2. `token` — HS256 JWT，**2 小时**有效期，包含 `{ userId, username, displayName, role }`
3. `refreshToken` — HS256 JWT，**30 天**有效期，携带额外 `tokenType: "refresh"` claim
4. 两个令牌均存储在 `localStorage`

### 静默令牌刷新
1. 任何 API 调用收到 **HTTP 401** 时触发 `getRefreshedToken()`
2. `getRefreshedToken()` 是**互斥锁**——多个并发请求同时 401 时，只发出一次 `POST /api/auth/refresh`；所有等待者收到同一个新令牌
3. 登录、注销、跨 Tab 换号会推进认证 generation 并中止旧刷新；旧请求的迟到 401 不会清除新账号
4. 原请求使用新令牌**自动重试一次**，对调用方完全透明
5. 若刷新令牌本身已过期，用户跳转到登录页
6. 刷新令牌在每次使用时**滚动**（30 天窗口向前推移）

### 会话恢复（页面刷新时）
1. App 从 `localStorage` 读取 `cloudphoto_token`
2. 调用 `GET /api/auth/me` 验证并恢复用户状态
3. 若访问令牌在两次页面加载之间过期，第一次 API 调用触发静默刷新

---

## 本地开发

### 前提条件

- Node.js 24+
- Yarn（monorepo 标准；保持单个根目录 `yarn.lock`）
- [Azure Functions Core Tools v4](https://learn.microsoft.com/azure/azure-functions/functions-run-local)
- Azure CLI（`az login`——本地由 `DefaultAzureCredential` 使用）

```bash
npm install -g azure-functions-core-tools@4 --unsafe-perm true
```

### 配置

**1. 克隆并安装**

```bash
git clone https://github.com/jinyiyexing518/CloudPhoto.git
cd CloudPhoto
yarn install
```

**2. 配置后端密钥** — 创建 `packages/server/local.settings.json`（已 git-ignore）：

```json
{
  "IsEncrypted": false,
  "Values": {
    "AzureWebJobsStorage": "",
    "FUNCTIONS_WORKER_RUNTIME": "node",
    "STORAGE_ACCOUNT_NAME": "<存储账户名>",
    "STORAGE_CONTAINER_NAME": "photos",
    "COSMOS_ENDPOINT": "https://<cosmos 账户>.documents.azure.com:443/",
    "COSMOS_DATABASE": "cloudphoto",
    "JWT_SECRET": "<随机 48 字节 hex 字符串>",
    "SUPER_ADMIN_USERNAME": "<你的用户名>"
  },
  "Host": { "CORS": "*" }
}
```

> **不需要存储或 Cosmos 密钥。** 后端使用 [托管身份 / DefaultAzureCredential](https://learn.microsoft.com/azure/developer/javascript/sdk/authentication/overview)。
> 本地开发时，`DefaultAzureCredential` 回退到 **Azure CLI 会话**——运行一次 `az login` 即可。

生成 JWT secret：
```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

本地开发时，为你自己的 Azure AD 身份授予以下角色：

```bash
# 存储：Blob 数据贡献者 + Blob 委托者
az role assignment create --assignee <YOUR_PRINCIPAL_ID> \
  --role "Storage Blob Data Contributor" \
  --scope /subscriptions/<SUB>/resourceGroups/<RG>/providers/Microsoft.Storage/storageAccounts/<STORAGE>

az role assignment create --assignee <YOUR_PRINCIPAL_ID> \
  --role "Storage Blob Delegator" \
  --scope /subscriptions/<SUB>/resourceGroups/<RG>/providers/Microsoft.Storage/storageAccounts/<STORAGE>

# Cosmos DB：内置数据贡献者
az cosmosdb sql role assignment create \
  --account-name <COSMOS_ACCOUNT> --resource-group <RG> \
  --role-definition-id 00000000-0000-0000-0000-000000000002 \
  --principal-id <YOUR_PRINCIPAL_ID> \
  --scope /subscriptions/<SUB>/resourceGroups/<RG>/providers/Microsoft.DocumentDB/databaseAccounts/<COSMOS_ACCOUNT>
```

**3. 本地运行**

```bash
# 终端 1 — 后端
yarn dev:server                   # func start，监听 localhost:7071

# 终端 2 — 前端
yarn dev:client                   # Vite，监听 localhost:3000（代理 /api → :7071）
```

打开 [http://localhost:3000](http://localhost:3000)。

### 功能文件夹约定

- 客户端分享功能工具类统一放在 `packages/client/src/features/share/`。
- 服务端分享相关 HTTP 函数统一放在 `packages/server/src/functions/share/`。
- 新增跨切面功能按领域分组，避免逻辑散落在通用文件夹中。

---

## Azure 配置

### Cosmos DB

1. 门户 → **Azure Cosmos DB** → **+ 创建** → **NoSQL API** → **无服务器**（免费套餐）
2. 创建数据库 `cloudphoto`，包含以下容器：

   | 容器 | 分区键 |
   |------|--------|
   | `users`      | `/id` |
   | `admins`     | `/id` |
   | `groups`     | `/id` |
   | `invites`    | `/id` |
   | `changelogs` | `/id` |
   | `moments`    | `/id` |

3. 在 `admins` 容器中预置超级管理员条目：
   ```json
   { "id": "your@email.com", "email": "your@email.com", "username": "yourusername" }
   ```

> 如果容器不存在，首次运行时会自动创建。

### Azure Blob Storage

1. 创建存储账户（如 `photostorage`）
2. 创建名为 `photos` 的容器，访问级别设为**私有**
3. 不需要访问密钥——为托管身份授予 RBAC 角色（见下方）
4. 如果分享链接需要在公网打开，存储账户网络设置必须允许公网访问（或等效路由访问）

### Function App 应用设置

| 名称 | 值 |
|------|----|
| `COSMOS_ENDPOINT` | Cosmos DB URI |
| `COSMOS_DATABASE` | `cloudphoto` |
| `JWT_SECRET` | 随机 48 字节 hex 字符串 |
| `STORAGE_ACCOUNT_NAME` | `photostorage` |
| `STORAGE_CONTAINER_NAME` | `photos` |
| `SUPER_ADMIN_USERNAME` | 超级管理员用户名 |
| `ACS_ENDPOINT` | Azure Communication Services 端点 URL（推荐生产环境，配合托管身份使用）|
| `ACS_CONNECTION_STRING` | ACS 连接字符串（本地开发回退，托管身份不可用时使用）|
| `ACS_SENDER_ADDRESS` | ACS 邮件验证发件人地址（如 `DoNotReply@<uuid>.azurecomm.net`）|
| `APP_BASE_URL` | 应用公网 URL，嵌入邀请链接（如 `https://yourapp.azurestaticapps.net`）|

> **邮件邀请（托管身份）：** 生产环境设置 `ACS_ENDPOINT`（而非 `ACS_CONNECTION_STRING`），并为 Function App 托管身份授予 ACS 资源的 **Communication Services Contributor** 角色。本地开发才需要 `ACS_CONNECTION_STRING`。

> `STORAGE_ACCOUNT_KEY` 和 `COSMOS_KEY` **不需要**——Function App 使用托管身份。

---

## 托管身份与 RBAC 配置

后端使用 `DefaultAzureCredential`，不存储任何存储或数据库凭据。

### 1. 启用系统分配托管身份

门户 → `cloudphoto-api` → **标识** → **系统分配** → 切换为**启用** → **保存**。

### 2. 授予存储角色

```bash
MI_PRINCIPAL=<Identity 刀片中的对象 ID>
STORAGE_SCOPE=/subscriptions/<SUB>/resourceGroups/<RG>/providers/Microsoft.Storage/storageAccounts/photostorage

az role assignment create --assignee $MI_PRINCIPAL \
  --role "Storage Blob Data Contributor" --scope $STORAGE_SCOPE

az role assignment create --assignee $MI_PRINCIPAL \
  --role "Storage Blob Delegator" --scope $STORAGE_SCOPE
```

### 3. 授予 Cosmos DB 角色

```bash
az cosmosdb sql role assignment create \
  --account-name <COSMOS_ACCOUNT> --resource-group <RG> \
  --role-definition-id 00000000-0000-0000-0000-000000000002 \
  --principal-id $MI_PRINCIPAL \
  --scope /subscriptions/<SUB>/resourceGroups/<RG>/providers/Microsoft.DocumentDB/databaseAccounts/<COSMOS_ACCOUNT>
```

### 4. 授予 Azure Communication Services 角色（邮件邀请）

```bash
ACS_SCOPE=/subscriptions/<SUB>/resourceGroups/<RG>/providers/Microsoft.Communication/communicationServices/<ACS_NAME>

az role assignment create --assignee $MI_PRINCIPAL \
  --role "Communication Services Contributor" --scope $ACS_SCOPE
```

> 在 Function App 应用设置中配置 `ACS_ENDPOINT`（ACS 资源 URL）和 `ACS_SENDER_ADDRESS`，无需连接字符串密钥。

---

## CI/CD（GitHub Actions）

push 到 `main` 时按变更路径运行部署和同步 workflow，并由独立 workflow 持续检查生产环境：

| Workflow | 文件 | 触发条件 |
|----------|------|----------|
| 部署后端 | `.github/workflows/deploy-backend.yml` | `packages/server/**`、共享算法运行时代码或后端发布/健康运行时代码变更 |
| 部署前端 | `.github/workflows/deploy-frontend.yml` | `packages/client/**`、共享算法运行时代码/构建元数据或 PR 变更 |
| 同步更新日志 | `.github/workflows/sync-changelog.yml` | `changes/**` 变更 |
| 生产健康检查 | `.github/workflows/production-health.yml` | 每 30 分钟、手动触发、前端或后端部署完成 |

部署和更新日志同步 workflow 使用 **OIDC 认证**（无存储的 Azure 密码/密钥）；生产健康检查仅需仓库只读权限。Backend 非 `main` 手动运行使用独立、可取消的 concurrency group，不能替换 production pending；`main` 发布按 preflight → 无 OIDC build/package → final authorization → OIDC deploy/receipt 串行执行。两次授权都会刷新 `origin/main`，只要触发 SHA 之后出现任何 Backend artifact、根依赖清单、workflow 或发布/健康运行代码变更就硬停 stale run，并重新 dispatch 当前 `main`，单纯前端或文档前移不会误拦。该保护只适用于包含当前 workflow 的新 run；GitHub rerun 会使用原提交中的历史 workflow，因此本次上线前已有的 Backend run 不得 rerun，误触发时必须从当前 `main` 重新 dispatch。Frontend 对每次 `main` 前移都创建候选 run，保证被 ownership gate 接受的 SHA 必然是远端 main tip。GitHub concurrency 只保留一个 pending；若旧 SHA rerun 替换掉当前 Frontend tip 候选，stale ownership 分支会使用仅限该 production job 的 Actions write 权限重新 dispatch `main` production，避免跳过旧 run 后无人接替。
Backend build 与测试先使用根 `yarn.lock` 的 frozen graph；打包时只复制 server manifest 和同一 lock，在已由根安装填充的 Yarn cache 上执行 `--production --offline --frozen-lockfile`。随后逐项比较部署 `node_modules` 与测试图中的全部 `name@version`，任何缺少的直接依赖或未测试版本都会硬失败。Azure Windows 需要的 `sharp` 二进制 tarball 也必须匹配 `yarn.lock` 中的精确版本和 SHA-512 integrity，禁止重新引入无 lock 的 production `npm install`。
Backend deploy job 还会在自己的隔离 full-history checkout 中执行两次无 Actions write 的 target fence：一次在取得 Azure 身份前，一次紧邻 `config-zip` 前。这样 GitHub 只重跑失败的 deploy job 时也不能借用旧 artifact 跳过上游 authorize；若 main 在登录窗口出现 Backend-relevant 前移，旧 SHA 会在任何上传前 fail closed。
Azure 登录后、最终 target fence 前，deploy job 会幂等加入 `https://cloudphotos.top`、`https://www.cloudphotos.top` 与精确 SWA 默认域名三个 Function App CORS origin，并回读确认全部存在且没有通配 `*`；缺失或通配都会在代码上传前失败。部署包 `host.json` 固定同一非通配集合，避免本地/自托管 host 与 Azure 平台配置表达相反的认证边界。
前端 production push 与 `main` 上显式选择 production 的手动运行共用单一 concurrency group，运行中的 upload 不会被后续 run 取消；该串行边界之外，production job 在取 token 前、Azure upload 前和 upload 完成后执行 ownership fence：触发 SHA 必须仍是远端 main tip，并分页检查同 workflow/同 SHA所有 runs 的全部 attempts（包括同 run 的早期 attempt）的成功 upload+receipt。只有 upload 后 fence 仍成立才写 canonical receipt；若 main 在 upload 窗口前移，本 attempt 不会被 Health 认作 canonical，并立即重新 dispatch 当前 main。只有历史 receipt 对应的主域与 SWA 实时 no-store marker 也都等于当前 SHA 时才按重复部署跳过；历史 receipt 与线上漂移不一致时会重新发布修复。旧 SHA 和真实重复 SHA都以成功的 coalesced run 结束但 upload 为 0，因此不会顺序重复发布或制造 Azure Deployment Canceled failure。
PR 与 validation 使用独立 group，可取消旧验证。`workflow_dispatch` 默认 `validate`，当前 workflow 中非 `main` 分支与所有 PR 始终只构建和检查，upload 数量为 0。production job 只在 `main` 上通过 OIDC 从 Azure 即时读取 SWA deployment token，且当前 workflow 不引用 repository deployment token；要让仍含历史 workflow 的旧分支也无法取得生产凭据，必须按部署契约删除旧 repository secret。
Production Health 只把 Azure upload step 与紧随其后的 exact-SHA receipt 都成功的 Frontend/Backend run 当 canonical 部署事件；validation、旧 Frontend SHA和重复 SHA的 coalesced success 不产生实际 health verdict，Backend upload 成功但回读缺失则直接失败。classifier 通过 attempt-specific jobs API 读取事件对应的 `run_attempt`，避免重跑复用 run ID 时把一个 attempt 的 conclusion 与另一个 attempt 的 jobs 混合；Frontend Health concurrency 同样使用 run ID + attempt 隔离，使 non-deployment success 不能取消真实部署检查。`workflow_run` 先在隔离目录读取健康 workflow 自身版本的 classifier；通过分类后才把触发部署的 `head_sha` checkout 到独立验证目录，所有 contract/full-smoke 脚本与报告都绑定该 SHA，而不是可能已经前移的 `main`。分类器必须完整输出布尔 verdict，旧版或损坏输出会 fail closed；controller 再从自身可信版本执行 marker-only smoke，因此历史部署版本不能删除当前线上身份闸门。Frontend artifact 的 `deployment.json` 由主域、`www` 与 SWA 回读；Backend zip 根目录的同格式 marker 由主域 `/api/deployment`、`www` `/api/deployment` 与 Azure Functions 直连 `/api/deployment` 回读，全部必须 no-store、无重定向并精确匹配 triggering SHA。
前端构建配置使用 `packages/client/vite.config.mts` 和 Vite ESM Node API，静态契约会拒绝重新引入触发 CJS 弃用警告的 `.ts` 配置。`AuthenticatedApp` 与 `PhotoGallery` 保持独立哈希 chunk；`FilterBar`、`LocationSearchPanel` 和 `geocode` 不得进入 HTML 预载或 Service Worker 预缓存。登录样式仅由入口 `index.css` 提供。使用 `yarn test:photo-cover-browser` 在本地 Chromium 中检查封面、按需加载、详情布局与首次上传；此命令构建独立的测试配置，发布前必须重新执行生产构建。

### 生产健康检查

`node scripts/production-smoke.mjs` 使用 Node 24 内置 `fetch` 独立检查权威 DNS 已部署的主域、`www` 和 Azure 直连。主域与 `www` 都必须返回携带完整安全头的 Cloud Photo HTML、有效 `/healthz` 路由身份、未登录 `/api/auth/me` 401 和 `/api/changelogs` JSON 数组；Azure 直连继续独立检查前端与 API。认证检查额外以固定不存在账号执行无副作用登录、以空对象触发注册校验，并分别模拟 `www`→Functions 与 SWA→主域代理的浏览器 JSON POST 预检，要求 exact ACAO 与 `Content-Type` allow-header；不会创建账号或使用真实凭据。任一受检 URL 返回重定向都会失败，不能借用另一入口的成功响应制造假绿。主域和 Azure 的 manifest、180px Apple Touch PNG 及随机缺失 hashed JS/CSS 仍分别验证，避免重复下载不能提供额外隔离证据的同一上游静态资源。普通定时或手动轮次执行 23 个检查；Frontend deployment 事件追加三条 Frontend marker，Backend deployment 事件追加三条 Backend marker，各自 full smoke 都是 26 项，并各由 controller 再独立执行 3 项 marker-only receipt。所有检查并行执行，完成后仍按固定顺序输出目标、状态和耗时；每个请求 10 秒超时，失败后最多重试 8 次、轮次间隔 15 秒，以覆盖前后端部署传播竞态。最坏检查时长仍为 185 秒（8 × 10 秒并行轮次 + 7 × 15 秒等待，不含 runner setup），低于 workflow 的 10 分钟上限。Frontend production、Backend 与普通定时/手动检查使用相互隔离的成功并发组：同类 deployment 更新会取消旧轮次，但普通、后端或 Frontend validation 检查不能取消前端 SHA 验证；Frontend 非部署完成事件与失败部署按 run ID + attempt 隔离，其显式结果不会被同一 run 的重跑或后续成功事件覆盖。

默认入口为 `https://cloudphotos.top`、`https://www.cloudphotos.top`、`https://brave-sand-053b07a00.7.azurestaticapps.net` 和 `https://cloudphoto-api.azurewebsites.net/api`。可通过 `PRODUCTION_BASE_URL`、`PRODUCTION_WWW_BASE_URL`、`PRODUCTION_AZURE_FRONTEND_URL`、`PRODUCTION_AZURE_API_BASE_URL` 覆盖入口，或使用对应的 `PRODUCTION_HOME_URL` / `PRODUCTION_HEALTH_URL` / `PRODUCTION_AUTH_ME_URL` / `PRODUCTION_AUTH_LOGIN_URL` / `PRODUCTION_AUTH_REGISTER_URL` / `PRODUCTION_CHANGELOGS_URL` / `PRODUCTION_DEPLOYMENT_URL`、`PRODUCTION_WWW_*` 与 `PRODUCTION_AZURE_*` 变量覆盖单个检查地址或预检 origin；合法 40 位 `PRODUCTION_DEPLOYED_SHA` 启用 Frontend marker，`PRODUCTION_BACKEND_DEPLOYED_SHA` 启用 Backend marker，`PRODUCTION_SMOKE_SCOPE=deployment|backend-deployment` 可只执行对应三条身份回读。运行 `yarn test:production-smoke` 可在本机用内置 HTTP fixture 重复验证成功、重试和失败路径，无需访问生产环境。

`GET /api/changelogs?days=N` 默认查询最近 30 天；`N` 必须是正整数，否则回退 30，且最大限制为 365。

### 所需 GitHub Secrets

| Secret | 值 |
|--------|-----|
| `AZURE_CLIENT_ID` | 服务主体应用程序 ID |
| `AZURE_TENANT_ID` | Azure 租户 ID |
| `AZURE_SUBSCRIPTION_ID` | Azure 订阅 ID |
| `AZURE_FUNCTIONAPP_NAME` | `cloudphoto-api` |
| `AZURE_RESOURCE_GROUP` | `CloudPhoto` |
| `VITE_API_BASE` | `https://cloudphoto-api.azurewebsites.net/api` |

### 更新日志自动化

- **Cosmos DB（线上 WhatsNew 数据）：** `sync-changelog.yml` 在 `changes/**` 有 push 时自动触发，无需手动操作
- **`changelog.json`（静态兜底）：** 部署前端时 CI 自动运行 `node scripts/collect-changes.mjs` 重新生成，打包进静态资源
- **新增 change 文件：** 在 `changes/` 目录创建 `YYYY-MM-DD-id.json`，commit + push，其余全部自动完成

### 前端缓存策略

- Vite 生成的 `/assets/*` 内容哈希文件缓存一年并标记 `immutable`
- 部署前读取线上 `deployment-assets.json` 并按 SHA-256 拉回历史 JS/CSS；每次 workflow run 使用独立代次 ID，只保留最近 24 个完整代次、64 MiB 唯一字节，最旧代次整体淘汰，拒绝 source map、越界路径、摘要不符和显式撤销代次。首次迁移在固定 HTML 骨架和 512 资源上限内递归抓取当前生产入口可达的同源 hashed JS/CSS 原始字节，同时从固定历史 commit 确定性重建实证缺失的旧 CSS；两类 bootstrap 代次任一无法装入预算即拒绝发布，此后 JS/CSS 均保留线上原始字节，不使用旧 hash alias
- `/deployment-assets.json`、SPA shell 与 Service Worker 均禁止长期缓存；随机缺失的 `.js`/`.css` 必须返回 404 JSON 而不是 SPA HTML，主域 Nginx 原样透传 SWA 状态与 MIME
- SPA shell、Service Worker 和注册入口每次重验证；注册在首屏 render 后等待 `load` + idle，后台 update policy 只在可见在线时按 5/15 分钟周期检查，并合并前台重复触发
- Service Worker 首装只预缓存 HTML、登录样式与入口 JS、React、最小缓存清理、注册运行时及延迟执行的更新策略等 14 项（约 198 KiB）；工作区 JS/CSS、注册/群组对话框与图库等动态 chunk 首次使用后进入 `app-code-v1`，相较原始 894.44 KiB 首装资源减少约 78%
- manifest、静态图标与 `changelog.json` 使用短缓存并重验证；`.webmanifest` 明确返回 `application/manifest+json`
- `packages/client/public/staticwebapp.config.json` 会由 Vite 复制到 `dist` 根目录；CI 同时验证源配置、部署产物和资源文件名
- `cloudphotos.top` 的 Nginx 前端反代透传 SWA 的 `Cache-Control`，不重复覆盖
- 无 token 冷启动仍先同步撤销私有缓存 owner/generation、内存状态和作用域键，但不再等待 Workbox/Cache Storage/IndexedDB 完整清理才显示登录页；清理 Promise 继续保留并由后续认证 scope 等待。同一 production preview 在 4× CPU、150ms RTT、约 1.6 Mbps 且禁用缓存/SW 时，FCP/LCP 从 1712ms 降至 1376ms（约 -19.6%），表单约 988ms 可交互且 CLS=0；生产 retained-entry 三次 fresh-profile 对照中，登录可见由 1454ms 降至 1024ms（-29.6%），LCP 由 1976ms 降至 1564ms（-20.9%）
- Service Worker 注册完成后不再重复发起首次 `registration.update()`；standalone/browser 周期从 30 秒/5 分钟降至 5/15 分钟，周期请求约从 120/12 次每小时降至 12/4 次，并受 60 秒前台间隔、可见性、在线状态和 in-flight 去重保护
- 新建群组与群组设置从认证工作区初始包拆为 hover/focus 预热的独立 lazy chunk；loading 与跨部署失败态可关闭、按 Esc 或遮罩退出并保留“刷新新版”。`AuthenticatedApp` 构建输出从 167.61 kB / gzip 54.65 kB 降至 161.05 kB / gzip 52.95 kB
- 私有本地数据统一由授权 owner/generation 生命周期管理：照片列表、媒体、重要片段统计、诊断和近期公开分享链接在注销/401/切号/角色变化时清理，旧版无归属 moments/share-link 键 fail-closed 删除；应用壳和 `app-code-v1`、界面偏好以及已带 workspace context 的文件夹路径不清理
- 已认证刷新会先完成账号绑定的上次群组选择恢复，再读取对应授权范围的完整照片缓存并启动服务端目录分页；同一工作区 5 分钟内返回或 focus 不重复拉取页面序列，进行中的请求也不会被 focus 重启。服务端只有在查询前后 Blob ETag fence 未变化且其 ready snapshot/revision 与 Cosmos summary 一致时才返回页面；长媒体 mutation 在每次 Blob 写前续租 token，长目录扫描同时续租 Cosmos/Blob rebuild owner，失去 lease 或遇到 pending server-side copy 就停止而不发布。冷启动首 page 仅渲染最多 24 张 thumbnail/preview 只读预览；完整计数、筛选、文件夹、MemoryMap、统计、故事与 mutation UI 必须等 exact-total 完成，partial page 不写任何列表 cache。时间线和文件夹网格仍只允许 `_th_`/preview derivative，旧缓存缺少衍生图时显示本地占位，不得隐式请求原图；原图仅由显式查看器或下载操作触发。

---

## PWA 安装指南

### 桌面端（Chrome / Edge）

1. 通过 HTTPS 打开生产站点
2. 点击地址栏安装图标（或浏览器菜单 → 安装应用）
3. 从桌面/开始菜单作为独立应用窗口启动

### Android（Chrome）

1. 通过 HTTPS 打开生产站点
2. 浏览器菜单 → 安装应用 / 添加到主屏幕

### iOS（Safari）

1. 在 Safari 中打开生产站点
2. 点击分享
3. 选择「添加到主屏幕」

> iOS 不触发 `beforeinstallprompt`，因此应用内安装按钮在 iOS 上可能不显示。

---

## 项目亮点（简历版）

详见 [HIGHLIGHTS.md](doc/HIGHLIGHTS.md)

---

## 更新日志

详见 [CHANGELOG.md](doc/CHANGELOG.md)
