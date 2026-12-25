# Windows v1.0.1 与 Android v1.0.0 开源示例版验收

ChatGPT和憨味米共同制作

本次构建使用两章三节示例，含 9 份 Markdown 文件、45 处公式、3 道带折叠解答的习题、1 张图、1 个交互演示和 1 个 CSV 附件。

## 校验下载

从 [发行页](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/tag/v1.0.1) 下载对应文件。可在下载目录用 PowerShell 运行 `Get-FileHash .\Thermo-Reader-1.0.0-*`，核对以下 SHA-256。

| 文件 | 字节数 | SHA-256 |
| --- | ---: | --- |
| Thermo-Reader-1.0.1-Windows-x64.zip | 321507592 | `833d3cd60eeb9f43cf7f33d1e4cbea00d3b93b64084dd323d23eff89f3c21f9c` |
| Thermo-Reader-1.0.0-Android.apk | 145375 | `3ba6184e6cb751d170331e894856edbfdd5972737e30c130f65f907898d7f54f` |

两端共享的内容清单修订号为 `THERMO-OPEN-1.0.0`，SHA-256 为 `3f281d816c6ee75e95937911e5ee6f48aac36f99a9bc09f7dfb7601621deb4db`。独立目录重建得到了相同的内容清单。构建会使用随机数，独立构建者也会生成自己的密钥，因此安装包散列值会改变。

### Windows

从可信版本的源码目录用以下命令验证 ZIP 和[发行公钥](windows-public-key.txt)是否匹配。请先安装 [Python 依赖](../windows/requirements.txt)。

```powershell
python windows/verify.py dist/Thermo-Reader-1.0.1-Windows-x64.zip --public-key docs/windows-public-key.txt
```

程序内的发行文件验签与内容校验均已通过。没有 Authenticode 发布者签名。实测从中文和空格路径完整解压启动，验证了署名、跨节前后导航、中文搜索、公式原文、调整演示参数与退出时的临时会话清理。ZIP 共 278 项文件，其中包含 257 项固定版 WebView2 157.0.4341.60 x64 运行时文件，运行时文件纳入发行清单和签名校验。Windows 10 实测确认阅读器启动的子进程为解压目录内的 `ThermoReader/runtime/msedgewebview2.exe`，版本为 157.0.4341.60。两项应用容器读取及执行权限验证通过。

### Android

APK 使用 v2 和 v3 签名，签名证书 SHA-256 为 `10f974a3cd50928780a5e77ac56e3c938581f56a642e306afb263acb2f56dbba`。安装包不申请网络权限。构建后复核了内容签名，并逐项比对 26 个资源及内容清单。

在 Android 15（API 35）模拟器上开启飞行模式，验证了离线启动、中文搜索、公式原文、图表下标、温度与体积比滑块和应用内 27 项校验。本次开源版未在实体手机或全部支持的系统版本上实测。

### 范围

在桌面和窄屏浏览器预览中另测了书签、笔记、作答保存、习题折叠、主题、篇内查找和跨节定位。浏览器测试只覆盖共享阅读界面。本次未验证实体打印和用户自备 PDF 的具体版本。

本地封装可校验资源是否与发行时一致。应用在离线设备上要能读取内容，请勿将其用作保密资料的存储或分发系统。
