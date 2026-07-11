# 编译混淆方案

## 概述

本文档评估 Tauri 2 应用的编译混淆/保护方案，涵盖 Rust 后端和前端 JS bundle 两部分。目标是在保护代码不被轻易逆向的同时，保持构建流程的简洁性和应用性能。

## 各层保护分析

### 1. Rust 二进制（src-tauri）

Tauri 应用的 Rust 后端被编译为原生二进制，本身已有较好的保护特性。

| 保护措施 | 默认启用 | 说明 |
|----------|----------|------|
| Strip symbols | 是 (release 模式) | `RUSTFLAGS=-C link-arg=-s` 已默认 strip 调试符号 |
| LTO (Link-Time Optimization) | 否，可启用 | 内联和去重，增加逆向难度 |
| 静态链接 | 是 | 所有依赖编译到单一二进制，无 .dll/.so |
| 原生代码 | 是 | 编译为机器码，反编译难度高于 JS |

**推荐的 Rust 层加固：**

```toml
# Cargo.toml — release profile
[profile.release]
opt-level = "z"        # 优化大小 (-Oz), 同时增加逆向难度
lto = true             # 链接时优化
codegen-units = 1      # 单代码生成单元(增加内联机会)
strip = true           # 剥离符号 (Tauri 2 默认)
panic = "abort"        # panic 直接 abort, 减少二进制体积
```

**结论：** Rust 二进制在 Release 模式下已经很难逆向，不需要额外混淆工具。Rust 的内存安全特性和编译优化使其天然具备良好的保护性。

### 2. 前端 JS Bundle (src/)

前端代码在构建时被 Vite 打包为 JS bundle，随 Tauri 应用分发。这部分是保护的重点。

| 威胁 | 风险等级 | 说明 |
|------|----------|------|
| 源码可见 | 高 | JS bundle 可直接阅读/格式化 |
| API key 泄漏 | 中 | 前端硬编码的密钥可被提取 |
| 业务逻辑窃取 | 中 | 提示词模板、业务逻辑可被复制 |
| 资源文件访问 | 低 | Tauri 的资源路径保护 |

#### 推荐方案: vite-plugin-obfuscator

**安装：**

```bash
cd ~/Desktop/yuanguang-chuanyi
npm install --save-dev vite-plugin-obfuscator
```

**注意：** `vite-plugin-obfuscator` 底层使用 `javascript-obfuscator`，需要额外安装：

```bash
npm install --save-dev javascript-obfuscator
```

**配置 (vite.config.ts)：**

```typescript
/// <reference types="vitest" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
// 仅在 build 时引入
import obfuscatorPlugin from 'vite-plugin-obfuscator';

export default defineConfig({
  plugins: [
    react(),
    // 仅在非 debug 模式下启用混淆
    ...(!process.env.TAURI_DEBUG
      ? [obfuscatorPlugin({
          options: {
            compact: true,               // 压缩到一行
            controlFlowFlattening: false, // 控制流扁平化(影响性能, 谨慎)
            controlFlowFlatteningThreshold: 0.5,
            deadCodeInjection: false,     // 死代码注入(增体积)
            debugProtection: false,       // 开发工具保护(可能影响用户体验)
            disableConsoleOutput: true,   // 禁用 console.log
            identifierNamesGenerator: 'hexadecimal', // 标识符混淆
            log: false,
            numbersToExpressions: true,   // 数字转为表达式
            renameGlobals: false,         // 不混淆全局变量
            selfDefending: true,          // 自保护(美化格式化会崩溃)
            simplify: true,
            splitStrings: true,
            splitStringsChunkLength: 10,
            stringArray: true,
            stringArrayCallsTransform: true,
            stringArrayEncoding: ['rc4'],
            stringArrayIndexShift: true,
            stringArrayRotate: true,
            stringArrayShuffle: true,
            stringArrayWrappersCount: 2,
            stringArrayWrappersChainedCalls: true,
            stringArrayWrappersParametersMaxCount: 4,
            stringArrayWrappersType: 'function',
            stringArrayThreshold: 0.75,
            transformObjectKeys: true,
            unicodeEscapeSequence: false, // 不转义 Unicode(保持中文可读)
          }
        })]
      : []),
  ],
  clearScreen: false,
  server: {
    port: 5173,
    strictPort: true,
  },
  envPrefix: ['VITE_', 'TAURI_'],
  build: {
    target: ['es2021', 'chrome105', 'safari13'],
    minify: !process.env.TAURI_DEBUG ? 'esbuild' : false,
    sourcemap: !!process.env.TAURI_DEBUG,
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/__tests__/setup.ts'],
    css: true,
  },
});
```

