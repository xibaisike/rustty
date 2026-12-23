# rustty

[![backend](https://github.com/xibaisike/rustty/actions/workflows/backend.yml/badge.svg)](https://github.com/xibaisike/rustty/actions/workflows/backend.yml)
[![frontend](https://github.com/xibaisike/rustty/actions/workflows/frontend.yml/badge.svg)](https://github.com/xibaisike/rustty/actions/workflows/frontend.yml)

[English](README.md) | **简体中文**

**你的终端，现在自带 URL。**

rustty 用一个 Rust 服务器托管真实 PTY 会话，通过 WebSocket 和 HTTP
把它们流式送到 React Web UI（`packages/app`），还附带一个 Tauri 桌面壳
（`tauri/`）——献给那些坚持要把终端装进另一个方框的人。

说白了它就是 `ssh` 多走了几步——只不过那几步是主题、LSP 桥、文件管理器、
git 集成和编程 agent 启动器。我们认真数过了，没有一步是多余的。

## 盒子里有什么

- **WebSocket 上的真实 PTY** —— 服务端 `portable-pty`，浏览器端 xterm.js。
  你的回滚缓冲、你的配色、你那越写越有创意的 `PS1`。
- **会话与快照** —— 通过 `/api/sessions` 列出会话和进程，再把任意会话固化成
  HTML 快照，供未来的考古学家研究。
- **工作区文件 API** —— 目录树、导航、搜索、带 `If-Match` 乐观锁的编辑、
  删除和变更监听，全部限定在 `--file-root` 之内。
- **Git 集成** —— 状态和 diff 由 [`gix`](https://github.com/GitoxideLabs/gitoxide)
  提供，UI 再也不用 shell 出去调 `git`、然后假装没事了。
- **LSP 桥** —— 在 JSON 里注册语言服务器预设（`--lsp-config`），悬停、补全、
  诊断统统走 WebSocket 桥。
- **Agent 运行** —— JSON 注册表管理 agent 引擎（`--engines-config`），通过
  `/ws/agent` 启动和恢复。对，这是一个能驱动编程 agent 的终端。至于递归的
  终止条件——文档里没有记载。
- **外观目录** —— 主题（外壳配色 + 终端调色板）和文件图标主题，启动时整体
  校验，活像安检员翻查可疑行李箱。
- **桌面壳** —— 同一套 UI 装进 Tauri 2 窗口，内置服务器、打包资源，外加一个
  体面得出奇的离线模式。

## 快速开始

先构建一次 Web UI——下面两条路都会用到（或内嵌）`out-artifacts/web`：

```bash
pnpm install && pnpm run build
```

### 1. 客户端/服务器架构

```bash
cargo build && ./bin/ttyx serve
```

`bin/ttyx` 在 `target/` 里找到刚构建的 `rustty`，用当前目录下的 `config.json`
启动它：包括其中的 `env` 和 `args`，当配置定义了 `engines` 或 `lsp` 时还会自动
接上 `--engines-config`/`--lsp-config`。仓库自带的示例配置在 7861 端口提供
Web UI——打开 <http://localhost:7861>。

### 2. 桌面端

```bash
cd tauri && cargo build && ../bin/ttyx
```

不带子命令时，`bin/ttyx` 改为启动 Tauri 桌面壳（在 `tauri/` 里构建，窗口内嵌第一
步构建的 UI）。

没错，它真的通过 HTTP 提供 shell。如果陌生人够得着你的 socket，请务必好自
为之——`-c` 就是为此存在的，请把它当安全带系好：

```bash
target/debug/rustty -S -C cert.pem -K key.pem -c admin:correct-horse-battery-staple
```

## Docker 镜像

服务器、Web UI、外观目录，一镜打包：

```bash
docker pull sikexibai/rustty:0.0.5
docker run --rm -p 7681:7681 sikexibai/rustty:0.0.5
```

容器在 7681 端口提供 Web UI，工作区根目录是 `/workspace`；把自己的文件
挂载进去就能干活：

```bash
docker run --rm -p 7681:7681 -v "$PWD:/workspace" sikexibai/rustty:0.0.5
```

## 服务端参数

常用参数如下（完整列表见 `rustty --help`）：

| 参数 | 说明 |
| --- | --- |
| `-p, --port <PORT>` | 监听端口（默认 `7681`，`0` = 随机）。 |
| `-i, --interface <ADDR>` | 绑定的主机地址，或 UNIX socket 路径（不填 = 所有接口）。 |
| `-c, --credential <USER:PASS>` | 所有路由都要求 HTTP Basic 认证。 |
| `-H, --auth-header <NAME>` | 信任此 HTTP 头做认证代理。 |
| `-b, --base-path <PATH>` | 整体挂载到反向代理路径之下（如 `/mounted/here`）。 |
| `-w, --cwd <DIR>` | 子进程的工作目录。 |
| `-W, --writable` | 允许客户端向 TTY 写入。 |
| `-O, --check-origin` | 拒绝跨源 WebSocket 升级及改变状态的文件/git 请求（CSRF 防护）。 |
| `-S`、`-C`、`-K` | 启用 TLS 并指定证书/密钥文件。 |
| `-D, --static-dir <DIR>` | 从 `DIR` 提供静态前端构建。 |
| `-I, --index <FILE>` | 自定义应用壳的 `index.html`。 |
| `--file-root <DIR>` | 启用以 `DIR` 为根的工作区文件 API。它同时是默认项目：客户端未指定项目时所使用的工作区。 |
| `--projects-parent <DIR>` | 客户端注册项目根目录时允许的范围（默认 `/`）。可将其收窄，以限制客户端可添加的项目。 |
| `--snapshot-dir <DIR>` | 会话 HTML 快照的存放位置。 |
| `--engines-config <FILE>` | 提供 agent 运行引擎注册表的 JSON 文件。 |
| `--lsp-config <FILE>` | 提供语言服务器预设注册表的 JSON 文件。 |
| `--themes-dir <DIR>` | 外观目录（见下文）。 |

## 外观目录

服务器可以注册生成好的内置外观目录——主题（外壳配色 + 终端调色板）以及带
字形素材的文件图标主题——并提供给应用。

`--themes-dir <DIR>` 指向包含 `themes.json`、`icon-themes.json` 和
`icons/<icon-theme>/<asset>` 文件的目录（生成器写入的正是
`build-in/catalog/` 这个布局）。不带该参数时，服务器会在自身可执行文件旁边
寻找 `catalog` 目录；打包的桌面构建把目录作为内置资源随身携带，部署时零配置。

注册目录后，三条需要认证的路由会挂在配置的 base path 之下：

- `GET {base}/api/appearance/themes` —— 主题目录（`themes.json` 载荷：每个
  主题及其变体、外壳配色和终端调色板）。
- `GET {base}/api/appearance/icon-themes` —— 图标主题目录（`icon-themes.json`
  载荷：解析规则和每个字形的素材标识）。
- `GET {base}/api/appearance/icons/<theme>/<glyph>` —— 单个字形素材，内容
  类型随素材而定（`image/svg+xml` 或 `image/png`），并带
  `Cache-Control: public, max-age=31536000, immutable`。

目录在启动时整体校验（ID 唯一、16 项 ANSI 调色板、颜色格式合法、字形引用
可解析、素材在磁盘上存在、标识符路径安全）。目录缺失或非法绝不会挡住服务器：
它照常启动，终端和工作区功能一切正常，三条目录路由则回答

```
503 {"code":"theme_catalog_unavailable"}
```

说这话时它一本正经，而终端功能一切正常。请求未知图标主题或字形的素材回答
`404`；字形标识符只经由已加载的目录解析——绝不拼接到磁盘路径——所以路径
穿越载荷逃不出目录。

## 桌面壳（ttyd Desktop）

`tauri/` 里的 Tauri 壳通过 asset 协议渲染随包 Web UI，没有运行中的服务器
也能打开。没有服务器时 dock 依旧可用，工作区界面显示离线提示；**设置 →
Server** 会在 `127.0.0.1:7681` 启动进程内 `rustty` 服务器（仅回环，端口可按
设备调整）。在同一处停止它，窗口就回到离线状态。依赖服务器的 HTTP 调用跨源
访问回环服务器，服务器为 Tauri asset 源（`tauri://localhost`）返回 CORS
允许列表；WebSocket 不受影响。

桌面壳把生成的外观目录（`catalog/`）和仓库 `config.json` 作为 Tauri 资源
打包，所以打包的桌面构建无需额外参数即可提供主题和 `lsp` 预设注册表。未打包
的 `cargo run` 则回退到仓库里的副本。

先构建 UI——窗口服务的是 `out-artifacts/web`——再运行壳：

```bash
pnpm install && pnpm run build
cargo run --manifest-path tauri/Cargo.toml
```

装了 `tauri dev` 的话，它会通过 `beforeDevCommand` 以 watch 模式构建 UI；
`generate_context!` 内嵌 `frontendDist`，所以直接 `cargo run` 需要先完成
上面的构建。

## 开发

```bash
# Rust 服务端：构建与测试
cargo test

# Web UI：开发服务器跑在 :9000，把 /token 和 /ws 代理到 :7681
cd packages/app && pnpm run dev

# JS 工具链：测试与 lint/格式化（Biome）
pnpm test && pnpm check

# 重新生成外观目录到 build-in/catalog
# （加 --check 只校验不写入，CI 里就是这么干的）
pnpm catalog:generate
```

### Monorepo 构建（Turborepo）

`packages/*` 工作区由 [Turborepo](https://turbo.build) 编排，`turbo.json` 持有
构建依赖图，所以各包的脚本之间不再互相调用构建：

| 命令 | 作用 |
| --- | --- |
| `pnpm run build` | 按依赖顺序构建所有包（`turbo run build`） |
| `pnpm run build:storybook` | 构建 Storybook 工作台 |
| `pnpm run test:packages` | 跑各包自己的测试 |
| `npx turbo run <task> --filter=<pkg>` | 只跑某个包的某个任务，例如 `npx turbo run build --filter=@ttyx/ui-kit` |

`turbo run build` 会替你排好顺序：协议包先于扩展宿主，设计系统的 Monaco
产物先于会拷贝它的应用产物，vendored 的 `deps/xterm.js` 引擎先于链接它的
应用构建。后两条边写在 `turbo.json` 里，因为这些依赖在包的 manifest 中是
本地 `link:`/`file:` 路径，而不是 workspace 依赖。产物可复现的任务（设计
系统、协议包）由 Turborepo 缓存；vendored 引擎和应用产物每次都会重建。

终端引擎是 vendored 的 `deps/xterm.js` 子模块，编辑器是 `deps/monaco-editor`，
两者都会在 `pnpm run build` 里构建。如果构建中途甩来一句 "run `pnpm run
build:xterm`" 或 `build:monaco` 的提示，那是脚本在告诉你该跑什么了——完整流程见
`packages/app/README.md`。

## 仓库布局

- `src/` —— Rust 服务端（`rustty` 二进制和 `tty_rust` 库）。
- `bin/` —— `ttyx` 启动器：`serve` 用 `./config.json` 启动 `rustty`；不带
  子命令则启动桌面壳。
- `packages/app` —— React Web UI（见 `packages/app/README.md`）。
- `packages/ui-kit` —— 设计系统包（含 Monaco 构建产物）。
- `packages/xterm-kit` —— UI 的 xterm.js 集成套件。
- `tauri/` —— Tauri 桌面壳（`rustty` 二进制，构建在 `tauri/target/`）。
- `build-in/` —— 内置主题和图标主题源，以及生成的外观目录。
- `deps/` —— vendored 子模块：`xterm.js` 和 `monaco-editor`。
- `config.json` —— `--engines-config` 和 `--lsp-config` 的引擎/LSP 注册表
  示例（也会打进桌面构建）。
- `scripts/` —— 目录和应用图标生成器。
- `openspec/` —— 驱动功能开发的变更规格。
