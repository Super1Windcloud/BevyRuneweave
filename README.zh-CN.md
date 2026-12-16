# Bevy Runeweave

[English](README.md) | 简体中文

**Bevy Runeweave 是一个将多种脚本语言编织进 Bevy ECS 世界的游戏框架。**

`Rune` 代表赋予世界行为的脚本符文，`Weave` 表达脚本、组件与系统在 ECS 中的
组合。框架在 Bevy 之上封装窗口、输入、渲染、资源管理、ECS 脚本 API、热重载和
Rust 宿主能力，并允许使用 Lua 5.5、JavaScript 或 TypeScript 编写玩法逻辑。
开发者可以直接复用统一的框架运行时与数据驱动模型，按项目选择合适的脚本语言。

仓库内的飞机大战示例名为 **Script Squadron**。同一套游戏分别由三种脚本语言
实现，用于展示多语言接入、独立项目组织、资源隔离、热重载以及 Rust 与脚本之间
的协作方式。

## 框架能力

- **基于 Bevy ECS 封装**：实体由组件数据组合，脚本写入 Component 和 Resource，
  Bevy System 负责查询、处理与渲染。
- **多脚本语言开发**：当前支持 Lua 5.5、JavaScript 和 TypeScript；JavaScript
  与编译后的 TypeScript 由 QuickJS 执行。
- **玩法逻辑脚本化**：脚本自身同样采用 ECS World、Component、Resource 和 System
  组织移动、射击、敌机生成、碰撞、计分、生命值与重新开始等玩法。
- **项目与资源隔离**：每种脚本语言拥有独立的可执行项目、脚本和资源目录，避免不同
  语言实现之间产生隐式依赖。
- **开发期热重载**：脚本作为 Bevy 资源加载，修改后可自动重新载入，缩短玩法迭代周期。

Bevy Runeweave 的框架主包为 `bevy-runeweave`，Rust crate 为
`bevy_runeweave`，TypeScript 包为 `@superwindcloud/bevy-runeweave`。
Script Squadron 的三个可执行示例分别为 `script-squadron-lua`、`script-squadron-js` 和
`script-squadron-typescript`。

Runeweave 核心提供三种语言一致的 Entity、Component、Resource 与 Query API；
飞机大战 runtime 提供响应式虚拟视口以及实时键盘、鼠标和触控输入，场景 API 直接写入
Bevy 精灵/文本组件。输入行为、资源路径、尺寸、层级、HUD 内容和具体玩法均由脚本实现。

Windows、macOS 和 Linux 的主窗口尺寸由脚本通过统一 BMS API 指定；Android 与 iOS
则始终使用原生沉浸式全屏，并拒绝脚本改变窗口尺寸。脚本通过实时视口尺寸完成移动端
输入坐标和界面布局适配，并可读取原生安全区：背景继续铺满完整屏幕，文字、玩法贴图和
交互控件则避开刘海、状态栏与底部系统手势区域。

## 项目结构

```text
projects/
├── lua/                 # 独立 Lua 5.5.0 可执行项目
│   └── modules/shooter/ # Lua 入口直接位于 game/assets
├── js/                  # 独立 QuickJS 可执行项目
│   └── modules/shooter/ # JavaScript 入口直接位于 game/assets
└── ts/                  # TypeScript 7.0.2 + QuickJS 可执行项目
    └── modules/shooter/
        ├── api/         # BMS 场景、输入和 HTTP 类型接口
        └── game/        # src 游戏源码与 assets 运行时资源
templates/game-project/  # 独立项目模板，不属于任何 projects 游戏
├── lua/
├── js/
└── ts/
src/                     # bevy-runeweave 框架核心与共享 Bevy 宿主
├── script_api/          # 通过 BMS 注册的场景、输入与网络 API
├── runtime/             # 应用装配、输入回调、热重载与宿主入口
└── lib.rs               # feature 约束与公开 API 导出
docs/script-api.md       # 当前反射场景与平台服务 API
bevy_mod_scripting/      # Lua 5.5、QuickJS/TypeScript 脚本运行时
include/                 # 可选的原生宿主 C ABI
examples/                # 桌面、Android 与 iOS 独立宿主工程
```

资源被有意复制到每个子项目中。运行时使用子项目传入的绝对资源根目录，
不会从其他语言项目加载脚本或图片。

基于飞机大战模板创建独立游戏项目：

```bash
just create-game my-game
just create-game my-js-game js
just create-game my-lua-game lua
```

