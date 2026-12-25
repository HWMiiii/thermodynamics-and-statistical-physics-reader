# Android 离线阅读器

ChatGPT和憨味米共同制作

[下载 Android 完整讲义版 APK · 206.8 MiB](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/download/v1.1.0/Thermo-Reader-Full-Android.apk)。安装后直接打开，无需导入讲义或教材。完整讲义版的包名为 `org.hwmstudy.thermo.reader`，详见[验收说明](../docs/verification.md)。

## 从源码构建示例

开发示例的应用包名为 `org.hwmstudy.thermo.opensource`，最低支持 Android 8.0（API 26）。请使用带有可用系统 WebView 的设备。此目录只包含程序和构建工具。内容来自仓库根目录下的 `site/`。

## 构建和复核

先按根目录说明生成站点，安装 Python 3.10 或更高版本、Node.js 18 或更高版本、JDK 17 或 21、Android SDK Platform 35 和 Build Tools 35.0.0。将 `python`、`node` 加入 PATH。脚本使用标准库和 SDK 工具，无需 Gradle。以下 PowerShell 命令在仓库根目录执行，先将示例路径替换为本机安装目录。

```powershell
$env:JAVA_HOME = 'C:\Tools\jdk-21'
$env:ANDROID_HOME = 'C:\Tools\Android\Sdk'
python android/build.py
python android/verify.py
```

脚本也接受 `ANDROID_SDK_ROOT`。如需切换 SDK 版本，设置 `THERMO_PLATFORM` 和 `THERMO_BUILD_TOOLS`，默认值分别为 `android-35` 和 `35.0.0`。其他系统请按本机 shell 语法设置相同的环境变量。

构建会校验 APK 签名、证书、压缩包条目和权限，逐项解密并对比站点文件。全部通过后才更新 `dist/Thermo-Reader-1.0.0-Android.apk`。`verify.py` 可用同一套密钥及站点独立复核成品，结果保存在 `android/build/verified-apk.json`。每次加密都使用新随机数，重建后的 APK 哈希会变化。

## 站点接口

- 入口为 `site/index.html`。在 `site/content-manifest.json` 中用 `revision` 标明修订号，例如 `THERMO-OPEN-1.0.0`。`resources` 数组逐项提供相对路径 `path`、字节数 `bytes` 和小写十六进制 `sha256`。清单自身不列入数组。
- 只打包有权分发的完整站点。脚本拒绝链接、缺失或未登记文件、摘要失配、PDF 扩展名及以 PDF 标志开头的文件。单项明文或密文上限为 96 MiB，签名目录上限为 16 MiB。大文件请拆分，避免移动设备内存不足。
- 可信阅读页放在站点根目录或 `pages/`，文件名使用英文字母、数字、下划线或短横线，扩展名用 `.html`。脚本放在本地独立文件中。演示通过 `<iframe sandbox="allow-scripts" src="../demos/example.html"></iframe>` 载入。演示页的脚本、样式和图片需要自包含。
- 主页面按钮可使用 `data-native-verify`、`data-native-print`、`data-pdf-choose`、`data-pdf-forget` 和 `data-pdf-page="1"`。用户通过系统选择器关联自己的 PDF。页码从 1 开始，范围以所选文件为准。
- 单个附件用 `data-save-path="materials/example.txt"` 和 `data-save-name="example.py"`，仅支持另存为 `.py`、`.csv`、`.json`。程序不会运行附件。

## 密钥和使用边界

首次构建会在 `android/private/` 生成独立的 APK 签名材料、内容签名私钥及 AES 密钥。请限制本机访问并将完整目录加密备份。不要发布 `android/private/` 或 `android/build/`。升级已安装的版本须沿用原 APK 签名密钥，在 `AndroidManifest.xml` 中提高 `versionCode` 并更新 `versionName`。不同构建者使用不同密钥，同一包名的 APK 不能直接互相覆盖。

程序不申请联网权限。启动时校验签名目录与内容清单，访问资源时验证 AES-256-GCM 认证标签和 SHA-256 摘要，点击重新校验可检查全部资源。离线客户端包含解密所需信息，能接触设备或安装包的人仍可能提取内容。不要在站点中放入密码、个人记录或需要保密的数据。系统打印、文件另存和本地阅读记录由用户设备管理。
