# 完整讲义版验收与校验

ChatGPT和憨味米共同制作

[GitHub v1.1.0 完整讲义版](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/tag/v1.1.0) 沿用双端已经验收的正式程序。两端应用版本均为 1.0.0，课程修订号为 `THERMO-20261225-cd5634f13d-v1`，与早期三节示例版分开存储。

## 核对下载

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| Thermo-Reader-Full-Windows-x64.zip | 539448597 | `f3c08c4287add2bbf07478806cacc7363b4153732da6a57f98edceb364da1d2a` |
| Thermo-Reader-Full-Android.apk | 216819799 | `fa91b0906cbb390ad3f9ae4e9ddb03d5a82e2468e81c6a6fcef363da36bf21aa` |

在下载目录用 PowerShell 运行 `Get-FileHash .\Thermo-Reader-Full-*`，与上表或[校验清单](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/download/v1.1.0/SHA256SUMS.txt)核对。两端都支持在「关于」页重新校验内容。

## 讲义范围

- 源库 540 份 Markdown 全部纳入，包含 122 个整节入口、366 个讲解、笔记与习题单元，以及 52 个辅助页面。加上题号索引后，175 个内容页均可从首页通过站内链接到达。辅助页面和单元已编入阅读器，无需读者另行导入。
- 16 章共 113 节，另有附录 A–I。350 道章末题对应 422 个题目、分问和回看位置。包含 1,649 张插图、72 个演示入口及 23 份教学附件。72 个演示中 6 个来自原讲义，66 个为根据讲义复算的补充实验。
- 两个程序使用同一份 2,076 项资源清单。连同清单自身，2,077 项内容均核对过长度和散列。共用清单的 SHA-256 为 `80c12f77b4461938ff730b80fc4fc970e9bcd7be5c7f76bd6e3e6c8131f3685e`。
- 两端不附教材 PDF。讲义保留教材相关的插图、公式、题意、引用与页码。未选择 PDF 时仍可阅读全文。配套教材由读者自行准备。

## Windows

ZIP 内的 276 个文件已逐项与原验收目录比对。固定版 WebView2 157.0.4341.60 x64 的 257 个文件均随包提供。解压后进入「热力学与统计物理阅读器」文件夹，双击「热力学与统计物理阅读器.exe」。如需命令行复核，可在这个目录下运行以下命令，两项退出码均应为 0。

```powershell
Start-Process -FilePath .\热力学与统计物理阅读器.exe -ArgumentList '--verify-release' -WindowStyle Hidden -Wait -PassThru
Start-Process -FilePath .\热力学与统计物理阅读器.exe -ArgumentList '--verify-content' -WindowStyle Hidden -Wait -PassThru
```

启动程序 SHA-256 为 `dfb57cdba21fcc285e6577986b807ba96934d5e1ad0d414dfbce6d087dc46a04`。版本清单和讲义的签名均已验证。Windows 未使用 Authenticode 发布者证书。正式版已在 Windows 10 22H2 x64 的中文及空格路径实测，涵盖跨章、附录末尾、中文及式号搜索、演示、笔记和作答恢复、PDF 回查、打印预览与退出清理。

## Android

包名为 `org.hwmstudy.thermo.reader`，versionCode 为 1。APK v2 和 v3 签名通过，安装证书的 SHA-256 为 `dcb7000a0c0e723cf90623f3dad8e9257d28e8e94be4dbb47c2f8b59e8a97f9e`。安装清单未请求网络权限。

在 Android 8.0 和 15 模拟器上用飞行模式实测安装、冷启动、章节与附录、公式、搜索、答题、演示、横竖屏切换和重新校验。未实测实体手机、Windows 11 或实体打印机。完整性核对和自动化界面检查不代表逐题人工审校。
