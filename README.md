# <img src="extension/icons/icon48.png" width="36" alt=""> GGL 播放缓存

适用于 GirigiriLove 的 Chrome / Edge 扩展，支持 `bg.girigirilove.com` 的公开、未加密 HLS-TS 点播。播放时提前缓存后续分片，默认切集清理。

## 安卓手机安装与使用

[下载安卓扩展 v0.6.1（CRX）](releases/ggl-player-cache-android-v0.6.1.crx) · [狐猴浏览器官网](https://lemurbrowser.com/app/)

这是浏览器扩展，无需安装 APK。以支持本地 CRX 导入的安卓狐猴浏览器为例，尚未做真机播放测试。安卓版 Chrome 和 iPhone Safari 无法直接安装这个文件。

1. 在手机上登录有仓库访问权限的 GitHub 账号，打开上方下载链接，点下载图标或 **Download raw file**。也可以从电脑把 CRX 传到手机的「下载」文件夹。保持 `.crx` 后缀，不用解压。
2. 打开狐猴浏览器，在菜单里找到扩展管理，选择从本地安装或导入扩展。不同版本的入口名称可能不同。
3. 选择 `ggl-player-cache-android-v0.6.1.crx`，核对名称和网站权限后确认安装。回到扩展列表，确认「GGL 播放缓存」已启用。
4. 用**同一个浏览器**打开 `https://bg.girigirilove.com/`，进入剧集播放页，刷新并点播放。打开浏览器扩展菜单，点「GGL 播放缓存」查看缓冲时长和下载进度。
5. 点击视频右上角的窗口按钮进入或退出网页全屏。在扩展设置里可调整省流模式，移动端默认最多 2 路、提前缓存 30 秒。默认切集清理。

**安装后没有缓存进度？** 检查是否允许访问目标网站、播放器是否设为「缓存播放」。手机页面结构可能不同，可尝试切换浏览器的「桌面版网站」再刷新。若浏览器没有本地扩展导入入口，请先确认是否支持 CRX。手动安装的版本需自行导入更新包。

## 电脑安装

### 方法一：直接拖入 ZIP（最简单）

1. 准备好插件安装包，例如 `ggl-player-cache-v0.6.1.zip`。**不用解压**。如果你下载的是 GitHub 首页 **Code → Download ZIP** 得到的源码包，请直接看方法二。
2. 在地址栏输入 `chrome://extensions/`（Chrome）或 `edge://extensions/`（Edge），按回车，打开**开发者模式**。
3. 从电脑的下载文件夹里，把 ZIP 文件拖到扩展管理页面中间，松开鼠标。如有提示，按提示确认。
4. 页面出现「GGL 播放缓存」并且开关已打开，就装好了。刷新视频播放页即可使用。

如果拖入后没有反应、浏览器开始下载文件或提示找不到清单，请改用方法二。

### 方法二：解压后选择文件夹

1. 把 ZIP 解压到一个准备长期保留的位置。
2. 打开上面的扩展管理页，开启**开发者模式**，点击**加载已解压的扩展程序**（Edge 中可能显示为**加载解压缩的扩展**）。
3. 根据下载的文件选择对应文件夹。

   | 下载的 ZIP | 解压后选哪个文件夹 |
   | --- | --- |
   | 插件安装包 `ggl-player-cache-v0.6.1.zip` | 解压后直接能看到 `manifest.json` 的文件夹 |
   | [GitHub 仓库](https://github.com/Arletaaa/ggl-player-cache) 首页 **Code → Download ZIP** 下载的源码包 | 打开 `ggl-player-cache-main`，选择里面的 `extension` 文件夹 |

4. 点击**选择文件夹**，刷新视频播放页。

`manifest.json` 是浏览器识别插件的清单。只要打开文件夹就能看到它，说明选对了位置。选整个文件夹即可，无需打开或修改这个文件。

用方法二安装后，浏览器会从这个文件夹读取插件，请保留它。更新时用新版文件覆盖原目录，在扩展管理页点击**重新加载**，再刷新视频播放页。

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

### 省流与续播

- 省流模式默认根据移动设备、触控特征和浏览器提供的网络信息判断，也可手动开启。开启后最多同时下载 2 个分片，预取目标不超过 30 秒。移动端需要浏览器支持安装此扩展及相关 API，尚未在手机上验证。
- 暂停后停止主动预取，已发出的请求可能继续。下载失败时降低并发，连续成功后逐步恢复。遇到 HTTP 429 或 503 时等待后重试。
- 同一浏览器会话内重新打开同一片源可续播。开头 5 秒及最后 10 秒不记忆。关闭进度记忆会清除已记进度。切换「网站原播放器」后刷新页面即可停用接管。
- 浏览器重新启动后，扩展首次运行会检查新版标记为每集清理的残留缓存。预计写入后浏览器配额余量不足 128 MiB 或写入超出配额时，停止缓存并尝试回到原播放器。配额估算不代表实际磁盘空间。

升级会保留已保存的清理设置。旧缓存可在设置页删除。清空时仍在播放的页面会重新预取。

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
