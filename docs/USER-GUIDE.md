# 给其他使用者的操作指南

本项目的目标不是让 Agent 无约束地“批量投递”，而是提供一个可检查、可停止、可恢复的求职工作流。

> 当前版本属于技术用户可试用的开发预览版。使用者应使用自己的 GitHub、Notion、BOSS直聘和猎聘账号，不要共用账号或私人配置。

## 一、Notion 模板

可复制的 Notion 工作台：

[求职自动化 · 交付包（模板）](https://app.notion.com/p/429769092a8281d0a317d67b4f5f5e71)

该页面包含：

- 使用说明；
- 空的机会与投递追踪数据库；
- 字段填写规范；
- 状态机和常见问题。

模板数据库不包含任何真实投递记录。若页面无法访问，需要在 Notion 中将模板页共享给使用者，或根据 [模板 schema](../templates/notion-career-tracker.schema.json) 手动创建数据库。

## 二、准备环境

使用者需要准备：

- Node.js 22；
- Ego Lite；
- 一个支持 Ego 浏览器自动化的 Agent 环境；
- 自己的 Notion 工作区；
- 已登录的 BOSS直聘或猎聘账号。

不要把 Cookie、密码、Token 或浏览器配置发给其他人。

## 三、安装仓库

```powershell
cd D:\codex
git clone https://github.com/Angshenshenle/career-automation.git
cd career-automation
npm install
npm run check
npm test
```

验收标准：

- 语法检查通过；
- 自动测试全部通过；
- 工作区没有个人配置。

## 四、一键初始化

客户试用版默认使用 Agent Notion Connector，并以本地台账作为执行缓冲：

```powershell
node career.mjs setup `
  --resume "C:\path\resume.pdf" `
  --cities "上海,杭州" `
  --directions "AI产品经理,FDE" `
  --salary-min 10 `
  --salary-max 20 `
  --max-jobs 10
```

Agent 随后读取 `private/resume.txt`，提取 3–5 条可验证事实，写入 `private/facts.json`，并让用户确认。

初始化会创建：

- `config.json`；
- `cmd.json`；
- `approved.json`；
- `private/resume.txt`；
- `private/facts.json`；
- `private/setup.json`；
- `private/ledger.json`（初始为空，投递后追加）。

这些文件全部不会进入 Git。

## 五、连接 Notion

客户实验版使用 Agent 自带的 Notion Connector，不创建 Internal Integration。

客户只需：

1. 在 Agent 中点击“连接 Notion”；
2. 登录并授权；
3. 选择“求职自动化工作台”或“机会与投递追踪”；
4. 确认 Agent 找到台账数据库。

Agent 随后：

- 按字段名称读取 schema；
- 拉取最新投递用于查重；
- 执行前把 Connector 数据转换为本地快照；
- 执行后把本地结果写回 Notion；
- 写入后回读确认。

不需要填写 Token、space、collection、view 或字段内部键。

## 六、手动创建私有配置

```powershell
Copy-Item config.example.json config.json
Copy-Item cmd.example.json cmd.json
Copy-Item approved.example.json approved.json
```

确认私人文件不会进入 Git：

```powershell
git check-ignore config.json cmd.json approved.json runs/example.json
git status
```

填写 `config.json#profile`：

- 薪资目标区间和最低下限；
- 允许与拒绝的城市；
- 岗位方向；
- 行业偏好；
- 工作年限；
- 毕业届别；
- 学历和工具门槛；
- 不接受的融资阶段与公司规模。

个人简历、真实履历事实和目标公司清单应保存在私有工作区，不进入公开仓库。

## 七、只读验收

先运行门禁：

```json
{"cmd":"gates"}
```

再运行只读台账拉取：

```json
{"cmd":"notion","sub":"pull"}
```

验收标准：

- `gates` 无错误；
- `notion pull` 返回大于 0 条记录；
- `runs/YYYY-MM-DD/notion-all.json` 成功生成；
- 状态分布不为空。

如果返回 0 条，立即停止。检查 collection、view、页面、字段键和 Notion 登录状态，不得把空快照当成“没有岗位”。

## 八、第一次扫岗

第一次只选择一个意向城市，不要直接运行全量扫岗。

```json
{
  "cmd": "scan",
  "plat": "boss",
  "cities": "一个城市"
}
```

然后初筛：

```json
{"cmd":"parse","in":"scan-boss.json"}
```

只核验少量候选：

```json
{"cmd":"verify","plat":"boss","range":"0-5"}
```

出现验证码、登录失效或风控页面时立即停止。不要通过连续重试绕过限制。

## 九、投递前 dry-run

为一个已核验岗位准备招呼语文件：

```json
[
  {
    "plat": "BOSS",
    "co": "公司名",
    "title": "岗位名",
    "city": "城市",
    "href": "职位链接",
    "msg": "经过本人确认的招呼语",
    "industry": "具体方向"
  }
]
```

先检查，不发送：

```json
{
  "cmd": "apply",
  "plat": "boss",
  "greet": "runs/YYYY-MM-DD/scan/greet-one.json",
  "range": "0-1",
  "dry": 1
}
```

只有当结果为 `dry-ok` 时，才允许进入人工确认。

## 十、真实投递

真实发送前必须确认：

- 具体公司；
- 具体岗位；
- 具体招呼语；
- 发送账号；
- 当前页面没有风控提示。

投递后核对：

- 消息气泡是否增加；
- 输入框是否清空；
- 目标文案是否命中；
- Notion 是否生成新行；
- 状态和真实进展是否为“已投递”；
- 下次跟进是否为投递日期 +3 天。

脚本返回成功不能替代页面和台账回读。

## 十一、跟进

生成逾期候选：

```json
{"cmd":"followup","sub":"prep"}
```

为单个岗位生成 plan 文件，先运行 dry：

```json
{
  "cmd": "followup",
  "sub": "run",
  "ids": "runs/YYYY-MM-DD/followup-plan-one.json",
  "plat": "boss",
  "dry": "1"
}
```

可能结果：

| 状态 | 处理 |
|---|---|
| `would-send` | 可进入人工审批 |
| `has-reply` | 对方已回复，禁止发送 |
| `dup` | 已有相同文案，禁止重复发送 |
| `wrong-conv` | 进入错误会话，禁止发送 |
| `no-session` | 无法定位会话，转人工 |
| `no-input` | 找不到输入框，转人工 |

只有 `would-send` 可以进入实际发送。

第二轮发送后核对：

- 消息气泡和文案；
- 状态为“跟进第二轮”；
- 真实进展为“跟进中”；
- 第二轮日期为实际发送日期；
- 下次跟进已清空。

## 十二、安全边界

1. 不共享招聘账号。
2. 不共享 Cookie、Token、密码和浏览器配置。
3. 不允许多个 Agent 同时操作同一账号。
4. 始终单窗口、单标签执行。
5. 发送必须绑定具体岗位、具体收件人和具体文案。
6. 风控、验证码或登录失效时立即停止。
7. 页面和台账都必须独立回读。
8. 第一次只使用少量岗位，不批量发送。
9. 不绕过平台限制或访问控制。
10. 发现异常时先保留证据，不连续重试。

## 十三、常见问题

### `notion pull` 返回 0 条

优先检查 view id。数据库复制后旧 view 可能不存在，需要改用当前数据库中的有效 view。

### Ego 中找不到 plan 或 greet 文件

用户输入的相对路径应以仓库根目录为基准解析。不要依赖 Ego 安装目录作为当前工作目录。

### `apply --dry` 返回 `dry-ok`

表示页面身份、公司质地和基础门禁通过，但没有发送消息。仍需人工确认后才能真实投递。

### 页面显示消息，但脚本报 `unverified`

先只读检查聊天记录，以聊天事实为准。不要直接重发。

### Notion 写回接口成功但看不到记录

必须回读数据库。接口成功不等于页面真正落库。

## 十四、当前产品化限制

在向非技术用户开放前，还应完成：

- Notion schema 自动发现；
- 真实发送默认关闭，显式发送开关；
- BOSS 的自动化端到端客户验收；
- apply 的 dry 结果与真实执行结果分文件保存；
- 扫描版 PDF 的 OCR 支持；
- 公开模板访问和许可证说明；
- 安装视频和支持边界。
