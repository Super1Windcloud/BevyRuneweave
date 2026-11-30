# Runtime 重新构建规则

本文用于判断一次修改是否需要重新运行 Runeweave runtime 构建，以及应该重新生成
runtime、脚本资源还是宿主安装包。

## 产物边界

仓库包含三类相互独立的发布产物：

| 产物 | 主要内容 | 默认输出 |
| --- | --- | --- |
| Runtime | Lua 5.5、QuickJS、BMS 反射 API、Bevy runtime、C ABI | `dist/runtimes/<platform>/<target>/` |
| Assets | Lua/JavaScript/编译后的 TypeScript、图片、`engineConfig.json` | `dist/releases/<tag>/` |
| Host/Installer | desktop launcher、Android/iOS host、NSIS、DMG | `dist/installers/` 或平台构建目录 |

判断原则：修改是否会进入 native runtime library，或者改变 runtime package 内的头文件和
构建信息。若不会，则不应仅因为脚本或宿主变化而重新构建 runtime。

## 宿主构建时自动检查

`just package-android-apk`、`just build-android-demo`、`just build-ios-demo` 和桌面安装器
会在构建宿主前核对目标 runtime 的输入指纹。指纹按内容计算，包含未提交的 runtime 修改、
BMS、Cargo 依赖、编译配置、目标和 profile。Android 按所选 ABI 检查，iOS 按所选 SDK
检查。游戏脚本和宿主 UI 文件不进入 runtime 指纹。

指纹一致且产物完整时直接复用库。旧产物缺少指纹、目标切换或输入发生变化时，构建脚本
调用 Cargo 并复用 `target/` 的增量缓存。检查记录写入 `build-info.txt`，构建成功后才更新
runtime 包。直接使用 Gradle 或 Xcode 构建宿主时，仍使用预先生成的库。

## 必须重新构建 Runtime

下列修改会影响 native runtime library：

- `src/runtime/**`：应用装配、脚本加载、热重载、窗口与运行时配置。
- `src/script_api/**`：BMS 函数注册、真实 Bevy Component/Resource、输入与网络服务。
- `src/lib.rs`：runtime 对外导出和模块装配。
- `bevy_mod_scripting/**`：BMS 反射/函数注册、WorldGuard、Lua 5.5、QuickJS、回调生命周期和脚本资源加载器。
- `crates/runtime-cdylib/**` 或 `crates/runtime-staticlib/**`：C ABI 动态库或静态库入口。
- 会影响上述 crate 的 `Cargo.toml`、`Cargo.lock`、features、`build.rs` 或 native dependency。
- 通过 `include_bytes!` 等方式编译进 runtime 的资源，例如默认窗口图标。
- Rust 侧 C ABI 函数、参数、返回值或导出符号发生变化。
- 构建目标、ABI、feature、Debug/Release profile 发生变化。

只需构建实际交付或测试的平台。例如只验证 macOS Debug 时运行：

```bash
just build-runtime-macos
```

发布 macOS Release 时运行：

```bash
just build-runtime-macos --release
```

如果同一 runtime 改动需要交付所有平台，则分别运行：

```bash
just build-runtime-windows --release
just build-runtime-macos --release
just build-runtime-linux --release
just build-runtime-android --release
just build-runtime-ios --release
```

Android runtime 和示例 APK 默认只构建、打包 `arm64-v8a`，减少默认产物体积。
需要其他架构时，可运行 `just package-android-apk "" arm64-v8a,x86_64` 构建并打包对应架构。
直接调用 Gradle 时使用 `-PruneweaveAbis=arm64-v8a,x86_64`。仅支持 `arm64-v8a` 和
`x86_64`，不能重新启用 `armeabi-v7a` 或 `x86`。

## 只需重新生成 Runtime Package

以下修改可能不改变 native library，但需要重新运行 `build-runtime` 来刷新归档内容：

- `include/game_runtime.h` 的声明、注释或版本信息发生变化。
- `scripts/build-runtime.ts` 的目录结构、命名、metadata 或复制规则发生变化。
- `build-info.txt` 内容或 runtime 输出策略发生变化。

如果 C 头文件的函数声明与 ABI 同时变化，则不仅需要重新构建 runtime，还必须重新编译
所有使用该 ABI 的 host。

## 不需要重新构建 Runtime

### 游戏脚本与资源

以下内容由 runtime 在启动或热重载时读取，不会编入 native library：

- `projects/**/game/src/**` 下的 TypeScript 源码。
- `projects/**/game/assets/**` 下的 Lua、JavaScript、图片和其他游戏资源。
- `engineConfig.json`、`module.json` 和 TypeScript API 类型声明。
- `templates/game-project/**` 和 `scripts/create-game-project.ts`。