模板只从 `templates/game-project/<language>` 读取，新项目生成到 `projects/<name>`。
模块目录会同步重命名为 `modules/<name>`，Rust launcher、模块配置、引擎配置、Node 与
TypeScript 配置中的路径也会一起更新。TypeScript 源入口为 `game/src/<name>.ts`，并立即
打包到 `game/assets/<name>.js`；JavaScript 和 Lua 分别使用 `<name>.js`、`<name>.lua`
作为唯一运行入口。未指定语言时默认使用 TypeScript，同时接受 `typescript` 作为 `ts`
的别名。模板校验和 TypeScript 首次编译都在临时目录中完成，创建失败不会在
`projects/` 中留下不完整项目。

## 运行

所有命令都收敛在根目录 `justfile`。先查看可用任务：

```bash
just
```

分别启动三个版本：

```bash
just run-lua
just run-js
just run-ts
```

操作方式：Android/iOS 上触控拖动，PC 上鼠标拖动或使用方向键/`WASD`，子弹会自动发射。
点击右上角设置图标可暂停并选择重新开始或退出游戏；鼠标点击、触摸或空格可开始及重开。
击毁敌机获得的积分会持续累加，没有玩法上限。三个版本使用相同参数和随机种子，便于
对比语言实现。

## ECS 数据驱动设计

框架已废弃 Roblox 风格的 `GameApi`、Service 发现和 Workspace 对象模型。脚本不会
获取带方法的游戏对象，也不会通过 Service 命令宿主执行一段预设业务流程；它只描述
世界数据如何变化：创建或销毁 Entity、插入或更新 Component、写入 Resource。

脚本通过 BMS 注册函数直接修改真实 Bevy World，独立 System 再根据组件和资源变化更新
`Sprite`、`Transform` 与 HUD。玩法数据与呈现逻辑因此解耦，同一种脚本绑定也可以
扩展到新的组件和系统，而不需要继续扩张一个中心化门面。

```text
脚本逻辑 -> BMS WorldGuard -> Component / Resource -> Bevy System -> 渲染与界面
```

游戏脚本内部也遵循相同的数据驱动模型，而不是使用包含位置、速度和行为的 Player、
Bullet、Enemy 对象数组：

- `World` 使用以 Entity ID 为 key 的稀疏组件存储，分别保存 Transform、Velocity、
  Collider、Sprite，并用 Player、Bullet、Enemy 标签组件表达查询条件。
- `Resources` 保存持续累加且不封顶的分数、生命值、随机种子、生成冷却、自动射击
  冷却和受击冷却等全局状态。敌机飞出边界只会被销毁，不会自动扣除生命；玩家碰撞
  才会受伤，并有短暂无敌间隔防止连续扣血。
- Movement、Weapon、EnemySpawn、Bounds、Collision 等 System 按固定 schedule 查询并
  更新组件，不把行为方法挂载到 Entity 上。
- System 只标记待销毁 Entity，遍历结束后统一 flush 结构变更，避免在查询期间修改
  组件集合；RenderSync System 最后把脚本组件数据提交给宿主 ECS。

脚本侧使用稳定字符串定位当前脚本拥有的真实 Bevy Entity。三种语言共享同一套 BMS
注册函数：

```text
scene_spawn / scene_despawn / scene_clear
scene_set_sprite / scene_set_transform / scene_set_text
scene_transform
game_state_set
```

`scene_set_transform` 直接更新 Entity 的 Bevy `Transform`，`scene_transform` 返回指向同一
组件的 BMS `ReflectReference`。渲染系统直接观察这些 Bevy 组件，不再存在 ECS 快照或
各语言产品 adapter。完整契约见 [`docs/script-api.md`](docs/script-api.md)。

脚本文件支持 Bevy 资源热重载。修改 JavaScript 或 Lua 项目 `assets` 下的
唯一入口脚本后，游戏状态会用新脚本重新初始化，并在终端打印
`Reloading script after source change`。TypeScript 单独处理：`just run-ts` 会同时运行 watch compiler，因此修改
`projects/ts/modules/shooter/game/src/shooter.ts` 也会自动编译并触发游戏重载。

## 构建验证

所有应用和 `bevy_mod_scripting` crate 都属于同一个 Cargo workspace，共享根
`Cargo.lock`、依赖版本和格式化配置。各脚本后端独立检查，避免不相关 feature 合并：

运行 `just check` 分别检查三个项目，运行 `just test` 使用对应脚本引擎执行
玩法测试；`just verify` 会执行格式检查、项目检查和全部玩法测试。

修改 TypeScript 后先重新生成它自己的运行资产：

