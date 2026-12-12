# Architecture

## Runtime layout

```text
career.mjs
lib/
  config.mjs
  gate.mjs
  notion.mjs
  ego.mjs
  lpguard.mjs
  util.mjs
test/
runs/YYYY-MM-DD/
```

`runs/`、`config.json`、`cmd.json` 和 `approved.json` 都属于本地运行数据，不进入 Git。

## Responsibility split

| 模块 | 职责 |
|---|---|
| `career.mjs` | 命令路由、流程编排和结果汇总 |
| `lib/gate.mjs` | 五道门禁、查重和公司名归一 |
| `lib/ego.mjs` | 浏览器会话定位、发送和页面验证 |
| `lib/notion.mjs` | 台账拉取、写回和回读 |
| `lib/lpguard.mjs` | 访问配额、间隔和熔断 |
| `lib/config.mjs` | 配置加载、路径和平台常量 |

## Source-of-truth rules

- 当前平台页面决定职位和会话事实。
- 最新台账决定历史投递与状态。
- `config.json#profile` 决定个人筛选条件。
- `approved.json` 决定哪些具体动作被授权。
- 代码不得根据记忆推测发送状态。

## State and evidence

动作至少区分：

```text
planned
→ running
→ sent_verified | failed | risk_stopped
→ recorded
```

失败、未验证和风险停止不得折算成成功。详细状态合同见 [workflow-contract](../references/workflow-contract.md)。

## Notion configuration

Notion 空间、用户、数据库、页面和字段内部键全部位于 `config.json#notion`。缺少字段时，Notion 读写函数会拒绝执行。