这些改动只需重新构建 TypeScript 或重新生成资源包：

```bash
just ts-build
just package-assets all 0.0.1
just package-assets-typescript 0.0.1
just package-assets-js 0.0.1
just package-assets-lua 0.0.1
just update-assets 0.0.1
just upload-asset 0.0.1
```

`package-assets all` 会通过 Cargo workspace 和各项目的 `modules/*/module.json` 自动扫描
所有 `projects/*`，并以 Cargo package name 作为 ZIP 名称。语言专用命令会筛选所有对应
语言的项目，而不是只处理一个固定示例。打包会先把每个项目的 JavaScript/TypeScript
依赖或 Lua 模块合并到 `scriptEntry` 指定的单一入口，再压缩混淆；ZIP 中不会保留其他脚本
源码。这些处理均不会改变 runtime library。

`update-assets`、`upload-assets` 和 `upload-asset` 默认按项目增量上传：比较加密前的脚本
及其他实际打包资源的内容指纹，只有变更或远端缺失的项目才生成 ZIP 并上传替换同名资源。
未变更的项目、其他语言筛选之外的项目和 runtime 等其他 Release 资产保持原样。
指纹保存在 GitHub Release 资产的 `label` 中，不依赖本地上传记录或 Git 工作区是否干净；
在另一台机器执行相同命令也能跳过未变更项目。旧资产没有指纹、上传未完成或加密密钥改变
时会重新上传；脚本加密的随机 nonce 不会导致重复上传。首次迁移旧 Release 时会替换
所有缺少指纹的选中项目，之后再次执行无变化时上传数量为零。上传失败后重试只处理尚未
成功的项目。`package-assets` 仍是显式的本地打包命令，不读取或修改远端 Release。

### Host 与安装包

以下内容通常只要求重新构建对应 host 或安装包：

- `examples/desktop-demo-host/**` 的 UI、下载、目录打开和 launcher 行为。
- Android host 的 Kotlin、Gradle、Manifest 和普通 Android resources。
- iOS host 的 Swift、Xcode project 和普通 iOS resources。
- NSIS、DMG 脚本及只用于应用包的图标或 metadata。

desktop 完整安装包命令会自动检查 runtime 并构建 launcher：

```bash
just package-windows-installer --release
just package-macos-dmg --release
```

若只修改 desktop launcher 并进行本地验证，可以直接构建
`examples/desktop-demo-host`。完整安装包命令会复用已匹配的 runtime。

## 混合修改判断流程

按以下顺序判断：

1. 是否修改了 Rust runtime、脚本后端、ECS bindings、native dependency 或 ABI？
   是则重新构建目标平台的 runtime。
2. 是否只修改了 C header 或 runtime 打包逻辑？是则重新生成 runtime package；ABI 变化
   时同时重建 host。
3. 是否只修改了游戏脚本、图片或 `engineConfig.json`？是则只重新构建/打包 assets。
4. 是否只修改了 launcher、移动 host 或 installer？是则只重新构建相应 host/installer。
5. 同时命中多类时，分别更新对应产物，不用把 assets 修改错误地归因到 runtime。

## Profile 与输出覆盖

所有 runtime recipe 默认使用 Debug；只有显式传入 `--release` 才构建 Release。

```bash
just build-runtime-linux
just build-runtime-linux --release
```

同一平台和 target 的 Debug、Release package 使用同一个
`dist/runtimes/<platform>/<target>/` 目标目录。后执行的构建会替换该目录，所以发布前应检查
`build-info.txt` 中的 `profile`、`target` 和 `platform`。

## 常见示例

| 修改 | Runtime | Assets | Host/Installer |
| --- | --- | --- | --- |
| 修改 `shooter.ts` 游戏逻辑 | 否 | 是 | 否 |
| 修改 Lua/JS 脚本或 sprite | 否 | 是 | 否 |
| 修改 `engineConfig.json` | 否 | 是 | 否 |
| 新增 Lua/QuickJS ECS API | 是 | 同步脚本/API 声明后需要 | 仅 ABI 变化时需要 |
| 修改 `src/script_api` 场景渲染实现 | 是 | 否 | 重新分发 runtime 时需要 |
| 修改 desktop launcher 按钮 | 否 | 否 | 是 |
| 修改 `game_runtime.h` 注释 | 重新生成 package | 否 | 否 |
| 修改 C ABI 函数签名 | 是 | 否 | 是 |
| Debug 改为 Release | 是 | 否 | 按交付目标决定 |