```bash
just ts-install
just ts-build
```

`package-lock.json` 固定 TypeScript 7.0.2；编译后的 `assets/shooter.js` 已纳入
项目，因此只运行游戏时不需要全局安装 `tsc`。

构建默认使用 debug profile；显式追加 `--release` 才使用 release profile。可执行
`just build` 构建全部游戏，也可以用 `just build-lua`、`just build-js` 或 `just build-ts`
单独构建，例如 `just build-ts --release`。

## 跨平台运行时

`scripts/build-runtime.ts` 将 C ABI 运行时和头文件归档到
`dist/runtimes/<platform>/<architecture>/`。每个平台架构只生成一个同时包含 Lua 5.5 与
QuickJS 的运行时；JavaScript 和编译后的 TypeScript 都由 QuickJS 执行。
所有 runtime 命令默认打包 debug；追加 `--release` 才打包 release，例如
`just build-runtime-macos --release`。
具体修改是否需要重新构建 runtime，请查看
[Runtime 重新构建规则](docs/runtime-rebuild-rules.md)。

```bash
# 构建某个平台的统一运行时
just build-runtime-macos
just build-runtime-windows
just build-runtime-linux
just build-runtime-android
just build-runtime-ios

# 通过统一入口指定平台
just build-runtime linux
```

桌面 runtime 命令只打包动态库、C 头文件和构建信息，不编译或打包
`desktop-demo-host`。Windows 和 Linux 可在对应宿主机直接构建；macOS 通过 `cargo-xwin`
交叉编译 MSVC Windows runtime，Linux 交叉编译仍使用 Zig 与 `cargo-zigbuild`。
`WINDOWS_TARGETS` 与 `LINUX_TARGETS` 支持逗号分隔的目标覆盖；macOS 构建 Windows 时默认使用
`x86_64-pc-windows-msvc`。构建脚本需要支持直接执行 TypeScript 的 Node.js 版本。
Android 需要 `cargo-ndk` 和已安装的 Android NDK，只支持并默认构建 `arm64-v8a`、
`x86_64`，最低 API 为
26。iOS 只能在安装 Xcode 的 macOS 上构建，默认生成仅包含真机架构的
`BevyRuneweave.xcframework`。可通过脚本帮助中列出的环境变量覆盖
目标架构和输出目录：

Android 构建会自动选择 `ANDROID_HOME` 或 `ANDROID_SDK_ROOT` 下最新的 side-by-side NDK；
仅在需要覆盖自动选择结果时设置 `ANDROID_NDK_HOME`。

```bash
npm exec -- tsx scripts/build-runtime.ts --help
WINDOWS_TARGETS=x86_64-pc-windows-msvc just build-runtime-windows
ANDROID_ABIS=arm64-v8a just build-runtime-android
IOS_DEVICE_TARGETS=aarch64-apple-ios just build-runtime-ios
```

框架主库产出供 Rust 项目使用的 `rlib`；`crates/runtime-cdylib` 为 Windows、macOS、
Linux 和 Android 各生成一个动态库，`crates/runtime-staticlib` 仅用于组成 iOS
XCFramework。宿主使用的 C 头文件位于 `include/game_runtime.h`。

独立示例 `examples/desktop-demo-host` 在 Windows、macOS 和 Linux 上通过
`assets/engineConfig.json` 选择脚本语言和入口，并可加载
`just build-runtime-{windows,macos,linux}` 生成的统一运行时库。launcher 需使用 Cargo
单独构建。
资源下载支持 ZIP、tar、gzip、zstd、xz，以及只读解包的 7z 和 RAR；RAR 原生后端仅在
Windows、macOS 和 Linux 构建。

```json
{
  "schemaVersion": 1,
  "name": "my-game",
  "version": "0.1.0",
  "script": {
    "language": "typescript",
    "entry": "main.js"
  },
  "metadata": {
    "author": "example"
  }
}
```

`script.language` 支持 `js`、`typescript`、`lua`；`script.entry` 必须是
`assets` 内的相对路径。`metadata` 可承载游戏项目需要的其他 JSON 元数据。

移动端宿主同样位于 `examples/`。`examples/android-demo-host` 提供 Kotlin 下载页，
安全解压发布 ZIP 到应用私有目录后，跳转 Rust `NativeActivity` 启动 Bevy。APK 内置统一
运行时，可通过 `just build-android-demo arm64-v8a` 等参数选择 ABI，无需选择脚本语言。
Android 需要 SDK、NDK、`cargo-ndk` 以及相应 Rust target。

