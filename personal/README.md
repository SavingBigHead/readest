# Readest Personal

适用于 SavingBigHead/readest 的自用构建，基于官方正式 Release，生成 Windows x64、Linux x64（AppImage / deb / Arch pacman 包）和 Android ARM64 安装包。

## 功能范围

- 保留主题、字体、布局等完整自定义；这些设置在当前上游源码中已可编辑。
- 解锁连接自己的 WebDAV、S3 等云存储，以及自备翻译和 TTS 接口。
- 解锁朗读音频预下载、Audiobookshelf 离线下载和 Nearby BookDrop 配对。
- 保留官方账号身份、真实购买记录和官方云空间额度。使用原账号登录即可尝试访问已有空间；修改版上的实际登录与同步仍需设备验证。
- Readest Voice、官方翻译服务、邮件收书和额外官方空间继续受官方服务器的资格与额度限制。连接自己的服务也需要有效的服务地址和凭据。
- 本补丁没有改变 WebDAV 书籍存储目录，也没有增加“直接复用原有 EPUB 路径”的功能。

普通构建保持上游授权行为；个人构建通过 NEXT_PUBLIC_PERSONAL_EDITION=true 开启本地功能。不会伪造 Pro 身份或将官方云标记为自托管。

## 自动更新流程

工作流：`.github/workflows/personal-release.yml`，名称 **Personal Readest releases**。

仅保留以下三个工作流：

- **Personal Readest releases**：检查官方正式版，验证并构建 Windows、Linux（含 Arch 包）和 Android 个人版。
- **PR checks**：保留代码检查与测试，移除不使用的 Nix 检查任务。
- **CodeQL Advanced**：保留代码安全扫描。

不使用的上游工作流已移至 `.github/disabled-workflows/`，GitHub 不再触发它们：

| 工作流 | 停用原因 |
| --- | --- |
| Nightly Readest | 个人版只跟随正式 Release，无需每日多平台构建和官方 R2 上传 |
| Release Readest | 已由个人版发布流程替代，且依赖官方发布配置 |
| Upload Release Assets to R2 | 不使用官方 Cloudflare R2 发布渠道 |
| Android E2E (CDP) | 不运行独立的每日 Android 模拟器测试 |
| Try Linux AppImage | 个人版流程已生成 Linux 安装包，无需独立的手动测试构建 |
| Build with Nix / Check Nix Dependency Hashes / Update Nix Dependencies | 使用安装包，无需维护 Nix 构建、缓存及依赖更新 |
| Scorecard supply-chain security | 不维护上游项目的治理评分；代码安全扫描由 CodeQL 保留 |
| Docker / Vercel | 不部署 Docker 镜像或 Vercel 网页，之前已停用 |

停用文件保留原内容，以后需要时可将其移回 `.github/workflows/` 并补齐配置。已有运行记录会继续显示在 Actions 历史中。

每 72 小时查询官方最新正式版（以 2026-10-25 08:00 北京时间为基准，每隔三天检查），也可在 Actions 手动运行。GitHub 每日唤醒轻量的时间判断任务，仅到期才查询上游；这样跨月也保持三天间隔。手动运行和代码推送不受定时间隔限制。GitHub 跨仓库 Release 事件不会直接触发 fork，因此新版本被发现会有检查间隔和构建耗时，定时任务也可能受 GitHub 调度延迟影响。

### 先同步主分支，再在临时目录构建

1. 每次到期检查、手动正常运行或相关代码推送时，先确定官方最新正式 Release 的标签和提交。仅重试发布时不执行同步。
2. `sync` 使用官方标签的完整目录树，保留本 fork 的 `.github/` 和 `personal/`，其中 `personal/check-deps.json` 按正式版的 PR 配置自动生成。新增、删除、改名、可执行权限和子模块指针都跟随官方版本。同步提交同时保留原 `main` 和官方发布提交的历史。内容一致时不会重复提交，已有安装包也不会重复构建。
3. 需要构建时，`prepare`、`verify` 和三端构建在各自的临时 `source/` 检出同一个官方提交（含原版发布工作流，用于读取工具链版本），从本次运行的 `personal/` 应用补丁。`main` 上的应用文件始终是原版；直接从 `main` 构建不会自动获得个人功能。每个 Release 的 `_source.tar.gz` 提供含补丁和子模块的构建源码。
4. 验证并构建全部通过后才发布。即使构建失败，已同步的 `main` 仍保留该正式版源码，已发布的安装包不受影响。

