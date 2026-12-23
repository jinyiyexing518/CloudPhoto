# 更新日志

### 2026-12-23 — 手机首页与照片空间原地恢复

- 不再把打开页面超过 4 秒当成加载失败。常规入口无法启动时，同一个页面会自动加载完整应用，较晚就绪的脚本不会清空已填表单或重新启动登录。
- 注册、照片空间、时间线、文件夹等模块下载失败时，先在当前页面补齐资源。仍失败时只在对应位置显示“重试”，保留原网址、临时登录及其他已打开的页面内容。

---

### 2026-12-22 — 图库渐进浏览与手机更新反馈

- 时间线和文件夹收到首批照片后即可浏览、打开详情、切换照片，后续照片随加载和滚动补齐。完整图库就绪前保持只读，不把部分结果写入列表缓存。
- 去掉顶部常驻版本提示，右上角头像菜单提供“检查更新”和“立即更新”。更新中显示进度，未切换时明确提示，进入目标版本后才确认成功。相同的「最近更新」不再重复弹出。

---

### 2026-12-22 — 修复手机自动填充后登录框被清空

- 在提交时读取用户名和密码输入框，避免手机自动填充未触发输入事件时发送空值或旧值。登录失败后可直接更正再提交。

---

### 2026-12-22 — 修复手机从首页登录后照片空间加载失败

- 正常打开首页时优先获取线上页面，网络不可用时再使用离线副本，不打断其他标签页的输入或传输。
- 将安装提示从相册启动依赖中移除。显示模式、内联图标和本机偏好受限时仍可浏览照片；工作区样式下载失败时在原页恢复。

---

### 2026-12-22 — 手机登录与兼容入口

- **登录与注册** — 不再强制聚焦输入框。登录页渲染出错时直接显示简洁表单，注册和安装组件的故障不再替换登录框。
- **登录后也不自动刷新** — 图库或工作区资源加载失败时保留当前页面，由用户选择是否打开兼容版。恢复网络和传输结束都不会触发跳转。
- **兼容版** — 同一份应用的脚本和样式随 HTML 加载。普通入口脚本打不开时也能看到兼容版链接，正常访问不下载兼容版。
- **临时登录** — 浏览器拒绝读写存储时可以在线登录、查看照片和文件夹、切换群组及退出。私有照片列表不落盘，刷新或关闭页面后需重新登录。

---

### 2026-12-22 — 阻止手机登录循环刷新

- **登录不中断** — 后台资源加载失败不再刷新登录或注册表单。缓存清理失败时暂停私有缓存，线路优化暂不可用时仍可正常请求账号信息。
- **更新恢复** — 当前页面已经是线上版本时不再重复提示。更新卡住时先联网核实版本，确认有不同入口后才切换，不清空账号数据。

---

### 2026-12-22 — 修复手机登录和批选跳动，减少图库复访流量

- **登录恢复** — 错误缓存的页面不再当成脚本或样式使用，刷新时会请求线上入口。登录和注册提交不被预载失败打断，安装入口不可用时仍能登录，普通错误可原地重试。
- **批量选择** — 收藏、删除、移动和播放图标保留在原位，勾选标记移至封面右上角。切换批选不再自动展开文件夹引发网格重新分列。手机点按重要片段不再触发悬停位移，窄屏工具栏可左右滑动。
- **图库流量** — 对未变化且链接仍有效的完整图库，只请求一次版本确认。大图库先取 24 张，后续每批最多 100 张。展开文件夹时按 24 张逐批显示，全选仍覆盖全部直属照片。

---

### 2026-12-22 — 按需加载图库，整理照片详情页

- **加载与流量** — 恢复到文件夹根目录不再挂载隐藏时间线。筛选器和位置工具按使用加载，重要片段的分享概况与单张统计复用一次列表读取。正常打开静态照片复用已有封面，不预取相邻照片或下载链接。
- **性能** — 完整图库摘要合并为一次扫描，日期按格式复用中文格式化器，浏览时间线不再计算未打开的片段排名。工作区不再重复下载登录页样式。
- **界面与交互** — 手机快捷筛选横滑，今日上传与周报合并。详情操作不再遮挡文件名和尺寸，编辑图标改为直立线稿。支持键盘打开上传卡片，收藏后快速翻页不会被上张照片的响应打断。

---

### 2026-12-22 — 修复更新后仍显示旧界面

**发布可靠性修复**
- **🔄 应用壳内容校验** — 新 Service Worker 预缓存页面时验证标准 SHA-256 integrity，拒绝发布切换期间混入的旧 HTML；缓存键同步绑定内容摘要，避免继续复用已污染的旧键
- **🛡️ 错版拒绝与正常恢复** — 错版响应阻止新 worker 激活并保留原可用版本，后续检查可正常安装；构建门禁与真实 Chromium 回归覆盖拒绝、恢复及旧键迁移，预缓存仍为 14 项

---

### 2026-12-22 — 图库自适应布局与统一编辑图标

**体验修复**
- **📱 网格铺满可用空间** — 时间线和文件夹共用流式列宽，移除固定 190px 文件夹轨道及安装版平板强制两列；手机仍为两列，极窄窗口单列，平板保留小／中／大缩略图设置
- **🖼️ 卡片布局稳定** — 封面保持正方形，元数据可换行且不撑宽卡片；触摸与减少动态效果模式禁用悬浮位移和封面缩放，不增加原图请求
- **✎ 统一编辑控件** — 文件夹、照片详情和地图使用同一线性 SVG，不再依赖方向和配色各异的系统铅笔 emoji
- **📤 首次上传可达** — 空图库不再阻断文件夹界面，新账号可以直接进入首张照片上传，空根目录也有明确入口

