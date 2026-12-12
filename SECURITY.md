# Security

## Never commit

- Notion space、user、collection、view 或页面 ID；
- Cookie、Authorization、Token、密码；
- `config.json`、`cmd.json`、`approved.json`；
- `private/`、简历原文件、`resume.txt`、`facts.json`、`ledger.json`；
- `runs/`、截图、真实聊天和候选人信息；
- 个人履历事实库和真实招呼语。

## Before every push

1. 运行 `git diff --cached`；
2. 搜索绝对路径、Notion header、UUID、邮箱和凭据关键词；
3. 确认只提交示例配置；
4. 运行 `npm run check` 和 `npm test`。

如果凭据曾被提交，仅删除文件不够。应立即轮换凭据并清理 Git 历史。

## External actions

以下动作必须绑定具体岗位、具体收件人和具体内容批准：

- 投递；
- 发送跟进；
- 修改台账状态；
- 删除记录。

风控、验证码、登录失效和身份不明确时立即停止。