> **重要警告：** `vite-plugin-obfuscator` 的 `javascript-obfuscator` 底层对大型 bundle 可能有兼容性问题。如果遇到构建报错，请减少混淆选项或使用更保守的配置。

#### 备选方案: 仅用 Vite 内置 Minification

如果混淆工具导致构建问题，Vite 本身提供 `esbuild` (默认) 或 `terser` 的 minification：

```typescript
build: {
  minify: 'terser',  // 使用 terser (比 esbuild 混淆效果略好)
  terserOptions: {
    compress: {
      drop_console: true,  // 移除 console.log
      drop_debugger: true,
    },
    mangle: true,  // 变量名缩短
  },
}
```

安装 terser：
```bash
npm install --save-dev terser
```

### 3. 资源文件保护

Tauri 2 的资源文件 (`assets/` 目录) 被打包到二进制中：

```json
// tauri.conf.json
{
  "bundle": {
    "resources": ["assets/*"]
  }
}
```

这些资源在运行时存在于临时目录，可以通过文件系统访问到。对于敏感数据：
- API keys 不应硬编码在前端或资源文件中
- 使用 Tauri 的安全存储插件 (`@tauri-apps/plugin-store`)
- 敏感配置应通过 Rust 后端管理，不暴露给前端

### 4. 配置修改步骤

#### 步骤 1: 修改 Cargo.toml 增加 release profile

```toml
[profile.release]
opt-level = "z"
lto = true
codegen-units = 1
strip = true
panic = "abort"
```

#### 步骤 2: 安装混淆依赖

```bash
cd ~/Desktop/yuanguang-chuanyi
npm install --save-dev vite-plugin-obfuscator javascript-obfuscator
```

#### 步骤 3: 修改 vite.config.ts

使用上述配置启用 `vite-plugin-obfuscator` 插件（仅在非 debug 模式）。

#### 步骤 4: 构建验证

```bash
# 调试构建（无混淆）
cd ~/Desktop/yuanguang-chuanyi && TAURI_DEBUG=1 cargo tauri dev

# 生产构建（带混淆）
cd ~/Desktop/yuanguang-chuanyi && cargo tauri build
```

## 当前项目评估

查看 `vite.config.ts` 当前配置：

```typescript
build: {
  target: ['es2021', 'chrome105', 'safari13'],
  minify: !process.env.TAURI_DEBUG ? 'esbuild' : false,
  sourcemap: !!process.env.TAURI_DEBUG,
}
```

当前已有：
- ✅ `minify: 'esbuild'` 在生产构建中启用
- ✅ `sourcemap: false` 在生产构建中禁用
- ❌ 无变量名混淆 (esbuild 的 mangle 有限)
- ❌ 无字符串加密
- ❌ 无控制流保护

## 总结建议

| 层级 | 措施 | 优先级 | 难度 |
|------|------|--------|------|
| Rust 二进制 | release profile 优化 | 高 | 低 |
| JS Bundle | vite-plugin-obfuscator | 中 | 中 |
| JS Bundle | 移除 console/debugger | 高 | 低 |
| 敏感数据 | 使用 Tauri store 插件 | 高 | 低 |
| API Keys | 后端代理，不暴露前端 | 高 | 中 |
| Assets | 资源打包到二进制 | 中 | 低 |

**结论：** Tauri 应用的核心 Rust 逻辑已经天然受保护。前端 JS 代码可以添加 `vite-plugin-obfuscator` 进行混淆，但不要过度配置以免影响性能或导致构建问题。API keys 和敏感数据应通过 Rust 后端管理，绝不硬编码在前端。

## 参考资源

- [javascript-obfuscator](https://github.com/javascript-obfuscator/javascript-obfuscator)
- [vite-plugin-obfuscator](https://www.npmjs.com/package/vite-plugin-obfuscator)
- [Tauri 2 Resource Bundling](https://v2.tauri.app/develop/resources/)
- [Tauri Store Plugin](https://v2.tauri.app/plugin/store/)