---

### 2026-11-20 — 登录后工作区首包按意图减重

**性能优化**
- **⚡ 上传运行时不再阻塞浏览照片** — 上传 API、加权队列和重试策略只在拖入、粘贴或选择文件后与媒体类型检测并行加载；语音备注上传、客户端图片封面持久化、视频封面修复和播放中封面捕获也只在真实操作发生时加载，不再从时间线或文件夹静态回流
- **🧩 交互对话框独立分包** — 快捷键帮助与安装指引分别成为独立 lazy chunk，继续使用统一跨部署恢复与模态边界；轻量上传进度、切号取消和缩略图事件发布保持在主路径，现有行为不变
- **📉 登录后主包 raw 减少 6.6%** — `AuthenticatedApp` 从 168,811 B / gzip 53,175 B 降至 157,600 B / gzip 约 50.35 kB（约 -5.3%）；新增上传与对话框 chunk 全部排除在 Service Worker 首装预缓存外，预缓存仍为 14 项、约 196.44 KiB

---

### 2026-11-20 — 历史照片封面自动修复

**性能与体验修复**
- **🖼️ 缺少派生图不再永久失败** — JPEG、PNG、GIF、WebP 和 TIFF 卡片进入 600px 近视口后，只调用轻量 `/photos/repair-cover`；客户端全局并发固定为 2，服务端每实例及每用户也最多执行 2 个重修复任务，并按照片去重，在授权、24 MiB 原图上限和 catalog mutation fence 内最多读取一次原图，生成 400px WebP thumbnail 与 2048px WebP preview
- **📱 HEIC / HEIF / BMP 有明确恢复路径** — 新上传文件会在浏览器端并行尝试生成并持久化 WebP；历史文件仍保持被动原图请求为 0，只有用户明确点击后才加载 original 并尝试保存封面。当前浏览器无法解码时直接说明格式限制，不再无限“点击重试”
- **✨ 修复过程可见且可恢复** — 缺失派生图修复中保留 skeleton 并播报“正在修复封面”；已有派生图全部超时后会立即保留可点击失败状态，即使后台修复 API 被同源慢连接阻塞也不会重新卡成无限 skeleton。成功后立即更新当前图库，解码失败返回可识别的 422，Blob 写入失败返回明确 5xx，不再把存储故障伪装成图片损坏

---

### 2026-09-18 — 修复历史照片封面失败与无效重试

**性能与体验修复**
- **🖼️ 缺少派生图也能主动恢复** — 时间线、重点片段和文件夹的被动加载继续只请求 thumbnail/preview；普通静态图片只有在用户明确点击“封面加载失败”后，才把 original 作为最后候选。GIF、Motion Photo、HEIC/HEIF 不会借重试下载不可控或不可解码的原文件，原图请求也不会带 `cf_cover=1` 进入派生封面缓存
- **🚦 慢图不再被连接排队误判** — 600px 近视口外不挂载真实封面请求、不启动 deadline；进入加载窗口后最多同时执行 6 个来源，每个来源保留完整 8 秒 Service Worker 兼容预算，并用 18 秒总加载边界结束异常请求。浏览器同源连接排队不再让后两张健康 thumbnail 提前切到 preview，也不会形成重复流量
- **🔐 延迟 Service Worker 安全补发缓存授权** — 首屏后移注册导致 worker 尚未 active 时，私有缓存 enable 会按 `userId:role` 和 generation 延迟重放；`ready` 与 `controllerchange` 合并为一次，注销、切号或角色变化会取消旧 scope，未 enable 期间继续 fail closed 且不阻断在线封面
- **✨ 图库加载状态可见** — 首次目录、完整图库分页和 PhotoGallery/FolderView lazy chunk 统一显示 8 张卡片 skeleton；单卡封面与渐进预览在图片解码前保持更清晰的品牌色 shimmer，完成后淡入，失败后稳定进入可重试状态

---

### 2026-09-18 — 登录首屏提速与后台流量降频

**性能优化**
- **⚡ 认证 UI 提前可交互** — 未登录冷启动先同步撤销私有缓存 owner/generation，再显示登录页；完整 Workbox/Cache Storage/IndexedDB 清理仍保留、记录失败并由后续认证等待。同条件 production preview 的 FCP/LCP 从 1712ms 降至 1376ms（约 -19.6%），表单约 988ms 可交互且 CLS 保持 0；生产 retained-entry 三次对照中登录可见 1454→1024ms、LCP 1976→1564ms
- **📡 PWA 注册后移并降低轮询** — Service Worker 在首屏 render 后等待 load + idle，移除重复首次 update；standalone/browser 周期从 30 秒/5 分钟降至 5/15 分钟，并通过页面可见、在线状态、60 秒前台间隔和 in-flight 合并减少无效请求
- **👥 群组管理按意图分包** — 新建群组和群组设置仅在 hover/focus/click 后加载，跨部署失败仍可关闭并刷新新版；`AuthenticatedApp` 从 167.61 kB / gzip 54.65 kB 降至 161.05 kB / gzip 52.95 kB

---

### 2026-09-17 — 恢复 www 登录与注册