`examples/ios-demo-host` 是独立 Xcode 工程。由于 winit 必须自行首次调用
`UIApplicationMain`，iOS 不能先显示 SwiftUI/UIKit 下载页再进入 Bevy，因此示例将
`projects/ts/modules/shooter/game/assets` 作为包内资源，并在 UIKit 启动前校验 `engineConfig.json`。执行
`just build-ios-demo` 会先生成同时包含 Lua 与 QuickJS 的 XCFramework，再构建模拟器应用。

桌面安装包包含 launcher、当前 OS 对应的统一 runtime，以及默认 TypeScript demo 资源。
后续下载的资源会写入用户应用数据目录，不会写入 Program Files 或 macOS `.app` 内部。

桌面 launcher 使用 GPUI Kit，提供游戏库、资源发现、逐游戏启动和 URL 安装功能。
浅色与暗色主题自动跟随系统，支持运行期间切换，并保留输入和下载状态。
要求 macOS 15+、Windows 10+，或具备 Vulkan 驱动的 Linux 图形会话。
游戏通过独立 runtime 进程启动，使 GPUI 原生应用生命周期与 Bevy 的 winit 事件循环分离。

```bash
just package-windows-installer --release  # NSIS 安装程序 exe
just package-macos-dmg --release           # DMG 内的已签名 .app
```

Windows 打包需要 `makensis`，macOS 可通过 `brew install nsis` 安装后交叉生成。macOS 默认
使用 ad-hoc 签名；正式分发前可通过 `MACOS_SIGN_IDENTITY` 指定 Developer ID 证书。

移动宿主使用 `game_runtime_run_with_assets(asset_root, script_path)` 显式传递资源目录；
旧的 `game_runtime_run(script_path)` 继续为依赖当前工作目录的桌面宿主保留。

所有示例宿主统一使用 `assets/branding/bevy_icon.png`：Windows/Linux 设置运行时窗口图标，
macOS 设置 Dock 图标，Android 与 iOS 使用各自平台生成的 launcher/AppIcon 资源。

## 单游戏桌面打包

默认打包当前系统的游戏，macOS 还可交叉打包 Windows x64 EXE。项目参数为 `projects/`
下的目录名。构建机需要 Rust、项目的 Node.js
依赖和环境变量或仓库根目录 `.env` 中的 `RUNEWEAVE_SCRIPT_KEY`（64 个十六进制字符）。
产物直接启动游戏，玩家无需安装 Node.js、Rust 或 Launcher。

```bash
just package-game ts                          # 本机 Debug，默认内嵌
just package-game stk-car macos --external    # macOS 外置资源
just package-game lua windows --release       # Windows Release
just package-game js linux --embed --release  # Linux Release
```

输出位于 `dist/games/<项目>/<系统>/<debug|release>/<embed|external>/`。重新打包会替换
同一目录的旧产物。Windows 和 Linux 的外置模式需连同相邻的 `assets/` 一起分发。
macOS 两种模式都分发完整的 `.app`，外置资源位于 `Contents/Resources/assets/`，
改动后需要重新签名。默认仅作本地 ad-hoc 签名，未公证。

内嵌模式将 ZIP 编入可执行文件，在用户缓存的 `Runeweave/games/<包摘要>/` 下按需解压
和修复。两种模式都复用发布脚本的脚本加密与启动清单，STK Car 的扩展资源仍按需下载。
本地 PNG 用作应用图标，远程图标使用仓库默认图标。Windows 需要不超过 256 像素的方形 PNG。
原生打包会运行可执行文件的 `--check-package` 校验配置、入口和加密文件头，不启动图形窗口。

### 在 macOS 上打包 Windows EXE

```bash
# 首次配置，仅执行缺少的步骤
rustup target add x86_64-pc-windows-msvc
cargo install cargo-xwin
brew install llvm

just package-game stk-car windows --release
```

默认生成 `dist/games/stk-car/windows/release/embed/SuperCar.exe`。加 `--external`
可输出到同级的 `external/`，需一起分发 EXE 和 `assets/`。首次使用 cargo-xwin 时可能需要
联网下载 Windows SDK 和 MSVC 运行库。交叉打包会静态检查 x64 架构、图标、版本、加密脚本头
和内嵌 ZIP。在 Windows 上运行 `.\SuperCar.exe --check-package` 可检查资源加载路径，
直接运行 EXE 可验证实际游戏启动。两种模式都依赖 Windows x64 的 Visual C++ 运行库
（`VCRUNTIME140.dll`）。若系统缺少该库，请安装微软的 x64 Visual C++ Redistributable。
