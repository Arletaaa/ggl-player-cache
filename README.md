# <img src="extension/icons/icon48.png" width="36" alt=""> GGL 播放缓存

GGL 播放缓存为 GirigiriLove 提前加载视频分片，减少网络波动引起的播放卡顿。支持 `bg.girigirilove.com` 上公开、未加密的 HLS-TS 点播。

**兼容性** · Chrome 已有用户实测可用。电脑端也可使用 Edge。安卓端安装需要浏览器支持本地导入 CRX 扩展。

[电脑端安装](#电脑端安装) · [移动端安装](#移动端安装) · [使用说明](#使用说明) · [设置](#设置)

## 电脑端安装

打开浏览器扩展管理页，开启**开发者模式**。

| 浏览器 | 地址栏输入 |
| --- | --- |
| Google Chrome | `chrome://extensions/` |
| Microsoft Edge | `edge://extensions/` |

### 方法一：拖入扩展安装包

1. 将 `ggl-player-cache-v0.6.1.zip` 直接拖入扩展管理页，无需解压。
2. 按提示确认安装，检查「GGL 播放缓存」是否已启用。

若浏览器未响应，或文件来自 GitHub 的 **Code → Download ZIP**，请使用方法二。

### 方法二：加载已解压的扩展

1. 将 ZIP 解压到固定目录。
2. 在扩展管理页点击**加载已解压的扩展程序**，按下表选择文件夹。

   | 文件来源 | 应选择的文件夹 |
   | --- | --- |
   | 扩展安装包 `ggl-player-cache-v0.6.1.zip` | 解压后直接包含 `manifest.json` 的目录 |
   | [仓库首页](https://github.com/Arletaaa/ggl-player-cache) 的 **Code → Download ZIP** | `ggl-player-cache-main/extension/` |

3. 点击**选择文件夹**，确认扩展已启用。

安装后请保留所选文件夹。更新时将新版扩展文件覆盖到原目录，在扩展管理页点击**重新加载**。

## 移动端安装

**适用平台** · Android，浏览器需支持本地导入 CRX 文件及扩展运行所需的 API。具体入口因浏览器和版本而异。

[下载 Android 扩展安装包（v0.6.1 · CRX）](releases/ggl-player-cache-android-v0.6.1.crx)

1. **下载安装包**。打开上方链接，选择 **Download raw file**，将文件保存至设备，保留 `.crx` 后缀，无需解压。
2. **导入扩展**。进入浏览器的扩展管理页面，选择本地安装或导入功能，打开 `ggl-player-cache-android-v0.6.1.crx`。
3. **确认授权**。核对扩展名称及网站访问权限，确认安装并启用「GGL 播放缓存」。
4. **验证安装**。在该浏览器中刷新剧集播放页并开始播放。从扩展菜单打开「GGL 播放缓存」，查看缓冲时长和下载进度。

若扩展管理页没有本地导入入口，请确认当前浏览器版本是否支持 CRX 安装。更新时请导入新版安装包。

## 使用说明

安装后刷新已打开的播放页。开始播放时，扩展会自动预取分片。无法解析片源时保留网站原播放器。

- **网页全屏**：点击画面右上角的窗口图标进入或退出。电脑端也可按 Esc 退出。
- **系统全屏**：点击视频底部控制栏的全屏按钮。
- **缓存状态**：从工具栏或扩展菜单打开插件，查看连续缓冲时长、下载速度、缓存进度和大小。达到预取目标后，下载速度可能暂时归零。

## 设置

在扩展弹窗中点击**设置**。调整参数后点击**保存设置**。

| 模式 | 最大并发数 | 提前缓存目标 |
| --- | --- | --- |
| 常规模式（电脑端默认） | 4 路 | 2 分 30 秒 |
| 省流模式（移动端默认） | 2 路 | 30 秒 |

省流模式默认设为「自动」，根据设备、触控特征和网络信息判断。也可手动开启或关闭。暂停播放后停止主动预取，已发出的请求可能继续。

### 缓存清理

| 清理方式 | 行为 |
| --- | --- |
| 每集清理（默认） | 切集、刷新或离开播放页时删除该集缓存。多个标签页播放同一集时，等最后一个离开再清理 |
| 手动清理 | 在设置页删除单集，或在弹窗清空全部缓存 |
| 按容量清理 | 超过所选容量时优先删除最久未使用的剧集，播放中的剧集暂时保留 |

清空缓存时，仍在播放的页面会重新预取。浏览器重启后，扩展会检查并清理标记为「每集清理」的残留缓存。

### 续播与播放器

同一浏览器会话内重新打开同一片源可续播。开头 5 秒及最后 10 秒不记录进度。关闭进度记忆会清除已记录的进度。

如需使用网站原有的播放功能，将播放器切换为「网站原播放器」，保存后刷新播放页。

### 网络与存储保护

下载失败时自动降低并发，连续成功后逐步恢复。遇到 HTTP 429 或 503 时等待后重试。预计写入后浏览器配额余量不足 128 MiB 或写入超出配额时，停止缓存并尝试回到原播放器。浏览器配额与设备实际剩余空间可能不同。

## 打包与发布

在 Windows 项目根目录使用 Node.js 24 和 PowerShell 执行以下命令。安装扩展本身无需 Node.js。

```powershell
npm ci
npm test
npm run package:extension
```

安卓 CRX 打包需要 Windows 上的 Google Chrome。运行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/package-android.ps1`，安装包输出到 `releases/`。首次打包生成的 `extension.pem` 是更新签名私钥，请单独安全备份，勿上传。后续打包须复用此文件。

打包前更新 `extension/manifest.json` 的版本号。验证播放和缓存清理后，在 GitHub **Releases → Draft a new release** 创建对应版本标签，上传 `dist/` 中的扩展 ZIP，填写更新说明并发布。

商店提交参考 [Chrome Web Store](https://developer.chrome.com/docs/webstore/publish) 和 [Microsoft Edge Add-ons](https://learn.microsoft.com/en-us/microsoft-edge/extensions-chromium/publish/publish-extension)。

扩展只申请 girigirilove.com 及其子域名的站点访问权限。播放列表、分片和设置保存在浏览器中。播放器使用 [hls.js](extension/vendor/hls.js.LICENSE)。