**紧急修复**
- **🔐 `www` 认证线路闭合** — 注册继续严格单次提交，但会与登录一样识别 `www.cloudphotos.top` 的真实落点：Nginx 使用同源 `/api`，直达 SWA 使用 Azure Functions；默认 SWA 域名仍固定走主域代理，不引入非幂等重放
- **🛡️ 发布时校正 CORS** — Backend OIDC job 幂等确保主域、`www` 与精确 SWA 源都在 Function App allowlist 中，并拒绝通配 `*`；部署包 `host.json` 使用同一非通配集合
- **🩺 登录注册不再被 Health 假绿** — 常规生产检查从 19 项扩为 23 项，新增不存在账号登录、空注册校验、`www`→Functions 与 SWA→主域代理的浏览器预检；exact-SHA full smoke 相应为 26 项
- **🛟 注册 chunk 故障隔离** — 注册资源的一次瞬时加载失败不再污染整个认证页：登录保持可用，注册面板单独提示并复用安全的“刷新新版”恢复；hover/focus 预载失败也不会产生未处理 rejection
- **🧯 Vite 空模块路径闭合** — `vite:preloadError` 被全局恢复层安全接管后可能把失败的 import 解析为 `undefined`；注册 loader 现在也将该结果替换为合法 fallback，避免 `React.lazy` 再次读取 `undefined.default`

---

### 2026-09-04 — 锁定后端生产版本身份

**工程修复**
- **🎯 后端 exact-SHA receipt** — Function zip 写入 canonical `deployment.json`，部署后由主域、`www` 与 Azure 直连 `/api/deployment` 同时精确回读；缺失、旧 SHA、缓存响应、重定向或损坏 marker 都不能把 Azure CLI 成功伪装成生产成功
- **🚦 历史发布与最小权限保护** — 非 main run 不再替换 production pending；preflight、无特权 build、final authorization 与唯一 OIDC deploy 串行执行，上游两次拒绝并 requeue 被后续 Backend-relevant commit 取代的 SHA，同时允许纯前端/文档前移。deploy 内部另在 Azure login 前和 upload 前双重只读复核，因此只重跑失败 job 也不能跳过 freshness fence；上线前旧 workflow 仍不得 rerun
- **📦 冻结测试与部署依赖图** — Backend package 改用根 `yarn.lock` 的 production-only offline install，并逐项证明部署 `name@version` 已出现在测试图；Windows sharp tarball 还需通过 lock 中的精确版本与 SHA-512 integrity，caret 最新版本不能再漂入同一 SHA
- **🩺 Production Health 后端身份** — classifier 只有在 attempt-specific Azure upload 与 receipt 都成功时才接受 Backend deployment；deployed revision 执行 22 项 full smoke，controller 再独立执行三入口 marker gate

---

### 2026-08-11 — 只读恢复原图内的历史位置

**紧急修复**
- **📍 无索引旧照片仍可定位** — 记忆地图只对服务端已证明 GPS metadata 完全缺失、且携带当前 Blob ETag 的照片启动只读恢复；服务端在授权 workspace 内以 ETag `If-Match` 从原图有界读取 TIFF/HEIC、标准或 Extended XMP GPS，不写 Blob、Cosmos 或回填状态
- **🛡️ 有界且 fail closed** — 每批最多 64 张、顺序扫描、8 MiB 总 Range 预算、96 KiB 请求体，避免并发大图预算活锁；2.5 秒真实 wall-clock deadline 从 group authorization 开始，地图会话受 512 张、64 请求和 128 MiB 总读取共同限制；精确只读 POST 可串行线路/token 重试但绝不 hedge，跨 scope、stale、duplicate、冲突索引与 present-but-invalid metadata 继续拒绝

---

### 2026-08-11 — 修复登录代理恢复与认证前 PWA 更新

**紧急修复**
- **🔐 登录线路串行补偿** — `cloudphotos.top` 同源登录 transport 或 retryable gateway 失败后才尝试一次 Azure；登录不并发 hedge，注册、上传、分享创建和其他写请求仍绝不重放，两条线路均失败时不再误报只有代理故障
- **⬆️ 未登录也可立即更新** — 登录页监听已存在与新到达的 PWA update-ready 状态，旧 Service Worker 客户端可在认证前显式激活等待版本；missing updater、操作阻塞和更新异常均显示可访问反馈，安装入口保持不变

---

### 2026-08-11 — 恢复历史照片位置

**紧急修复**
- **📍 历史位置重新进入图库与地图** — `/photos` 在当前授权空间内一次性读取 Cosmos 位置索引，为 Blob metadata 完全缺少 GPS 的旧照片补齐合法坐标；当前 Blob GPS 优先，来源 ETag 不匹配、跨空间、孤儿、重复、单边、非有限与越界行全部拒绝
- **🗺️ Cosmos-only 地图兼容** — 当前照片没有 list GPS 时，记忆地图重新接受同名合法 Cosmos 行，并通过当前/来源 Blob ETag 阻止 stale raw 索引绕过列表校验；有位置/无位置集合保持互斥且闭合，旧照片列表缓存通过 schema v2 路径确定性失效
- **🧩 历史索引字段兼容** — 服务端列表、位置接口和记忆地图同时识别 `name` 与旧文档的 `photoName`；冲突别名、孤儿、跨空间、重复和 stale versioned 行继续 fail closed，补充查询由 1.5 秒真实 wall-clock deadline 非致命限界，历史照片无需回填即可恢复位置

---

