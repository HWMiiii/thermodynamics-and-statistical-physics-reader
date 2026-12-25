# 热力学与统计物理离线阅读器

**ChatGPT和憨味米共同制作**

同样是一摩尔理想气体，初温和末温都是 300 K，体积都扩大到原来的两倍。为什么缓慢推开活塞能做约 1.73 kJ 的功，向真空膨胀却一点功也不做？

这款中文阅读器把推导、图像、互动实验和练习放在同一节里。你可以直接下载示例课，沿着这个问题从热力学读到统计物理。也可以用自己的 Markdown 讲义构建 Windows 和 Android 应用。阅读无需联网、登录或安装 Obsidian。

## 下载与使用

**Windows 便携版已内置 WebView2。** 将 ZIP 完整解压到本地可写的 NTFS 文件夹，打开 `ThermoReader`，双击 **`ThermoReader.exe`**。首次启动即可离线阅读，无需另装 WebView2、浏览器或 Obsidian。请保留同目录的 `runtime` 及其他文件。

| 平台 | 安装包 | 打开方式 |
| --- | --- | --- |
| Windows 10（1903 起）/ 11 x64 | [下载 v1.0.1 ZIP · 306.6 MiB](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/download/v1.0.1/Thermo-Reader-1.0.1-Windows-x64.zip) | 预留约 700 MiB 解压空间。使用[系统自带的 .NET Framework 4.8 或 4.8.1](https://learn.microsoft.com/zh-cn/dotnet/framework/install/versions-and-dependencies)。 |
| Android 8.0 及以上 | [下载 v1.0.0 APK · 142 KiB](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/download/v1.0.1/Thermo-Reader-1.0.0-Android.apk) | 用手机打开 APK，按系统提示安装。需要可用的系统 WebView。 |

[发行说明](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/tag/v1.0.1) · [SHA-256 校验清单](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/download/v1.0.1/SHA256SUMS.txt) · [实测范围和签名信息](docs/verification.md)

从旧版升级时，请先退出阅读器，将新版解压到新目录，阅读记录会沿用原位置。Android 包保持不变，已安装的读者无需更新。

**开源版包含两章三节原创示例课。** 仓库和安装包均不附教材 PDF、扫描页、整套教材配套讲义或个人学习记录。Windows 程序未使用 Authenticode 发布者证书签名。

<p align="center">
  <img src="docs/reader-windows.png" width="66%" alt="Windows 阅读页，包含活塞做功的文字推导和积分公式">
  <img src="docs/lab-android.png" width="29%" alt="Android 离线实验，通过滑块调节体积比和温度">
</p>

## 从一个实验开始

1. 打开 **§1.1 活塞缓慢移动，气体做了多少功？** 点「演示」，把体积比从 2 调到 3。观察等温线下的阴影，再单独调高温度，看看功和熵变哪一个变了。
2. 进入 **§1.2 抽掉隔板，功去了哪里？** 先在「我的作答」里写下判断，再展开参考解答。点公式可以查看和复制 LaTeX。
3. 在「全书搜索」里输入 `式 (2.1.2)`，从分子可用的位置数重新算一遍熵变。也可以搜 `题 1.2`、`自由膨胀` 或节号。

**日常阅读**　支持亮暗主题、字号调整、放大插图、篇内查找、书签、笔记和续读。读完一页不会自动勾选「已掌握」。记录只保存在当前设备，卸载或清除应用数据前请留意备份。Windows 可按 `Ctrl+K` 全书搜索、`Ctrl+F` 篇内查找、`Ctrl+P` 打印。

## 用自己的讲义构建

准备 Python 3.11 或更高版本、Node.js 20 或更高版本和 npm。在仓库根目录运行以下命令。Windows PowerShell 如限制执行脚本，可将 `npm` 写成 `npm.cmd`。

```sh
npm ci --prefix converter --ignore-scripts
python build_site.py
python tests/check_site.py
python -m http.server 8000 --bind 127.0.0.1 --directory site
```

打开 [本机预览](http://127.0.0.1:8000/)，按 `Ctrl+C` 关闭服务。浏览器预览便于检查排版和搜索。关联本地 PDF 与验证签名需要在原生应用里操作。

把 [example](example) 复制到仓库之外，按 [书目示例](example/book.json) 修改课程标题、章节顺序和 `revision`。每节放入 `讲解.md`、`笔记.md` 与 `习题.md`。构建时把课程目录作为参数传入。

```sh
python build_site.py "../my-course"
python tests/check_site.py
```

- [Markdown 写法和索引规则](converter/README.md) 涵盖双链、公式、题号、插图和折叠解答。支持其中列出的 Obsidian 语法。
- 在单节的 `attachments` 数组里逐个列出文件名，文件放在该节的 `附件/` 内。HTML 演示须经过审查并自包含。Python、CSV 和 JSON 作为文本展示。可选的 `pdfPage` 从 1 开始，`printPage` 用于标注印刷页。教材由读者在设备上自行选择。
- [Windows 构建指南](windows/README.md) 使用 WinForms、WebView2 与 Python。 [Android 构建指南](android/README.md) 使用 Java、系统 WebView 和 Android SDK。两端共用 `site/`，成品输出到 `dist/`。
- 请只使用可信且有权分发的材料。构建会读取 `book.json`、课文、所引图片、列出的附件及可选的课程 `LICENSE.md`。首次构建两端时会分别创建密钥。请单独备份各端的 `private/`，不要上传它们、明文中间文件或个人笔记。分发自己的课程时，请调整应用标识及本机数据目录，避免与已有课程冲突。

## 维护与许可

欢迎通过 [Issues](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/issues) 报告排版、搜索和设备兼容问题。请提供操作系统、应用版本、能复现问题的最小示例和预期结果。截图请遮去姓名和私人笔记，无需上传教材或任何密钥。

- 程序、构建工具和技术文档采用 [MIT 许可](LICENSE)。
- 示例课的原创讲义、插图、习题和表格采用 [CC BY-NC 4.0](example/LICENSE.md)。请保留署名，请勿冒名或打包售卖。第三方组件沿用各自许可。使用或再分发前请阅读并同意随包 `licenses` 目录中的微软组件条款。微软组件可能按其设置处理诊断数据，详见[微软隐私声明](https://privacy.microsoft.com/zh-cn/privacystatement)。
- 延伸阅读为 R. K. Pathria、Paul D. Beale 著，方锦清、戴越译的《统计力学》第三版。本项目为独立制作的非官方学习工具。
