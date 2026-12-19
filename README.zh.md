# dsh-test-gap 测试补漏

**找出你改了却没测试覆盖的函数，一键生成骨架测试。**

改了 3 个函数、测试全绿，但哪些路径其实从来没被跑过？测试补漏对比基线，找出改动的函数，判断测试文件里有没有提到它（或覆盖率文件是否覆盖），没覆盖的生成到 `tests/generated/`。

- **零配置、零 API Key。** 纯本地分析，离线可用。
- **只看你的改动。** 支持 `base`、`staged`、单个 `path`。
- **不碰源码。** 生成的测试只写入 `tests/generated/`，`test_gap_run` 只运行这些文件。

## 安装

```bash
dsh plugin --profile web add dsh-test-gap
```

## 工具

| 工具 | 输入 | 作用 |
| --- | --- | --- |
| `test_gap_scan` | `base?`、`staged?`、`path?` | 列出改动函数：✅ 已有测试（测试文件或覆盖率提及）/ ❌ 缺失 |
| `test_gap_generate` | `functions?[]`、`framework?`、`write?` | 把骨架测试写入 `tests/generated/`（node:test / vitest / jest）；`write:false` 只预览 |
| `test_gap_run` | `files?[]` | 只用 `node --test` 跑 `tests/generated/*.test.js` |

## 命令

```
/test-gap
/test-gap scan origin/main
/test-gap generate mul
/test-gap run
```

## 如何判断“已有测试”

1. 项目内任一 `*.test.*` / `*.spec.*` 文件出现该函数名（整词匹配）；或
2. `coverage/coverage-final.json` / `coverage/lcov.info` 中出现了该文件与函数。

如果项目没配测试框架，`test_gap_generate` 仍会返回 `node:test` 模板，方便直接复制。

## 安全说明

- 永远不会改源码文件。
- 覆盖已存在的生成测试前会先写 `.bak`。
- 零依赖、不联网、无遥测。

如果它在用户之前抓住了一次回归，⭐ [github.com/liuhange789/dsh-test-gap](https://github.com/liuhange789/dsh-test-gap)

MIT © liuhange