### 2026-08-11 — 完善照片卡原生按钮与禁用态

**体验修复**
- **⌨️ 照片卡有效语义与统一菜单键盘模型** — 共享 PhotoCard 主按钮内部改为有效 phrasing content，保持整卡原生 Enter/Space 与现有布局；操作菜单复用 shared menuKeyboard，Tab 关闭后继续浏览器焦点顺序，Escape 与 action 仍只向 connected 主按钮恢复
- **🎞️ GIF 禁用态隔离** — 批量选择或 interactionDisabled 时隐藏并防御性阻止播放/暂停控制，已播放 GIF 立即切回 derivative-only 静态封面；删除 alertdialog、安全原图打开、44×44 兄弟操作、视频封面修复、拖放和 Header 安装入口保持不变

---

### 2026-08-11 — 清理前端部署运行时告警

**工程修复**
- **🚦 前端部署 Action 契约** — 移除 SWA upload 不生效的 `production_branch` 输入，生产仍只由 `main` hard condition 选择；同 workflow 的 `frontend-dist` 跨 job 传递升级到 Node 24 的 `upload-artifact@v7` / `download-artifact@v8`，名称、路径、1 天保留期、OIDC token、并发与 deployed SHA 健康检查保持不变
- **🧾 前端部署所有权与幂等 receipt** — production 在取 token 前、upload 前和 upload 后确认触发 SHA 仍是远端 main tip，并拒绝同 workflow/同 SHA或同 run 早期 attempt 已有成功 receipt 的重复上传；post-upload 失去 ownership 时不写 canonical receipt并重排当前 main。Health 只为 actual Azure upload+receipt 产生部署 verdict，coalesced success 不再取消或伪造第二条生产检查

---

### 2026-08-11 — 新上传照片位置闭环

**Bug 修复**
- **📍 新上传 JPEG/HEIC 位置立即可见** — 浏览器空 MIME、`application/octet-stream` 和非标准 JPEG/HEIC MIME 通过有界签名/扩展名识别；客户端坐标不完整、NaN 或越界时服务端回退 EXIF。合法 GPS 写入 Blob metadata、同步 Cosmos、合并到同名 React 照片并显式刷新记忆地图；地址服务失败显示“地址暂不可用”，不再伪装成无 GPS 或回显坐标
- **🧭 位置分类闭合** — 时间线计数、无位置筛选和地图统一使用 finite/range 坐标对；单边、NaN、Infinity、越界和缺失值进入互斥的无位置分区。地图丢弃旧 Cosmos 交集与孤儿索引，合法照片在索引缺失或非法时回退自身 GPS，用户可见有/无位置总数保持闭合
- **🗺️ 照片详情地图链接有效性** — 时间线与文件夹详情共用 finite/range 坐标 helper，并从规范化数值生成 Google Maps 链接；单边、NaN、Infinity 或越界值只显示缺失位置与编辑入口
- **🧪 iPhone HEIC 行为证据** — 生成式 JPEG/HEIC fixture 同时验证当前 `exifr` 的浏览器 `File` 与服务端 `Buffer` 读取路径，避免仅按格式名推断支持

---

### 2026-08-11 — 统一生产 HSTS 与入口文档

**安全修复**
- **🔒 Canonical HSTS** — SWA 与 Nginx 模板统一为 `max-age=31536000; includeSubDomains; preload`；前端代理隐藏上游重复安全头，static/security 契约锁定模板，smoke 要求 SWA 唯一 canonical 且代理首值 canonical
- **🌐 DNS 入口真实性** — 文档按权威 DNS 实测区分当前 apex/www 入口与尚未配置的 cn/global/智能 DNS，避免把 NXDOMAIN 主机声明为已上线
- **🎯 Production Health 部署身份** — `workflow_run` checkout、分类、报告与线上 guard 统一绑定 triggering deployment `head_sha`，jobs 分类同时固定到该事件的 `run_attempt`；前端 artifact 发布 no-store SHA marker，主域、`www` 和 SWA 必须精确匹配且不得重定向，避免 main 已前移、入口漂移或同 run 重跑时造成假绿/假红
- **🩺 Production Health 工作流身份** — 前后端部署改用稳定 workflow 文件路径识别，不再依赖会被自定义运行标题覆盖的 `workflow_run.name`；手动 production、validation、并发分组和 SHA marker 检查保持一致
- **🔒 重要片段本地数据授权隔离** — 离线浏览统计和诊断按账号、角色与个人/群组工作区隔离；注销、401、切号或角色变化会同步清理私有照片、媒体和 moments，旧版无归属全局键不迁移给当前用户，应用代码缓存保留
- **🔒 近期分享链接账号隔离** — 浏览器保存的近期公开链接按账号与角色分区；注销、会话失效、切号或角色变化立即清理，迟到分享响应不能写回，旧全局键与损坏/超限 JSON 不迁移给当前用户
- **🔒 私有媒体过期索引清理** — 注销与授权范围变化会定向删除 Workbox expiration 中仅属于照片媒体/列表缓存的记录，并在活动写入结束后幂等重扫；应用代码元数据、预缓存和 service worker 注册保持不变
- **🔗 分享成功与本地记录解耦** — 公开链接创建成功后，本地配额、隐私模式或权限错误不再误报整个分享失败；链接继续显示/复制并提示“未保存到最近记录”，非幂等创建不会因 401 恢复或线路回退重试
- **🔒 私有本地键标准枚举** — 注销与授权切换按 `Storage.length/key()` 快照删除私有键，不再依赖不同浏览器对 Storage 对象属性的枚举差异

