# @local/glm-quota

GLM Coding Plan（智谱编程套餐）额度查询插件。

- **输入框下方常驻额度条**：显示当前套餐档位、5 小时额度剩余、周额度剩余；点击展开重置时间、积分估算、MCP 月度用量、近 24 小时 token 用量；可手动刷新，每 10 分钟自动刷新。
- **`glm_quota` 工具**：任何 Agent/Bot 都可调用，用户直接问"GLM 额度还剩多少"即可。

## 数据来源

智谱官方用量监控 API（与官方 [zai-coding-plugins](https://github.com/zai-org/zai-coding-plugins) 的 `glm-plan-usage` 插件同源）：

- `GET {base}/api/monitor/usage/quota/limit` — 套餐档位、5 小时/周额度百分比与重置时间、MCP 月度量
- `GET {base}/api/monitor/usage/model-usage?startTime=..&endTime=..` — 近 24 小时模型 token 用量
- `GET {base}/api/monitor/usage/tool-usage?startTime=..&endTime=..` — 近 24 小时 MCP 调用

认证：套餐 API Key 原样放入 `Authorization` 头（不加 Bearer）。

## 配置（cordis.patch.yml 中 `config`）

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `apiKeyEnvs` | `["ZHIPU_API_KEY", "ZAI_CODING_CN_API_KEY"]` | 依次尝试的环境变量名 |
| `baseUrl` | `https://open.bigmodel.cn` | 国际版改为 `https://api.z.ai` |
| `cacheSeconds` | `120` | 查询结果缓存秒数（手动刷新/工具 `force` 可跳过） |

积分估算基于官方文档套餐表（Lite 2,000/10,000 · Pro 12,000/60,000 · Max 28,000/140,000），仅作参考。

## 安装（DeepSeek Harness 桌面版）

前提：本机已安装 Git，并且能访问 GitHub。

1. 打开 **插件** → **添加插件**，粘贴 `https://github.com/gaoqifan/dsh-glm-quota.git`，点击 **安装**，完成后选择 **立即启用**。
2. 插件自动复用已有的智谱 API Key：依次查找环境变量或 `$DSH_HOME/.env`（桌面版为 `~/.dsh/.env`）中的 `ZHIPU_API_KEY`、`ZAI_CODING_CN_API_KEY`，通常无需额外配置。两处都没有时，在 `~/.dsh/.env` 中补一行 `ZHIPU_API_KEY=<你的 Coding Plan API Key>`。
3. 更新：在插件页移除本插件后重新添加（默认拉取 `main` 分支的最新提交）。
