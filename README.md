# 缓存放映室

Chrome / Edge 扩展，适用于 `bg.girigirilove.com` 的公开、未加密 HLS-TS 点播。播放时提前缓存后续分片，默认切集清理。

## 安装

1. 在仓库首页选择 **Code → Download ZIP**，解压到固定目录。
2. 打开 `chrome://extensions/` 或 `edge://extensions/`，开启**开发者模式**。
3. 点击**加载已解压的扩展程序**，选择项目中的 `extension` 文件夹。如果下载的是单独打包的扩展 ZIP，解压后直接选择含 `manifest.json` 的目录。
4. 刷新播放页。在工具栏的扩展菜单中固定「缓存放映室」，方便查看进度。

更新时将新文件放回原目录，在扩展管理页点**重新加载**，再刷新播放页。

## 播放

打开剧集后使用浏览器自带的播放控件。无法解析片源时保留原播放器。

- **网页全屏**：将鼠标移入画面，点击右上角的窗口图标。再点一次或按 Esc 退出。
- **系统全屏**：点击视频底部控制栏的全屏按钮。
- **缓存状态**：点击工具栏图标查看连续缓冲时长、下载速度、缓存进度和大小。达到预取目标后，下载速度可能暂时归零。

## 设置

打开扩展弹窗，点击**设置**。默认同时下载 4 个分片，提前缓存 2 分 30 秒。

| 清理方式 | 行为 |
| --- | --- |
| 每集清理（默认） | 切集、刷新或离开播放页时删除该集缓存。多个标签页播放同一集时，等最后一个离开再清理 |
| 手动清理 | 在设置页删除单集，或在弹窗清空全部缓存 |
| 按容量清理 | 超过所选容量时优先删除最久未使用的剧集，播放中的剧集暂时保留 |

升级会保留已保存的清理设置。旧缓存可在设置页删除。清空时仍在播放的页面会重新预取。

## 打包与发布

在 Windows 项目根目录使用 Node.js 24 和 PowerShell 执行以下命令。安装扩展本身无需 Node.js。

```powershell
npm ci
npm test
npm run package:extension
```

打包前更新 `extension/manifest.json` 的版本号。验证播放和缓存清理后，在 GitHub **Releases → Draft a new release** 创建对应版本标签，上传 `dist/` 中的扩展 ZIP，填写更新说明并发布。

商店提交参考 [Chrome Web Store](https://developer.chrome.com/docs/webstore/publish) 和 [Microsoft Edge Add-ons](https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/publish/publish-extension)。

扩展只申请 girigirilove.com 及其子域名的站点访问权限。播放列表、分片和设置保存在浏览器中。播放器使用 [hls.js](extension/vendor/hls.js.LICENSE)。