**体验修复**
- **⌨️ 移动侧栏 modal 隔离** — 关闭侧栏不再进入 Tab 顺序或辅助技术树；打开后提供标题、初始焦点、动态 Tab 循环、Escape/背景关闭与真实 FAB 回焦，叠加设置弹窗时只暴露顶层
- **⌨️ 自动隐藏导航焦点可见性** — Header 与页签在 Tab/Shift+Tab、方向键或 Home/End 到达时立即恢复到视口；导航聚焦、菜单/侧栏或任意模态层活跃期间不再被滚动隐藏，移动端仅在页签条内 nearest 滚动
- **📍 位置搜索键盘与请求隔离** — 搜索输入、坐标预览和地点结果补齐标签、44px 原生按钮、方向键/Enter/Escape 与 polite 状态播报；清空、关闭、卸载或切换工作区会中止并推进请求 generation，旧响应不再覆盖新输入或 loading
- **🔎 工作区页签浅色对比度** — 六视图文字、数量徽章和键盘焦点环分别满足普通文本 4.5:1 与相邻背景 3:1；选中态同时使用粗体、底边和底纹，不只依赖颜色
- **⌨️ 跳到当前主要内容** — 已登录页面首个键盘入口动态指向当前工作区面板，聚焦时才显示；可跳过 Header/页签，侧栏或模态层打开时不暴露后台入口，窄屏不产生布局位移或横向溢出
- **⌨️ 照片操作菜单键盘闭环** — 普通模式照片主按钮可用 Shift+F10 / 菜单键打开具名菜单，支持方向键、Home/End、Enter/Space、Escape、外部点击、视口内定位和 connected-only 焦点恢复
- **🗑️ 照片删除确认键盘边界** — 直接删除和操作菜单共用具名 alertdialog；默认聚焦取消并约束 Tab，Escape/外部关闭后恢复正确入口，删除请求进行中禁用操作并拒绝提前关闭或重复提交
- **◐ 照片与文件夹卡片对比度** — 文件名、日期、照片计数和新建入口达到至少 4.5:1；操作字形、hover/selected、选择边界和键盘焦点达到至少 3:1，同时保持 44×44 命中区与现有键盘/触控行为
- **🎵 胶囊与故事媒体类型修正** — 音频缩略图改为零网络本地占位，胶囊仍可选择音频；自动故事只统计和播放图片及已有派生封面的视频，排除音频、未知类型和无封面视频
- **💌 时光胶囊存储恢复** — 本地胶囊按用户与空间隔离，旧数据只迁入个人空间；损坏 JSON、非法日期、重复 ID、越界记录和 URL/SAS 名称会安全丢弃，读写/配额失败显式提示且不会显示伪成功

---

### 2026-08-11 — 旧客户端跨部署资产恢复

**Bug 修复**
- **🛟 旧 Service Worker 不再因已删除 hashed 资源瘫痪** — 生产部署按 SHA-256 保留最多 24 代、64 MiB 的历史 JS/CSS；首次启用 manifest 时还会从固定 HTML pin 同源递归抓取发布瞬间当前生产代的完整 lazy JS/CSS，避免迁移本身制造新的旧壳断链。旧 app shell 和 PWA 新标签可继续加载精确资源，缺失 JS/CSS 保持 404 JSON 而非 SPA HTML。安全撤销、完整代次淘汰、危险操作零自动刷新、双标签 waiting worker 与 standalone 均有 hermetic/真实浏览器契约，已登录 Header 顶部安装入口保持删除

---

### 2026-08-10 — 可靠性、无障碍与媒体恢复