长期改动请放在 `.github/` 和 `personal/` 中。若主分支另有应用源码改动、上游版本回退、同步期间 `main` 已前进或分支规则拒绝写入，工作流会停止，不会强推。同步使用仓库自带的 `GITHUB_TOKEN`，无需添加个人令牌。不要用 GitHub 的 **Sync fork** 合并官方开发分支。

更新只跟随正式版本，不跟随 Nightly。修改个人补丁后，将 `personal/revision.json` 中 revision 加一，即可为同一个官方版本生成新的个人版本，例如 `0.12.16-personal.2`。

GitHub Release 的标签在发布时指向当前 `main`。这是构建控制仓库的标签；实际构建的官方源码、补丁及控制脚本以随包提供的 `_source.tar.gz` 和 `build.json` 为准，`controller_sha` 仍记录真正执行构建的提交。这样发布过程中即使 `main` 的工作流配置更新，也无需为历史工作流提交额外提供 Workflows 写入权限。

### 跟随官方编译依赖

- PR 检查：同步时从同一官方提交的 `pull-request.yml` 分别提取 Rust 与 Tauri 的 Ubuntu 依赖，保存到 `personal/check-deps.json`。检查使用本地清单，并核对版本。无需手填包名。
- 个人版：准备阶段从该正式版的 `release.yml` 提取 Linux x64 编译库、AppImage 运行库、CEF CLI 提交和 Android JDK、NDK 版本，记录在 `build.json`。只解析已识别的包名和版本，不执行上游工作流命令。新增平台、安装方式或打包步骤仍需人工审查。
- 测试：已有模拟值按导出名匹配，支持辅助函数迁移和别名。新增简单字面量常量可从本地 TypeScript 文件读取；动态表达式或未知函数仍会报出缺失的导出名。上游单元测试和 lint 仍是构建前置条件。

### 失败后恢复

在 **Actions → Personal Readest releases → Run workflow** 选择 `main`。`publish_run_id` 填运行页面 `/actions/runs/` 后的数字，不是单个 job ID。

| 场景 | `publish_run_id` | `rebuild` |
| --- | --- | --- |
| 正常检查或全部重新构建未发布版本 | 留空 | `none` |
| 三端成功，仅发布失败 | 原运行编号 | `none` |
| 仅一个平台失败 | 原运行编号 | `windows`、`linux` 或 `android` |
| 自动补编所有失败平台，例如仅 Linux 成功 | 原运行编号 | `failed` |

补编会重新运行验证，复用成功平台的安装包及签名。Linux 按整组复用 AppImage、deb 和 Arch 包。选择单个平台时，另外两端必须成功。每次恢复会将复用的制品保存到新运行，并在 `build.json` 记录来源。如果再次失败，优先使用最近一次已完成验证并有成功平台的运行编号。成功补编后若只有发布失败，可用新编号配合 `none` 重试发布。

只接受本仓库 `main` 已结束且通过前置验证的个人版运行。补编必须仍是当前官方正式版、同一官方提交、同一个人修订号，且共享补丁和复用平台相关的个人脚本兼容。制品保留 14 天。若制品缺失或过期、所有平台失败、验证失败或修改了共享补丁，请留空编号正常运行。已公开的 Release 不会被覆盖。旧运行的 **Re-run failed jobs** 仍会使用旧版工作流。

## 首次签名配置

固定密钥保存在仓库外，生成命令：

    node personal/generate-keys.mjs ../.readest-personal-keys

已有密钥时请复用，不要重新生成。生成器会拒绝覆盖现有密钥。
`github-secrets.json` 含私钥和密码，只能保留在本地私密备份中，不可提交到 Git 或 Release。

