# Quick Start

## 1. 安装文件

克隆仓库或下载发布包，然后进入项目目录：

```bash
npm install
npm run check
npm test
```

## 2. 一键初始化本地工作流

客户试用版默认使用本地台账，不要求先配置 Notion：

```bash
node career.mjs setup \
  --resume "C:\path\resume.pdf" \
  --cities "上海,杭州" \
  --directions "AI产品经理,FDE" \
  --salary-min 10 \
  --salary-max 20 \
  --max-jobs 10
```

Agent 读取 `private/resume.txt` 后，提取 3–5 条真实履历事实，请用户确认，再写入 `private/facts.json`。

## 3. 环境诊断

```bash
node career.mjs doctor
```

全部 `PASS` 后才能继续。此时 `config.json`、`private/`、`cmd.json` 和 `approved.json` 都已由初始化流程创建。

## 4. BOSS 扫码登录

```json
{"cmd":"login","plat":"boss"}
```

用户在浏览器扫码后，回到对话确认，再执行：

```json
{"cmd":"login","plat":"boss","check":"1"}
```

## 5. 第一次准备候选

```bash
node career.mjs run --plat boss --cities "上海,杭州" --range 0-5
```

该命令只执行扫岗、初筛和详情核验，不发送消息。

## 可选：同步 Notion

打开 [求职自动化 · 交付包（模板）](https://app.notion.com/p/429769092a8281d0a317d67b4f5f5e71)，点击 `Duplicate` 复制到自己的工作区。

模板数据库不包含真实投递记录。若链接不可访问，可根据 [模板 schema](../templates/notion-career-tracker.schema.json) 手动创建数据库。完整说明见 [用户指南](USER-GUIDE.md)。

### 手动创建私有配置

```text
复制 config.example.json → config.json
复制 cmd.example.json → cmd.json
复制 approved.example.json → approved.json
```

这三个文件已经被 `.gitignore` 排除，不要强制提交。

### 填写个人筛选条件

编辑 `config.json#profile`：

- 薪资重叠区间和最低下限；
- 允许与拒绝的城市；
- 岗位方向与行业偏好；
- 工作年限、毕业届别和学历条件；
- 不接受的融资阶段和公司规模。

个人简历、真实履历事实和招呼语不放入 Skill，应保存在私有工作区。

### 配置 Notion

编辑 `config.json#notion`，填写自己的：

- space id；
- user id；
- collection id 与 view id；
- 台账页面；
- 字段内部键。

字段内部键会随数据库模板变化。复制模板后应重新读取实际 schema，不能直接沿用示例占位值。

### 先运行只读命令

确认门禁：

```json
{"cmd":"gates"}
```

拉取最新台账：

```json
{"cmd":"notion","sub":"pull"}
```

在完成只读验证前，不要执行 `apply` 或 `followup send`。

### 第一次扫岗

```json
{"cmd":"scan","plat":"boss","batch":0}
```

先扫 1–3 个城市，检查页面和结果后再继续。出现验证码、登录页或风控页时立即停止。

### 投递前

完整顺序：

```text
gates → notion pull → scan → parse → verify
→ 人工检查候选与话术 → apply
```

投递需要具体岗位和话术的明确批准。

### 跟进前

完整顺序：

```text
followup prep → 生成话术 → 用户批准 id
→ 写入 approved.json → followup check → followup send
```

没有批准清单时发送命令必须退出。