**Bug 修复**
- **⌨️ 自动隐藏 Header 焦点可见性** — 空间或头像触发器接收焦点、任一 Header 菜单打开、或菜单发起的弹窗活跃时立即显示并锁定 Header；弹窗关闭后仅向仍连接且可见的触发器恢复焦点，Tab 离开 Header 后才允许后续滚动再次隐藏
- **📍 历史照片位置安全恢复** — 地点地址改由鉴权反向地理编码代理、有界缓存和空间隔离恢复；历史 NaN、越界、单边或缺失 GPS 会先只读估算，再按 MIME/Range、每页 8 MiB 预算和请求截止时间恢复。合法位置不下载原图，不完整扫描不清理或写完成标记
- **⌨️ Header 菜单与嵌套弹窗** — 空间切换、用户菜单及群组/安装/快捷键/管理员弹窗补齐 menu/dialog 语义、方向键、Home/End、动态焦点循环、嵌套隔离和 connected-only 焦点恢复；pending 操作仍受关闭保护
- **⚡ 时光胶囊与自动故事减载** — 胶囊照片区首批挂载 18 张、内部滚动每次追加 12 张并保留完整选择；自动故事无论 215+ 照片都只渲染一个原生 range scrubber，支持 Arrow/Home/End、点击、拖动及自动播放同步，并清理 200ms 过渡任务
- **🖼️ 文件夹与照片卡片可访问操作** — 文件夹打开、重命名、删除和照片主操作改为独立原生按钮；触控目标至少 44×44，Enter/Space、`aria-pressed`、完整可访问名称、focus ring、拖放、右键和批量守卫保持一致
- **📱 移动端快捷操作与日期** — 320–480px 默认折叠 FAB，200% 缩放下展开不越界并在操作、外部点按或 Escape 后收起；时间线、卡片和详情统一使用安全的 zh-CN 日期格式，日期控件与主要操作保持至少 44px
- **🗺️ 记忆地图键盘与触控访问** — 标记保留 22px 视觉锚点但真实命中区扩为 44×44，使用照片名语义并支持 Tab/Enter/Space；详情与 GPS 编辑具备 stacked dialog 焦点边界、pending 关闭保护、迟到保存隔离和严格坐标校验
- **⬆️ 失败上传进度真实性** — 413、部分网络失败和取消只保留实际上传字节，不再补成整文件或制造速度尖峰；重试/线路回退使用独立单调线传输计数采样速度，混合批次在照片库刷新期间保持守卫并明确显示成功/失败/取消结果，旧暂停状态不再遮住 settle 状态
- **🚦 前端生产部署竞态** — 同一 production target 的 main push 与显式 production 手动运行不会再并发进入 Azure SWA；运行中的 upload 保留，额外 pending 在进入 Azure 前 coalesce，不再产生 Deployment Canceled failure。当前 workflow 中 PR 与非 main 手动运行固定为 validation-only，production token 由 main job 通过 OIDC 即时读取且不引用 repository token；删除旧 secret 是隔离历史分支 workflow 的运维前提
- **🔄 跨部署 lazy chunk 404 自恢复** — 旧页面在新版本发布后请求已删除的 hashed chunk 时，安全会话最多自动刷新一次；上传、下载、语音、批量、回收站、维护和文件夹重命名期间保持 0 次刷新并在完成后恢复。文件夹/地图等 lazy panel 使用独立边界，失败不再瘫痪整个主区，用户界面不再暴露模块 URL 或技术错误
- **📱 横向抖动与底部遮挡** — 320/390px 的本周概况保持 full-bleed 但不再扩大根文档，Tab 导航仍可自身横向滑动；≤360px 悬浮操作默认收纳为 48px 单入口，按需展开全部动作并支持 safe-area、Escape、焦点回归与 ARIA 状态
- **🧰 侧栏筛选、中文日期与移动触控遮挡** — 时间线侧栏改用显式容器级布局：搜索/清空与快捷筛选分组，筛选 chip 和网格尺寸按可用宽度重排；320–480px、200% 缩放和长中英文标签下保持完整可见、无横向滚动及 44px 触控目标，真实 320px 视口的 262px 抽屉已量化确认筛选行为 224/224px 且控件均在内容边界内。侧栏现在以 dialog 管理初始焦点、Tab 闭环和入口恢复。筛选器、拍摄时间编辑和时光胶囊统一使用认证界面的原生控件字体、字号与高度，日期数字等宽且继续保留系统 picker/`YYYY-MM-DD` 值；胶囊默认、最小和创建日期使用本地日历 key，跨 UTC 日界线也不会提前或延后一天。时间线分组、照片卡片和时间线/文件夹查看器改用单一显式 `zh-CN` helper，非中文浏览器和西时区也稳定显示正确中文日期，无效日期安全回退。390px 触屏仅扩大照片收藏/删除和头像命中区到 44×44px，并补充非重叠命中与可见焦点环；320/360px 文件夹网格改为单列，避免 44px 动作被窄卡片裁切。WorkspaceFab compact breakpoint 扩至 480px，默认仅显示 48px launcher，展开保持视口内，动作执行前把返回焦点交给可见 launcher 后再收起，避免新模态界面捕获隐藏按钮。其他紧凑控件维持原密度，宽桌面布局不变
- **📲 PWA capability 告警** — 保留 Apple meta 并补充标准 `mobile-web-app-capable=yes`，源码、构建产物和线上 smoke 共同校验

**体验优化**
- **⌨️ 工作区六视图页签导航** — 六个主视图补齐具名 tablist/tab/tabpanel、稳定关联 ID、roving tabindex、Arrow/Home/End 自动激活和窄屏 nearest 滚动；传输、mutation 或模态边界拒绝切换时，当前 selected 与焦点不漂移，隐藏 panel 的恢复 UI 也不会泄漏到当前视图

---

### v1.9.0 — Algorithm Package · 流量优化深化 · 下载体验重构

**Bug 修复**
- **🎬 视频播放中途黑屏/无限加载** — 时间线与文件夹查看器复用同一恢复控制器；同源代理用 2-byte Range/206 探测，跨域 Blob 交给 no-CORS 媒体播放验证。播放态连续 4 秒无时间进展才有限换线，`readyState=4` 不会掩盖停滞，并在新线路 metadata 后恢复原位置、播放意图、静音、音量与倍速。direct 不尝试 tainted canvas 截帧；暂停、seek、后台、结束和旧 viewer 事件不会误切，双线路失败会结束 spinner 并提供原位重试。低信息但物理存在的封面会进入账号/工作区隔离的 registry；超过 48 MiB 被动修复上限的视频在用户主动播放后复用现有 viewer 的非零、非低信息代理帧修复，不增加第二个媒体请求，成功后立即同步全部图库入口
- **🎬 移动后视频封面与播放卡顿** — 移动过目录的视频会从同一次授权范围 Blob listing 中恢复仍然存在的历史封面，当前位置的标准 derivative 始终优先，且不增加逐项 HEAD 或原视频下载；打开视频时跳过下载票据预取并使用 `preload=auto`，首帧解码后立即补存缺失封面，同时原视频不再进入 Service Worker 的 CacheFirst 缓存
- **🎬 视频封面缺失与播放中途重载** — 普通列表会直接识别同一次 Blob listing 中实际存在的 `_th_{original}.webp` / `_th_{original}-prev.webp`，不再依赖 original metadata；视频详情按每次 View 冻结 source 与稳定 key，线路探测、封面回写和列表刷新只更新 poster/grid，不重建播放器。仅当前 source 明确失败且尚未加载可播放帧时允许一次原元素 fallback，缺少 derivative 的网格仍保持 0 个原视频请求

