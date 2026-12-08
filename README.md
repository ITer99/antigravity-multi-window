# Antigravity Multi-Window

给 Windows 上的 Antigravity 独立客户端增加对话弹出窗口。把一个项目的空白对话放到副屏，或者把已有对话单独打开，同时留在主窗口处理手头的任务。

## 怎么用

| 右键位置 | 菜单命令 | 打开的内容 |
| --- | --- | --- |
| 左侧项目名称 | **在 Antigravity 新窗口中新建对话** | 该项目的空白输入区，输入并发送后才开始对话 |
| 左侧已有对话 | **在 Antigravity 新窗口中打开** | 选中的已有对话 |
| 连接了第二块显示器 | **在另一块显示器中打开** | 对应项目或对话，窗口放到另一块显示器 |

新命令追加进已有菜单，原有操作仍可照常使用。新窗口由 Antigravity 自身创建，沿用当前客户端的登录状态和项目。

## 兼容性

- Windows 上的 **Antigravity 2.38.0 独立客户端**。
- Node.js 22 或更新版本，以及 PowerShell。
- 目前按该版本的菜单结构和应用归档生成补丁。Antigravity 更新后，需要等对应版本支持再重新构建。

## 从源码安装

在 PowerShell 中运行以下命令。构建需要本机已安装 Antigravity。

```powershell
git clone https://github.com/ITer99/antigravity-multi-window.git
cd antigravity-multi-window
npm.cmd test
npm.cmd run stage
```

完全退出 Antigravity，再运行安装脚本。脚本会检查已安装归档和候选包的 SHA-256，在客户端的 `resources` 目录备份原包。完成后，从平时的入口重新打开 Antigravity。

```powershell
.\install.ps1
```

使用自定义安装目录时，构建和安装需要指向同一份客户端：

```powershell
npm.cmd run stage -- "D:\Apps\Antigravity\resources\app.asar"
.\install.ps1 -AppDirectory "D:\Apps\Antigravity"
```

## 卸载

保留安装时使用的 `build/manifest.json`。完全退出 Antigravity 后，恢复原包并重新打开客户端：

```powershell
.\install.ps1 -Restore
```

如果安装时指定过 `-AppDirectory`，卸载时也指定相同目录。安装脚本仅恢复与这次构建相符的归档，宿主更新后会拒绝覆盖新版文件。

## 源码与许可证

仓库提供菜单、窗口创建和本地安装源码。应用归档和备份只在你的电脑上生成。源码采用 [MIT 许可证](./LICENSE)。
