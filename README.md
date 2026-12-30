# 缓存放映室 · Buffer Room

适用于桌面版 Chrome 和 Edge 的视频预取扩展。打开 `bg.girigirilove.com` 的受支持播放页后，扩展会提前下载播放位置附近的 HLS 分片，缓解网络波动引起的卡顿。无需安装 Node.js 或运行本地服务。

**当前版本 v0.3.0** · [安装](#安装扩展) · [使用](#开始播放) · [发布](#发布新版本) · [本地网页版](docs/LOCAL.md)

## 安装扩展

### 1. 下载并解压

- **从 [Releases](https://github.com/Arletaaa/buffer-room/releases) 下载**。如果已有发布版本，选择 Assets 里的 `buffer-room-extension-v版本号.zip`，解压到一个固定目录。
- **从源码安装**。仓库首页点击 **Code → Download ZIP**，解压后打开项目里的 `extension` 文件夹。也可以直接使用 Git 克隆的项目。
- **确认目录**。选中的文件夹里应直接看到 `manifest.json`、`background.js` 和 `icons`。保留这个目录，移动或删除会影响加载。

### 2. 加载到浏览器

推荐使用最新桌面版浏览器，扩展声明的最低 Chromium 版本为 116。

| 浏览器 | 复制到地址栏 | 开启开发者模式后点击 |
| --- | --- | --- |
| Chrome | `chrome://extensions/` | 加载已解压的扩展程序 |
| Edge | `edge://extensions/` | 加载解压缩的扩展 |

选择上一步确认的文件夹。在工具栏的扩展菜单中固定「缓存放映室」，刷新之前已打开的播放页。

## 开始播放

1. 进入 `https://bg.girigirilove.com/play…` 形式的剧集播放页。首页和搜索页不会启动预取。
2. 等待播放器出现「点击开演」，点击播放。无需等待整集缓存完毕。
3. 点击「收起面板」扩大视频区域。点击「展开面板」查看下载速度、分片和卡顿次数。
4. 点击工具栏图标查看进度。**可连续播放**表示当前位置之后连续缓存的时长，**缓存进度**表示整集已缓存的分片比例。达到预取目标后，速度暂时降到零属正常现象。

## 缓存管理与设置

点击扩展图标底部的 **缓存管理与设置**，调整参数后点击 **保存设置**。

| 设置 | 默认值 | 调整建议 |
| --- | --- | --- |
| 同时下载 | 4 路 | 可选 1、2、4、6、8 路。频繁请求失败时可先降至 2 路 |
| 提前缓存 | 2 分 30 秒 | 可选 30 秒至 10 分钟。网络偶尔中断时可试 5 分钟 |
| 自动清理 | 关闭 | 可设 1、2、5、10、20 GB，先清理最久未用的剧集 |

容量是清理目标，正在使用的剧集可暂时超出目标。要删除单集，先关闭该集播放页面，再刷新缓存列表并点击「删除」。弹窗中的「清空本机缓存」需要二次确认，仍然打开的播放页可能重新预取。

## 更新与排查

- **手动更新**。将新版本解压到原来的扩展目录，确认没有多套一层文件夹。在扩展管理页点「重新加载」，再刷新播放页。手动加载的版本需要自行更新。
- **找不到清单**。确认已解压并选中直接包含 `manifest.json` 的目录。
- **没有接管播放器**。检查扩展是否启用、是否允许访问目标网站，并确认网络能连接片源。仅支持公开、未加密的 HLS-TS 点播，不支持直播、DRM 或需要授权的流。
- **播放失败**。可在错误提示中重试或切换回原播放器。预取无法提高源站带宽。
- **数据与权限**。扩展向站点请求播放列表和分片，将片源地址、标题、分片和偏好保存在本机。请仅用于有权访问和缓存的内容。详见[扩展说明](docs/EXTENSION.md)。

## 发布新版本

### 打包与 GitHub 下载

1. 修改 `extension/manifest.json` 的 `version`，同步更新本文版本号。在 Windows 项目根目录使用 Node.js 24 和 PowerShell 执行以下命令。

   ```powershell
   npm ci
   npm test
   npm run package:extension
   ```

2. 检查 `dist/` 生成的 ZIP，根目录应直接包含 `manifest.json`。在 Chrome 和 Edge 中分别试用播放、拖动、切集、设置保存和缓存删除。
3. 将代码提交并推送至 GitHub。在仓库的 **Releases → Draft a new release** 创建与版本对应的标签，例如 `v0.3.0`，选择对应提交，填写更新说明，上传扩展 ZIP。
4. 核对仓库可见性后点击 **Publish release**。私有仓库的下载需要访问权限。GitHub 自动生成的源码压缩包包含整个项目，与扩展安装包目录结构不同。参阅 [GitHub 发布指南](https://docs.github.com/en/repositories/releasing-projects-on-github/managing-releases-in-a-repository)。

### 浏览器商店

准备扩展 ZIP、图标、实际界面截图、功能介绍、权限用途、隐私说明和审核测试步骤。提交前确认内容使用权及商店政策，分别完成审核。

- [Chrome Web Store 发布指南](https://developer.chrome.com/docs/webstore/publish) · 注册开发者，在开发者控制台新建项目，上传 ZIP，填写商店详情、隐私及分发信息，提交审核。
- [Microsoft Edge Add-ons 发布指南](https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/publish/publish-extension) · 在 Partner Center 注册扩展开发者，创建扩展，上传 ZIP，填写可用范围、属性、商店详情及测试说明，提交认证。

GitHub 发布与两家商店的审核相互独立。仓库包含 hls.js，许可文件随扩展一起打包，见 [hls.js LICENSE](extension/vendor/hls.js.LICENSE)。