**新功能**
- **⬆️ 网络感知有界上传与内存背压** — 4G 小图最多 3 并发、未知/3G 最多 2 并发，视频按权重 2 调度；暂停只冻结新任务，进度聚合所有活跃 XHR。服务端在正文前快速拒绝超限声明，并以单实例 256 MiB / 单用户 220 MiB lease 保护缓冲与派生图；繁忙返回可重试 429，下载仍为 Blob SAS 直连
- **🧮 `packages/algorithm` 算法包** — 新增 monorepo 内部包 `@cloudphoto/algorithm`，集中沉淀所有优化算法与魔法常量：`bandwidth.ts`（Range Request 策略）、`priority.ts`（照片重要性评分）、`pagination.ts`（分页配置）、`render.ts`（查看器分级阈值）、`media.ts`（THUMBNAIL_MIME、BLANK_GIF、WebP 质量）；前端通过 Vite alias + TypeScript paths 直接引用源码，Vite tree-shake 后 bundle 不增大

**流量优化**
- **📡 HTTP Range Request 截帧**（`VIDEO_THUMB_RANGE_BYTES = 524 287`）— 视频封面提取改为只下载前 512 KB（faststart MP4 moov 原子范围），下载量从 10-200 MB → **最多 512 KB**（-99%+）；非 faststart 视频自动回退全量
- **📹 视频封面一次生成永久复用** — 首次截帧后自动调用 `setVideoThumbnail` 持久化到服务器，后续 gallery 加载走 `<img>` 快速路径，不再触发视频下载
- **🎞️ GIF 服务端首帧缩略图** — sharp 为 GIF 生成静态首帧 WebP；gallery 卡片先显示缩略图，后台异步预加载完整动图，加载完成无缝切换

**下载体验**
- **⬇️ 原生浏览器下载，零 JS 内存** — 服务端 download 端点改为生成含 `Content-Disposition: attachment` 的短时 SAS URL（~100ms），客户端用 `<a>` 触发原生下载；文件不过 JS heap，用户点击后立即可离开页面；服务器内存占用：**0 bytes**（原：整个文件大小）

**工程优化**
- **分页规模调整** — `DEFAULT_PAGE_SIZE: 40 → 24`，首屏请求数减少 40%，与常见 2/3/4/6 列网格对齐
- **前端服务层分域拆分** — `photoApi.ts` 拆为 `http` / `authApi` / `uploadApi` / `shareApi` 四个职责单一模块

---

### v1.8.0 — 服务层重构 · 性能优化 · Tab 缓存 · 动图修复

**Bug 修复**
- **🎞️ 动图在 Vivo / Android 上无法播放** — 移除 `isAnimated` 和 `isMotionPhoto` 路径上的 `loading="lazy"` 与 `decoding="async"`；部分 Android WebView 异步解码导致 GIF 只渲染第一帧，Funtouch OS 在 `opacity:0` 时不加载懒图
- **🖼️ 视频封面图 UI 卡在 loading 状态** — 移除 `useVideoThumb` 路径的 `loading="lazy"`；添加 `videoThumbImgRef` + `useEffect` 处理 `img.complete` 竞态（图片在 React 绑定 onLoad 前从缓存完成加载）
- **🎬 动态视频返回 404** — `motionVideo.ts` 函数从未被 `server/src/index.ts` 导入，补全 `import "./functions/photos/motionVideo"`

**新功能 / 优化**
- **⚡ Tab 切换缓存** — 时间线、瞬间、文件夹三个主要 Tab 改为 `display:none` 隐藏而非卸载，切换回来不再重新加载缩略图；移除 `key={activeTab}` 避免 ErrorBoundary 重置整棵树
- **🏗️ 前端服务层拆分** — `photoApi.ts`（899 行 God File）拆分为四个职责单一的模块：`http.ts`（HTTP 工具）、`authApi.ts`（认证）、`uploadApi.ts`（上传）、`shareApi.ts`（分享链接）；`photoApi.ts` 保留为兼容性 barrel，所有现有 import 无需修改
- **📁 目录整理** — `features/share/` → `services/share/`；`scripts/migrate-photo-locations.mjs` → `scripts/migrations/`

---

- **⭐ 重要片段最多展示 Top 20** — 重要片段视图按评分排序后固定只展示前 20 张，提升加载速度与准确性；「加载更多」按钮在此模式下隐藏

### v1.7.0 — EXIF 时区修复 · 排序方式切换 · 历史回填 · 批量编辑

