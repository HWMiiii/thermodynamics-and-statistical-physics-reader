# Windows 阅读器

ChatGPT和憨味米共同制作

Windows 10 / 11 x64 客户端使用 WinForms、.NET Framework 4.8 和已安装的 Microsoft Edge WebView2 Evergreen Runtime。便携包中只带 WebView2 SDK 的托管组件和 x64 加载器。设备缺少运行时时，可在另一台设备上取得 [Microsoft WebView2 Evergreen 独立安装程序](https://developer.microsoft.com/microsoft-edge/webview2/)，安装 x64 版后再启动。

## 构建

以下命令在仓库根目录用 PowerShell 运行。先依根目录说明生成 `site/`，再准备 Python 3.11 及以上、Windows PowerShell 5.1、.NET Framework 4.8 的 x64 C# 编译器和 [Microsoft.Web.WebView2 1.0.4314.35](https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.4314.35) NuGet 包。

```powershell
python -m pip install -r .\windows\requirements.txt
nuget install Microsoft.Web.WebView2 -Version 1.0.4314.35 -ExcludeVersion -OutputDirectory .\windows\build\packages
$env:WEBVIEW2_SDK = (Resolve-Path .\windows\build\packages\Microsoft.Web.WebView2).Path
python .\windows\build.py
```

已有 SDK 时，可直接设置 `WEBVIEW2_SDK` 为解压后的包根目录，里面应有 `lib/net462`、`runtimes/win-x64`、`LICENSE.txt` 和 `NOTICE.txt`。未设置该变量时，脚本会检查 NuGet 全局包缓存中的上述版本。构建脚本本身不下载依赖。

输入为 `site/content-manifest.json` 与所列资源。清单含 `revision` 和 `resources` 数组，每项包含 `path`、`bytes`、`sha256`。路径相对站点根目录，使用正斜杠。站点必须含 `index.html`，无需捆绑字体。资源按清单动态计数，单项限制 128 MiB，加密容器上限 1 GiB。程序会拒绝 PDF 扩展名及开头 1024 字节内带 PDF 文件头的资源。请只打包自己有权分发的内容。

输出为 `dist/Thermo-Reader-1.0.0-Windows-x64.zip`。完整解压后双击 `ThermoReader/ThermoReader.exe`。构建时会运行 EXE 的两种校验模式并复核 ZIP。加密打包使用随机初始化向量和随机掩码，每次重建的文件指纹可能不同。

## 验证与密钥

将可信发行方单独提供的公钥保存到本地，再运行以下命令。不要只凭未验证压缩包中的公钥判断发行者身份。

```powershell
python .\windows\verify.py .\dist\Thermo-Reader-1.0.0-Windows-x64.zip --public-key .\trusted-public.pem
```

`verify.py` 验证发行清单、RSA 签名、归档成员、大小及 SHA-256。解压后可在程序目录运行 `Start-Process -FilePath .\ThermoReader.exe -ArgumentList '--verify-content' -WindowStyle Hidden -Wait -PassThru`。退出码 0 表示发行校验、内容验签和全部资源认证解密通过，2 表示失败。仅核对发行文件可改用 `--verify-release`。

首次构建会生成独立的 RSA-3072 签名密钥和两把 256 位内容密钥。将 `windows/private/` 作为敏感资料单独保管并安全备份。请勿发布或提交其中的文件，也不要发布 `windows/build/`。更新相同产品时复用自己的私有材料。内容和发行文件使用 RSA/SHA-256 签名。每项资源分别压缩、以 AES-256-CBC 加密，读取前先验证 HMAC-SHA256，再解密、解压并与清单指纹比对。内嵌内容密钥可以被本机分析取得，无法保证客户端上的内容绝对保密。程序未附 Authenticode 发布者签名。

应用标识为 `org.hwmstudy.thermo.open.win`。阅读进度、笔记与 PDF 引用位于 `%LOCALAPPDATA%\HWM-THERMOReader-Open`，临时浏览器会话单独创建并在退出时清理。不要将个人数据目录加入发行包。
