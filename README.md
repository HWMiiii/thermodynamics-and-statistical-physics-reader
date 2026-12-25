# 热力学与统计物理离线阅读器

**ChatGPT和憨味米共同制作**

从第一章的宏观态与微观态，一直读到附录 I。完整版收录 **16 章 113 节、9 篇附录和 350 道章末题**。每节把讲解、复习笔记和习题放在一起，推导中可以点开公式，做完题再展开解答。Windows 和 Android 都能离线阅读，无需登录或安装 Obsidian。

## 下载完整版（Windows 和 Android）

| 平台 | 完整版下载 | 打开方式 |
| --- | --- | --- |
| Windows 10（1903 起）/ 11 x64 | [便携 ZIP · 514.5 MiB](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/download/v1.1.0/Thermo-Reader-Full-Windows-x64.zip) | 完整解压到本地可写的 NTFS 文件夹，双击 **热力学与统计物理阅读器.exe**。已内置 WebView2。 |
| Android 8.0 及以上 | [签名 APK · 206.8 MiB](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/download/v1.1.0/Thermo-Reader-Full-Android.apk) | 将 APK 传到手机，用系统安装器打开，安装后点图标直接阅读。请保留系统 WebView。 |

[完整版发行页](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/tag/v1.1.0) · [下载 SHA-256 校验清单](https://github.com/HWMiiii/thermodynamics-and-statistical-physics-reader/releases/download/v1.1.0/SHA256SUMS.txt) · [内容覆盖、实测与签名](docs/verification.md)

**认准文件名里的 Full。** 两端都已内置完整讲义和搜索索引，无需导入其他文件。Windows 解压后约占 887 MiB，需要保留 `runtime` 文件夹及其他文件。使用系统自带的 .NET Framework 4.8 或 4.8.1，无需安装浏览器或另下 WebView2。Windows 程序未使用 Authenticode 发布者证书签名。

v1.1.0 是 GitHub 完整讲义的发行标签。两端程序内显示 1.0.0，属于完整讲义版自己的版本序列。上表两个下载都是完整版。曾安装早期示例版的读者请另行下载，原示例版的阅读记录不会自动转入完整版。

<p align="center">
  <img src="docs/full-windows.png" width="71%" alt="Windows 完整版第一节，宏观态和微观态">
  <img src="docs/full-android.png" width="26%" alt="Android 完整版首页，16 章、113 节和 9 篇附录">
</p>

## 怎么读

- **从头自学**　点「开始阅读」进入 §1.1。首页的「全部展开」可浏览全部 122 个整节入口。章节导读、习题归属和学习进度可以从本章目录打开。
- **按题复习**　试着搜 `题 8.22`、`式 (1.3.2)` 或 `玻色–爱因斯坦凝聚`。点搜索结果跳到原段，点公式查看、复制 LaTeX，点插图放大。在「我的作答」里写下思路后再展开解答。
- **做实验**　72 个演示入口和 23 份教学附件随讲义提供。进入第八章可以拖动参数观察数值变化。教学附件支持预览和单独另存。
- **续读与记录**　书签、笔记、作答和阅读位置保存在当前设备，掌握状态由读者自己勾选。两个设备不自动同步，卸载或清除应用数据前请注意备份。Windows 快捷键有 `Ctrl+K` 全书搜索、`Ctrl+F` 篇内查找和 `Ctrl+P` 打印。

## 关于教材

讲义按 R. K. Pathria、Paul D. Beale 著，方锦清、戴越译的《统计力学》第三版编排。**两个下载包均不附原书 PDF**。讲义中的插图、公式、题意、解答和页码已保留。只有回查原书时才需要在「我的教材 PDF」选择自己持有的文件，扫描版本不同可能导致页码偏移。

本项目是非官方学习讲义，免费学习使用，请保留署名，请勿冒名或打包售卖。原著、原图与第三方组件的权利归各自权利人。

## 开发者使用

仓库提供阅读器源码、构建工具和三节可编辑的演示课程。GitHub 自动生成的 Source code 压缩包用于开发。想直接读完整讲义，请使用上方两个 **Full** 下载链接。完整课程以加密应用形式提供，未在 Git 源码树中发布原始笔记库或签名私钥。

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
- `example/` 目录中的原创示例讲义采用 [CC BY-NC 4.0](example/LICENSE.md)。完整讲义与其中引用的教材资料不适用源码的 MIT 许可。
- 第三方组件沿用各自许可。使用或再分发前请阅读并遵守随包「许可与说明」中的微软组件条款。微软组件可能按其设置处理诊断数据，详见[微软隐私声明](https://privacy.microsoft.com/zh-cn/privacystatement)。
