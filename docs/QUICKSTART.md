# Quick Start

## 1. 安装文件

克隆仓库或下载发布包，然后进入项目目录：

```bash
npm install
npm run check
npm test
```

## 2. 一键初始化本地工作流

客户试用版默认使用 Agent 的 Notion Connector，并以本地台账作为执行缓冲：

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

## 连接 Notion

客户实验版使用 Agent 自带的 Notion Connector：

1. 在 Agent 中点击“连接 Notion”；
2. 登录并授权；
3. 选择“求职自动化工作台”或“机会与投递追踪”；
4. Agent 自动读取字段并同步记录。

不需要创建 Internal Integration、复制 Token 或填写数据库 ID。

### 可选：本地运行

```text
复制 config.example.json → config.json
复制 cmd.example.json → cmd.json
复制 approved.example.json → approved.json
```

这三个文件已经被 `.gitignore` 排除，不要强制提交。

### 填写个人筛选条件

编辑 `config.json#profile`：

- 薪资目标区间；
- 允许与拒绝的城市；
- 岗位方向与行业偏好；
- 工作年限、毕业届别和学历条件；
- 不接受的融资阶段和公司规模。

岗位方向会直接驱动卡片初筛。电气、机械等非 AI 方向应把目标岗位名和行业词一起写入 `profile.directions`，例如：

```json
[
  "电气工程师",
  "设备维护",
  "自动化技术员",
  "电气自动化",
  "机械设备",
  "工业自动化"
]
```

其余薪资、地域、年限、公司质地和岗位性质门禁仍独立生效。
岗位方向为空时不允许继续扫岗；不存在内置 AI 岗位回退。

个人简历、真实履历事实和招呼语不放入 Skill，应保存在私有工作区。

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
