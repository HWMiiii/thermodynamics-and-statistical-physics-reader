# Windows 阅读器

ChatGPT和憨味米共同制作

## 直接阅读

[下载 Windows 便携版 v1.0.1](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/download/v1.0.1/Thermo-Reader-1.0.1-Windows-x64.zip)。把 ZIP 完整解压到自己可写的本地 NTFS 文件夹，进入 `ThermoReader`，双击 `ThermoReader.exe`。请保留 `runtime`、组件和校验文件，不要在压缩包内启动。更新时解压到新目录即可沿用阅读记录。

适用于 Windows 10 1903 起及 Windows 11 x64，使用系统自带的 .NET Framework 4.8 或 4.8.1。固定版 WebView2 157.0.4341.60 x64 已随包提供，应用直接指定这个目录启动，无需另装浏览器或运行时。Windows 10 首次启动时可能为随包 `runtime` 设置应用容器所需的读取与执行权限，应用不会安装系统服务。

## 从源码构建（仅开发者需要）

以下命令在仓库根目录用 PowerShell 运行。先依根目录说明生成 `site/`，再准备 Python 3.11 及以上、Windows PowerShell 5.1、.NET Framework 4.8 的 x64 C# 编译器和 [Microsoft.Web.WebView2 1.0.4314.35](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4314.35) NuGet 包。

准备 [Microsoft WebView2 Fixed Version x64](https://developer.microsoft.com/microsoft-edge/webview2/) 和配套的微软许可。也可以直接复用**已校验的本项目 v1.0.1 解压包**，将其中 `ThermoReader` 目录置于仓库的 `windows/build/` 下，下面两项环境变量指向其中的运行时和许可。请勿将运行时二进制或构建目录提交到源码库。

```powershell
$env:WEBVIEW2_FIXED = (Resolve-Path .\windows\build\ThermoReader\runtime).Path
$env:WEBVIEW2_FIXED_LICENSE = (Resolve-Path .\windows\build\ThermoReader\licenses\WebView2-Runtime-Fixed-Version-License.html).Path
python -m pip install -r .\windows\requirements.txt
nuget install Microsoft.Web.WebView2 -Version 1.0.4314.35 -ExcludeVersion -OutputDirectory .\windows\build\packages
$env:WEBVIEW2_SDK = (Resolve-Path .\windows\build\packages\Microsoft.Web.WebView2).Path
python .\windows\build.py
```

已有 SDK 时，可直接设置 `WEBVIEW2_SDK` 为解压后的包根目录，里面应有 `lib/net462`、`runtimes/win-x64`、`LICENSE.txt` 和 `NOTICE.txt`。未设置该变量时，脚本会检查 NuGet 全局包缓存中的上述版本。构建脚本本身不下载依赖。

输入为 `site/content-manifest.json` 与所列资源。清单含 `revision` 和 `resources` 数组，每项包含 `path`、`bytes`、`sha256`。路径相对站点根目录，使用正斜杠。站点必须含 `index.html`，无需捆绑字体。资源按清单动态计数，单项限制 128 MiB，加密容器上限 1 GiB。程序会拒绝 PDF 扩展名及开头 1024 字节内带 PDF 文件头的资源。请只打包自己有权分发的内容。

输出为 `dist/Thermo-Reader-1.0.1-Windows-x64.zip`。完整解压后双击 `ThermoReader/ThermoReader.exe`。构建时会运行 EXE 的两种校验模式并复核 ZIP。加密打包使用随机初始化向量和随机掩码，每次重建的文件指纹可能不同。

运行时不自动更新。为了避免混入其他文件，构建脚本固定了 257 个运行时文件的路径和散列集合及许可文件摘要。升级组件时从微软取得新版本，核对来源、签名和许可，更新 `build.py`、`src/ReleaseVerifier.cs`、`src/reader-bridge.js` 与版本说明后重新构建和验证。

## 验证与密钥

官方便携版可使用本仓库中的发行公钥运行以下命令。自行构建请替换为自己的公钥。不要只凭未验证压缩包中的公钥判断发行者身份。

```powershell
python .\windows\verify.py .\dist\Thermo-Reader-1.0.1-Windows-x64.zip --public-key .\docs\windows-public-key.txt
```

`verify.py` 验证发行清单、RSA 签名、归档成员、大小及 SHA-256。解压后可在程序目录运行 `Start-Process -FilePath .\ThermoReader.exe -ArgumentList '--verify-content' -WindowStyle Hidden -Wait -PassThru`。退出码 0 表示发行校验、内容验签和全部资源认证解密通过，2 表示失败。仅核对发行文件可改用 `--verify-release`。

首次构建会生成独立的 RSA-3072 签名密钥和两把 256 位内容密钥。将 `windows/private/` 作为敏感资料单独保管并安全备份。请勿发布或提交其中的文件，也不要发布 `windows/build/`。更新相同产品时复用自己的私有材料。内容和发行文件使用 RSA/SHA-256 签名。每项资源分别压缩、以 AES-256-CBC 加密，读取前先验证 HMAC-SHA256，再解密、解压并与清单指纹比对。内嵌内容密钥可以被本机分析取得，无法保证客户端上的内容绝对保密。程序未附 Authenticode 发布者签名。

应用标识为 `org.hwmstudy.thermo.open.win`。阅读进度、笔记与 PDF 引用位于 `%LOCALAPPDATA%\HWM-THERMOReader-Open`，临时浏览器会话单独创建并在退出时清理。不要将个人数据目录加入发行包。
