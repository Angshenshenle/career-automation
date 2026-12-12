# career-automation

可审计、可恢复的 AI 求职工作流：机会扫描、查重、人工批准、浏览器执行、发送后验证和状态记录。

> 公开仓库只包含可复用代码和示例配置，不包含个人账号、Cookie、Notion 私有标识或真实运行记录。

## 工作流

```text
读取最新台账
→ 门禁与查重
→ 候选核验
→ 用户批准
→ 单窗口执行
→ 页面与台账双重验证
→ 记录证据
```

“脚本执行完成”不代表成功。只有页面出现可核实的结果，并且台账回读通过，才算完成。

## 仓库地图

| 路径 | 作用 |
|---|---|
| `career.mjs` | 统一命令入口 |
| `SKILL.md` | Agent 的唯一执行流程与安全边界 |
| `lib/` | 配置、门禁、浏览器、Notion 和访问守卫 |
| `config.example.json` | 配置模板 |
| `cmd.example.json` / `approved.example.json` | 运行参数和批准清单模板 |
| `test/` | 无外部依赖的单元测试 |
| `docs/` | 安装、架构和字段规范 |

## 安全边界

- 不提交 `config.json`、`cmd.json` 或 `approved.json`。
- 不提交 Cookie、Token、密码或真实聊天记录。
- 没有具体岗位和话术的明确批准，不执行投递或跟进。
- 单窗口、单标签串行执行。
- 验证码、登录失效或风控页面出现时停止。
- 发送后必须验证消息气泡、输入框和目标文案。
- 台账写回后必须独立回读。

## 快速检查

```bash
npm install
npm run check
npm test
```

## Notion 接入方式

客户实验版默认使用 `connector`：

- 客户在 Agent 中点击连接 Notion 并完成授权；
- Agent 负责搜索和读取“机会与投递追踪”；
- Agent 按字段名称读写，不使用字段内部键；
- 本地 `private/ledger.json` 作为执行缓冲；
- 每次投递或跟进后，由 Agent 将结果同步回 Notion 并回读。

客户不需要创建 Internal Integration、复制 Token 或填写数据库 ID。

## 客户试用流程

```bash
node career.mjs setup \
  --resume "C:\path\resume.pdf" \
  --cities "上海,杭州" \
  --directions "AI产品经理,FDE" \
  --salary-min 10 \
  --salary-max 20 \
  --max-jobs 10

node career.mjs doctor
```

Agent 随后读取 `private/resume.txt`，让用户确认履历事实。BOSS 登录使用：

```json
{"cmd":"login","plat":"boss"}
```

用户完成扫码后，用：

```json
{"cmd":"login","plat":"boss","check":"1"}
```

第一次准备候选：

```bash
node career.mjs run --plat boss --cities "上海,杭州" --range 0-5
```

`run` 只扫岗、初筛和核验，不发送消息。详细说明见 [用户指南](docs/USER-GUIDE.md)。

## 给其他使用者

- [完整使用指南](docs/USER-GUIDE.md)
- [可复制的 Notion 空模板](https://app.notion.com/p/429769092a8281d0a317d67b4f5f5e71)
- [模板字段 schema](templates/notion-career-tracker.schema.json)

完整配置步骤见 [QUICKSTART](docs/QUICKSTART.md)，设计说明见 [架构](docs/architecture.md)。

## 运行环境

代码基于 Node.js ESM。实际扫岗、投递和 Notion 读写还需要支持页面自动化与已登录浏览器会话的 Agent 环境。

## 版本

当前为客户试用版 `v0.1.0`。许可证将在正式对外发布前确定；公开可读不等于允许复制、修改或再分发。
