# AGENTS.md — gdkanban（搞定看板）

DSH Web GUI 的任务看板插件（UI 类插件），fork 自 dsh-web-ui 的 `dsh-task-board`。任务可**真实执行**，不是假状态。

## 核心设计（与原版的区别）

- **分类与运行态分离**：`Category`（用户自定义，可增删改）+ `RunState`（idle/running/done/failed，真实会话驱动），取代原版混在一个 `status` 枚举里的固定五列。
- **任务绑定工作区**：`TaskRecord.workspaceId` + `workspaceTitle` 快照；执行时用绑定工作区，未绑定回退第一个。
- **双视图 + tag 筛选**：分组列表（默认）/ 泳道（可选）双视图；文本 + 分类 tag + 工作区 tag 三重筛选。

## 真实执行与定时调度

- 执行走 `core/execution.ts`：workspaces 服务接入真实 session、重命名为任务标题、`session.prompt` 发指令、订阅快照直到本轮 settle。**执行消耗 API 额度**。
- 定时在浏览器端：`core/scheduler.ts` 每 60s 心跳（+ 标签页恢复补 tick），命中 cron 触发；需 GUI 标签页打开，错过即跳过。

## 数据模型

- 账本存 localStorage，键 `gdkanban.ledger.v1`（`{ categories, tasks }`）。改键或字段必须同步 `core/store.ts` 的解析/修复逻辑。
- 文件落区：执行/调度/状态机进 `core/`（framework-free 可单测），UI 进 `client/board/`。

## 提交前检查

```sh
pnpm test
pnpm typecheck
pnpm build
```
