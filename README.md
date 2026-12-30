# Antigravity Multi-Window

给 Windows 上的 Antigravity 独立客户端增加对话弹出窗口。把一个项目的空白对话放到副屏，或者把已有对话单独打开，同时留在主窗口处理手头的任务。

## 怎么用

| 右键位置 | 菜单命令 | 打开的内容 |
| --- | --- | --- |
| 左侧项目名称 | **在 Antigravity 新窗口中新建对话** | 该项目的空白输入区，输入并发送后才开始对话 |
| 左侧已有对话 | **在 Antigravity 新窗口中打开** | 选中的已有对话 |
| 连接了第二块显示器 | **在另一块显示器中打开** | 对应项目或对话，窗口放到另一块显示器 |
| 对话中的本地文件链接 | **打开文件** | 在已修补的星夜美化插件下，调用 Windows 为该文件类型设置的默认应用 |

新命令追加进已有菜单，原有操作仍可照常使用。新窗口由 Antigravity 自身创建，沿用当前客户端的登录状态和项目。

## 兼容性

- Windows 上的 **Antigravity 2.38.0、2.40.0 和 2.43.1 独立客户端**。
- Node.js 22 或更新版本，以及 PowerShell。
- 自动修补仅支持 `auto-compatibility.json` 中登记的原包，目前包含 2.40.0 和 2.43.1。2.38.0 可以使用下文的手工构建方式。
- 无法保证未来所有版本兼容。同一个版本号也可能对应不同的原包。新版本或不同原包必须先核验 SHA-256、窗口注册点、预加载接口及实际开窗行为，再登记到兼容表。

## 快速开始

在 PowerShell 中克隆仓库。已有本地仓库时，直接进入仓库目录。

```powershell
git clone https://github.com/ITer99/antigravity-multi-window.git
cd antigravity-multi-window
```

### 自动修补

脚本会等 Antigravity 和托盘进程自然退出，再检查版本、原包和补丁。看到安装成功或已安装的提示后，照常打开 Antigravity，在侧栏会话上用右键菜单验证开窗。

```powershell
# 检查并修补一次，完成后退出
.\auto-patch.ps1

# 在当前 PowerShell 窗口持续检查，按 Ctrl+C 停止
.\auto-patch.ps1 -Watch

# 自定义 Antigravity 安装目录
.\auto-patch.ps1 -Watch -AppDirectory 'D:\Apps\Antigravity'
```

`-Watch` 由你从前台启动，默认每 5 秒检查一次，可用 `-PollSeconds` 调整。它没有自启项、服务或计划任务。检测到已验证的原包时，脚本从该原包重新构建。检测到当前补丁已安装且备份校验通过时，直接保留。遇到未知版本、未知原包、关键锚点不匹配或校验失败时，脚本会输出原因并停止。

安装前先把原包备份到客户端的 `resources\app.asar.multi-window-<原包 SHA-256 前 12 位>.bak`，并校验完整 SHA-256。正式归档以同目录文件原子替换。如果替换后的校验失败，脚本尝试恢复并校验替换前的归档，然后报错停止。如果无法验证回滚结果，错误信息会给出保留的恢复副本位置。

#### 文件右键菜单

自动修补会同时检查 `%USERPROFILE%\.gemini\config\plugins\antigravity-custom-wallpaper` 下的星夜美化插件。使用其他插件目录时，用 `-PluginsDirectory` 指定包含该插件的父目录。未安装星夜美化时，自动修补只检查多窗口补丁。

已验证的星夜美化 **1.2.2** 文件由 `file-open-profile.json` 登记。对话文件菜单由 Context Viewer 显示时，修复会在同一层菜单补回「打开文件」，另外两项仍由 Context Viewer 处理。只要前台监测仍在运行，插件单独被覆盖也会在客户端自然退出后检查，无须等 `app.asar` 发生变化。插件版本、文件哈希或锚点与兼容表不符时会提示并停止。未来版本需要单独核验。

插件源文件的 SHA-256 备份保存在仓库的 `build/file-open-backups/`。安装按文件原子替换，插件文件的替换或校验失败时会回滚本次已替换的插件文件。「打开文件」用于本地文档等普通文件，可执行文件、脚本和快捷方式仍可通过「在资源管理器中显示」定位。

#### 还原客户端原包

先按 Ctrl+C 结束正在运行的 `-Watch`，再执行以下命令。还原也会等待客户端自然退出，只接受当前构建和已验证的原包备份。此命令还原 `app.asar`。插件文件的备份、校验和失败回滚由文件菜单修补流程管理。手工安装的旧补丁可以用它原来的构建清单按下文卸载。

```powershell
.\auto-patch.ps1 -Restore
```

### 手动构建和安装

构建需要本机已安装 Antigravity，并且默认从原版 `app.asar` 读取。已有补丁时，可将经过校验的原包备份作为构建输入。

```powershell
node stage.cjs
```

完全退出 Antigravity，再运行安装脚本。脚本会检查已安装归档和候选包的 SHA-256，在客户端的 `resources` 目录备份原包。完成后，从平时的入口重新打开 Antigravity。

```powershell
.\install.ps1
```

自定义安装目录时，构建和安装需要指向同一份客户端。

```powershell
node stage.cjs 'D:\Apps\Antigravity\resources\app.asar'
.\install.ps1 -AppDirectory "D:\Apps\Antigravity"
```

### 卸载手动安装的补丁

保留安装时使用的 `build/manifest.json`。完全退出 Antigravity 后，恢复原包并重新打开客户端：

```powershell
.\install.ps1 -Restore
```

如果安装时指定过 `-AppDirectory`，卸载时也指定相同目录。安装脚本仅恢复与这次构建相符的归档，宿主更新后会拒绝覆盖新版文件。

## 测试

在仓库目录运行 `node --test` 或 `npm.cmd test`。Windows 集成测试在临时目录构造模拟客户端和插件，覆盖初次安装、更新、插件单独被覆盖、重复运行、拒绝不兼容、备份校验、失败回滚和等待退出。测试使用 Windows 自带的 64 位 .NET Framework 4.x C# 编译器生成带版本号的模拟程序，并通过 Windows PowerShell 实测文件原子替换。

## 源码与许可证

仓库提供菜单、窗口创建和本地安装源码。应用归档和备份只在你的电脑上生成。源码采用 [MIT 许可证](./LICENSE)。

文件右键补丁包含星夜美化的少量上下文代码。相关版权声明见 [星夜美化许可证](./LICENSE-starlight)，上游为 [Antigravity Suite](https://github.com/mogudesu/antigravity-suite)。
