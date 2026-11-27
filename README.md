# @local/glm-quota

GLM Coding Plan（智谱编程套餐）额度查询插件。

- **输入框下方常驻额度条**：显示当前套餐档位、5 小时额度与周额度的**已用百分比**；点击弹出一个与界面原生卡片同款的浮层，含使用进度条（已用 ≥75% 变黄、≥90% 变红）、重置时间、MCP 月度用量、近 24 小时 token 用量；可手动刷新，每 10 分钟自动刷新。刷新失败时额度条变为警示色并带警告图标，浮层里说明原因，不会静默沿用旧数字。
- **`glm_quota` 工具**：任何 Agent/Bot 都可调用，直接问"GLM 额度用了多少"即可。

## API Key：只存一份

本插件**与模型调用共用同一个 Key**，自己不保存任何密钥。

Key 只需在 **DSH「设置 → 模型」** 里为智谱（GLM）供应商配置一次。插件持有的是引用名（即该供应商配置里的 `apiKeyEnv`），默认依次尝试 `ZAI_CODING_CN_API_KEY`、`ZHIPU_API_KEY`；每次查询时通过 DSH 的凭据服务（`ctx.credentials`）解析——与模型发请求走的是同一条路径、同一个存储（`~/.dsh/.credentials.yaml`）。你的供应商用的是别的引用名时，用 `apiKeyRef` 指定。

因此在设置里轮换 Key 后，下一次查询自动生效，无需重启，也无需改任何文件。

凭据服务自带的解析层级（本插件完全沿用，不另做处理）：

```text
~/.dsh/.credentials.yaml   （设置页保存的值，最高优先）
> 进程环境变量
> <启动目录>/.env
> ~/.dsh/.env
```

注意：这只覆盖模型调用和本插件。profile 里直接读取 `process.env.ZHIPU_API_KEY` 的其他配置（例如智谱 MCP）不经过凭据服务，仍需要 `~/.dsh/.env` 里有一份有效的 `ZHIPU_API_KEY`。

## 数据来源

智谱官方用量监控 API（与官方 [zai-coding-plugins](https://github.com/zai-org/zai-coding-plugins) 的 `glm-plan-usage` 插件同源）：

- `GET {base}/api/monitor/usage/quota/limit` — 套餐档位、5 小时/周额度已用百分比与重置时间、MCP 月度量
- `GET {base}/api/monitor/usage/model-usage?startTime=..&endTime=..` — 近 24 小时模型 token 用量
- `GET {base}/api/monitor/usage/tool-usage?startTime=..&endTime=..` — 近 24 小时 MCP 调用

认证：套餐 API Key 原样放入 `Authorization` 头（不加 Bearer）。

## 配置（cordis.patch.yml 中 `config`）

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `apiKeyRef` | （无） | 额外优先尝试的凭据引用名；一般不需要填 |
| `apiKeyRefs` | `[]` | 同上，一次填多个（数组），按书写顺序尝试 |
| `baseUrl` | `https://open.bigmodel.cn` | 国际版改为 `https://api.z.ai` |
| `cacheSeconds` | `120` | 查询结果缓存秒数（手动刷新/工具 `force` 可跳过；Key 变化时缓存自动失效） |

默认尝试的引用名依次为：`apiKeyRef`（若填）→ `apiKeyRefs`（逐个）→ `ZAI_CODING_CN_API_KEY` → `ZHIPU_API_KEY`。

Key 被智谱拒绝或哪里都找不到时，工具报错和额度条都会说明用的是哪个引用名、该去哪里修改。

## 安装（DeepSeek Harness 桌面版）

前提：本机已安装 Git，并且能访问 GitHub。

1. 打开 **插件** → **添加插件**，粘贴 `https://github.com/gaoqifan/dsh-glm-quota.git`，点击 **安装**，完成后选择 **立即启用**。
2. 确认 **设置 → 模型** 里智谱的 API Key 已配置（能正常对话即已配置），插件自动复用。
3. 更新：在插件页移除本插件后重新添加（默认拉取 `main` 分支的最新提交）。