**Bug 修复**
- **🕐 拍摄时间时区修复** — exifr 将 EXIF 日期时间内部视为 UTC，导致 UTC+8 用户显示偏差 8 小时；`uploadPhoto.ts` 和照片弹窗的「修改拍摄时间」均改为不带 Z 后缀的 naive datetime 存储，客户端按本地时间正确解析
- **🎞️ 动图暂停/恢复跨域修复** — 原实现用 `<canvas>` 截帧检测，Azure SAS 跨域时抛出 SecurityError；改为 BLANK_GIF（1×1 透明 GIF Data URL）src 替换方案，暂停时显示半透明遮罩，恢复时 GIF 从第 0 帧重播
- **🖼️ 动图弹窗可点击预览** — 照片弹窗中动态图 `<img>` 缺少 `onClick` 且 `cursor` 为 `default`；现已加上点击回调并改为 `cursor: zoom-in`

**新功能**
- **📷 / ☁ 排序方式切换** — 时间线工具栏新增「📷 拍摄时间」与「☁ 上传时间」切换按钮；`PhotoGallery` 新增 `sortKey` prop，`groupByDate` 和 `flatPhotos` 均尊重该字段，无拍摄时间时自动回退到上传时间
- **📦 历史照片元数据回填** — 设置 → 应用 新增「历史照片回填」：新增 `POST /api/photos/backfill` 端点，逐一下载缺少 `takenAt` 或 `gpsLat` 的 blob，用 exifr 提取 EXIF 并写回元数据 + Cosmos；设置页显示扫描/更新/失败统计
- **⏱️ 批量修改拍摄时间** — 批量选择模式新增「修改时间」按钮，展开 `datetime-local` 选择器，一键为选中照片统一设置拍摄时间
- **📍 批量修改位置** — 批量选择模式新增「修改位置」按钮，展开纬度/经度输入框，一键为选中照片统一更新 GPS 坐标；新增 `onGpsUpdate` 回调同步 App 内存状态

### v1.6.1 — 界面优化 · 视频封面 · 服务端重构

**界面修复**
- **⬆️ 返回顶部按钮位置稳定** — 按钮移至左下角，与右侧 WorkspaceFab 永不冲突；`bottom` 改用 `env(safe-area-inset-bottom)` 计算
- **🎞️ 重要片段视频封面** — Moments / TrashView / TimeCapsule 统一使用 `MediaThumb` 组件，视频自动定位代表帧，右下角显示 ▶ 标识
- **WhatsNew 自动淡出修复** — 改用 keyframe 动画替代失效的 transition，4s 淡出正常工作
- **Tab bar 垂直居中** — shell-wrap 上下 padding 对称
- **照片详情弹窗水平居中** — 打开弹窗时锁定 body scroll 并补偿滚动条宽度

**服务端重构**
- **`utils/` 按领域拆分** — `blob/`、`cosmos/`、`email/`、`auth/` 子目录；全部 35 个 function 文件的 import 路径同步更新

### v1.6.0 — 历史上的今天 · 记忆地图 · 时光胶囊 · 自动故事

- **📅 历史上的今天** — 时间线顶部自动检测往年同月同日的照片，按年份分组显示缩略图卡片
- **🗺️ 记忆地图** — 上传含 GPS EXIF 的照片时自动提取坐标；地图（OpenStreetMap + Leaflet）以圆形照片图标标注拍摄地点
- **💌 时光胶囊** — 将任意照片封存并设置解锁日期；到期前倒计时，到期后自动解锁
- **🎬 自动故事** — 选择文件夹生成全屏幻灯片；支持淡入淡出/滑动/缩放三种过渡效果及 2–10 秒播放间隔
- **GPS 数据管道** — `uploadPhoto` 服务端接受 `gpsLat`/`gpsLon` 查询参数写入 blob 元数据

### v1.5.4 — 体验优化 · What's New 弹窗

- **What's New 弹窗** — 页面加载时若过去 3 天内有新功能，右下角弹出更新卡片，10 秒自动消失，已读记录存 `localStorage`
- **批量删除/清空回收站进度** — 批量删除及「清空回收站」显示实时进度条
- **删除确认弹窗居中** — 通过 `createPortal` 渲染到 `document.body`，始终视口居中
- **文件夹路径刷新持久化** — `FolderView` 从 `localStorage` 惰性初始化 `currentPath`
- **视频缩略图居中裁剪** — `object-fit: cover; object-position: center`，内容居中裁剪不显示边角
- **视频缩略图定位** — `loadedmetadata` 后 seek 到 `min(2, duration × 0.1)` 处

### v1.5.3 — 语音备注（F1）· 视频选择修复

- **F1 语音备注** — 录制、上传、播放、删除附加在照片上的语音备注；存储在内部 `_voice` 文件夹，通过 blob 元数据 `voiceMemoName` 关联；支持 `audio/webm`（Chrome/Android）和 `audio/mp4`（Safari/iOS）
- **视频文件选择修复** — `UploadArea` 和 `FolderView` 的文件输入框 `accept` 属性加入 `video/*`

### v1.5.2 — 视频上传 · 字节级进度 · 隐私提示 · 详情页重设计

- **隐私提示** — 可折叠分享面板在创建链接前显示 🔒 隐私提醒（身份证/银行卡等敏感信息）
- **视频上传** — 服务端接受 mp4/mov/webm/avi/mpeg/3gpp（最大 200 MB）；视频在缩略图卡片和详情弹窗中直接播放
- **字节级上传进度** — `XHR.upload.onprogress` 驱动进度条，显示 X.X / Y.Y MB
- **详情页重设计** — 桌面端照片占 68% 宽；操作按钮收敛为单行胶囊条（⬇ 下载 · ♡ 收藏 · 🔗 分享 · 📁 移动 · 🔍 预览 · 🗑 删除）