在本 fork 的 **Settings → Secrets and variables → Actions → Repository secrets** 添加：

| Secret 名称 | 对应值 |
| --- | --- |
| PERSONAL_TAURI_KEY | github-secrets.json 中同名值 |
| PERSONAL_TAURI_PASSWORD | github-secrets.json 中同名值 |
| PERSONAL_ANDROID_KEYSTORE | github-secrets.json 中同名值 |
| PERSONAL_ANDROID_PASSWORD | github-secrets.json 中同名值 |

公钥保存在 `personal/updater.pub`，可以公开；不需要再配置 Repository variable。
若已安装 GitHub CLI 并登录，可一次上传这四项：

    node personal/upload-secrets.mjs ../.readest-personal-keys/github-secrets.json SavingBigHead/readest

随后在 Actions 启用 **Personal Readest releases** 并运行一次。不要为本流程启用上游的 Nightly、商店发布或部署工作流。公开仓库的 GitHub 托管标准构建通常不计费，仍以 GitHub 当时的额度和政策为准。

## 安装与账号

应用名为 **Readest Personal**，Android 包名为 `com.bilingify.readest.personal`，可与官方版分开安装，不能直接覆盖官方签名安装包。桌面构建使用独立标识 `com.bilingify.readest.personal`。首次迁移先在官方版完成同步或导出备份，再在个人版导入或下载书籍。

登录官方账号连接的是原来的官方服务。OAuth 和应用链接会受到应用签名、回调地址和系统默认处理程序影响，修改版尚需实际设备验证；可先使用邮箱密码登录。原版和个人版同时安装时，`readest://` 回调可能需要系统选择应用。

自动生成新安装包不等于设备会静默安装。Android 通常仍需确认安装；桌面更新要通过此 fork 的签名验证。Windows 安装包没有商业代码签名，可能显示发布者未知。

## Arch Linux 安装

Linux 构建会复用同一版 deb 中的原生程序和 CEF，额外生成 `readest-personal-bin-版本-1-x86_64.pkg.tar.zst`。Arch 版本号将 `-personal.` 转为 `.personal.`，例如应用 `0.12.16-personal.2` 对应包版本 `0.12.16.personal.2-1`。

从 Release 下载后，安装和升级都使用：

    sudo pacman -U ./readest-personal-bin-0.12.16.personal.2-1-x86_64.pkg.tar.zst

菜单中启动 **Readest Personal**，或运行 `readest-personal`。程序、菜单和图标使用独立路径，包名为 `readest-personal-bin`；卸载可使用 `sudo pacman -Rns readest-personal-bin`。

此包使用 pacman 管理更新，请下载新版包后再次运行 `pacman -U`，不要使用应用内安装更新功能。目前未提供 pacman 软件源或 AUR 包，因此 `pacman -Syu` 不会自动下载本 fork 的新版。文件选择器需要与你的桌面匹配的 XDG portal 后端；系统朗读可按需安装 `speech-dispatcher`。

CI 在隔离 Arch 容器中实际构建、安装并卸载该包，检查共享库、菜单入口及文件完整性，再将安装包加入 Release 和 SHA256SUMS。这些检查不等于真实桌面中的阅读、账号或同步测试。

## 维护与验证

本地最小回归测试，无需安装应用依赖：

    node --experimental-vm-modules --test personal/tests/*.test.mjs

完整验证在 CI 运行上游单元测试与 lint，再编译三端。主题、真实 WebDAV、原账号空间、语音与翻译端点需要在实际设备上验证，不应仅凭单元测试宣称可用。

上游重构授权函数或构建工具链后，自动化可能失败，需要更新补丁或工作流。GitHub 也可能暂停长期无仓库活动的定时任务，届时需在 Actions 重新启用。密钥丢失会影响已安装版本的后续升级，务必私密备份。

许可证：GNU AGPL-3.0，随安装包公开对应构建源码和许可证；本 fork 不是官方发行版。
