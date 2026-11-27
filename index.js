// GLM Coding Plan quota — Host half.
//
// Data source: the Zhipu usage monitor API that the official zai-coding-plugins
// "glm-plan-usage" plugin itself uses (zai-org/zai-coding-plugins):
//   GET {base}/api/monitor/usage/model-usage?startTime=..&endTime=..
//   GET {base}/api/monitor/usage/tool-usage?startTime=..&endTime=..
//   GET {base}/api/monitor/usage/quota/limit
// Auth: the coding-plan API key goes in the Authorization header verbatim
// (no "Bearer" prefix), exactly like the official script.
//
// The plugin exposes the same data two ways:
//   * the `glm_quota` agent tool (user asks any Bot "GLM 额度还有多少");
//   * a same-origin /api/glm-quota route for the composer widget.
import { defineTool } from '@deepseek-ai/dsh-tools'

export const inject = ['tools', 'connection', 'credentials']

const ROUTE = '/api/glm-quota'
const TOOL_OUTPUT = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] }

function pad(n) { return String(n).padStart(2, '0') }

function formatDateTime(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
    `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function formatMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return undefined
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function splitTimeWindow() {
  // Same window shape as the official script: yesterday at the current hour
  // through the end of the current hour → 24 whole hourly buckets.
  const now = new Date()
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, now.getHours(), 0, 0, 0)
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), 59, 59, 999)
  return { startTime: formatDateTime(start), endTime: formatDateTime(end) }
}

function classifyLimit(limit) {
  if (limit?.type === 'TIME_LIMIT') return 'mcp'
  if (limit?.type === 'TOKENS_LIMIT') {
    if (limit.number === 5 && limit.unit === 3) return 'fiveHour'
    if (limit.number === 1 && limit.unit === 6) return 'week'
    if (limit.number === 5) return 'fiveHour'
    if (limit.number === 1) return 'week'
  }
  return 'other'
}

function tokenPercent(limit) {
  const value = Number(limit?.percentage)
  if (!Number.isFinite(value) || value < 0 || value > 100) return undefined
  return value
}

function normalizeQuota(data) {
  const limits = Array.isArray(data?.limits) ? data.limits : []
  const out = {
    plan: typeof data?.level === 'string' ? data.level.toLowerCase() : undefined,
    fiveHour: undefined,
    week: undefined,
    mcp: undefined,
    otherLimits: [],
    raw: limits,
  }
  for (const limit of limits) {
    const kind = classifyLimit(limit)
    const reset = formatMs(limit?.nextResetTime)
    if (kind === 'fiveHour' || kind === 'week') {
      const used = tokenPercent(limit)
      const entry = { usedPercent: used, nextResetTime: reset }
      if (typeof used === 'number') entry.remainingPercent = Math.round((100 - used) * 10) / 10
      out[kind === 'fiveHour' ? 'fiveHour' : 'week'] = entry
    } else if (kind === 'mcp') {
      const usage = Number(limit?.usage)
      const used = Number(limit?.currentValue)
      out.mcp = {
        limit: Number.isFinite(usage) ? usage : undefined,
        used: Number.isFinite(used) ? used : undefined,
        remaining: Number.isFinite(Number(limit?.remaining)) ? Number(limit.remaining) : undefined,
        usedPercent: Number.isFinite(Number(limit?.percentage)) ? Number(limit.percentage) : undefined,
        nextResetTime: reset,
        details: Array.isArray(limit?.usageDetails)
          ? limit.usageDetails.map(d => ({ code: d.modelCode, usage: Number(d.usage) })).filter(d => d.usage > 0)
          : [],
      }
    } else {
      out.otherLimits.push(limit)
    }
  }
  return out
}

function normalizeUsage(modelData, toolData) {
  const usage = { totalCalls: undefined, totalTokens: undefined, models: [], tools: [] }
  const total = modelData?.totalUsage
  if (total) {
    usage.totalCalls = Number(total.totalModelCallCount)
    usage.totalTokens = Number(total.totalTokensUsage)
    usage.models = Array.isArray(total.modelSummaryList)
      ? total.modelSummaryList.map(m => ({ name: m.modelName, tokens: Number(m.totalTokens) }))
      : []
  }
  const toolTotal = toolData?.totalUsage
  if (toolTotal && Array.isArray(toolTotal.toolSummaryList)) {
    usage.tools = toolTotal.toolSummaryList.map(t => ({
      code: t.toolCode,
      name: t.toolNameI18n || t.toolName,
      calls: Number(t.totalUsageCount),
    })).filter(t => t.calls > 0)
  }
  return usage
}

// Zhipu answers a call it cannot authenticate with HTTP 401/403, or with HTTP 200
// and one of its 100x business codes: 1000 "身份验证失败" for a rejected key,
// 1001 for a missing Authorization header.
const AUTH_CODES = new Set([1000, 1001, 1002, 1004])

async function fetchMonitor(path, query, base, key) {
  const url = `${base}/api/monitor/usage${path}${query ?? ''}`
  const res = await fetch(url, {
    headers: { Authorization: key, 'Accept-Language': 'en-US,en', 'Content-Type': 'application/json' },
  })
  const text = await res.text()
  let json
  try { json = JSON.parse(text) } catch { json = undefined }
  const rejected = json === undefined || !res.ok || json.success === false
    || (json.code !== undefined && json.code !== 200)
  if (rejected) {
    const reason = json?.msg || json?.error?.message
      || (json === undefined ? `GLM 用量接口返回了非 JSON 内容（HTTP ${res.status}）`
        : `GLM 用量接口请求失败（HTTP ${res.status}）`)
    // `auth` separates a bad key from an outage for explainFailure().
    const auth = res.status === 401 || res.status === 403 || AUTH_CODES.has(Number(json?.code))
    throw Object.assign(new Error(reason), { auth })
  }
  return json.data
}

// The key is the model provider's own, so when Zhipu refuses it the fix is in
// DSH Settings → Models. A profile can list several references, so the message
// names the one that supplied the rejected key.
function explainFailure(error, source) {
  const reason = error?.message ?? String(error)
  if (!error?.auth) return new Error(`GLM 用量接口请求失败（引用名 ${source}）：${reason}`)
  // Zhipu's own messages end with a full stop; drop it before adding ours.
  const cause = reason.replace(/[。．.]+\s*$/, '')
  return new Error(`智谱未接受 API Key（引用名 ${source}）：${cause}。请到 DSH「设置 → 模型」检查智谱（GLM）供应商的 API Key 是否有效。`)
}

export function apply(ctx, config = {}) {
  const base = (config.baseUrl || 'https://open.bigmodel.cn').replace(/\/+$/, '')
  const cacheMs = Math.max(0, Number(config.cacheSeconds ?? 120) * 1000)

  // The key is the one the model provider itself uses, so it is stored in exactly
  // one place: DSH Settings → Models. This plugin holds only the *reference name*
  // (`apiKeyEnv` of the Zhipu model provider row) and resolves it through the
  // DSH credential service, the same way model calls do. That service already
  // layers the stored key over the process environment and `.env` files, so no
  // secret is read or duplicated here.
  const REF_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/
  const DEFAULT_REFS = ['ZAI_CODING_CN_API_KEY', 'ZHIPU_API_KEY']
  const referenceNames = () => {
    const names = []
    const add = (name) => {
      if (typeof name !== 'string') return
      const trimmed = name.trim()
      if (REF_PATTERN.test(trimmed) && !names.includes(trimmed)) names.push(trimmed)
    }
    add(config.apiKeyRef)
    if (Array.isArray(config.apiKeyRefs)) config.apiKeyRefs.forEach(add)
    DEFAULT_REFS.forEach(add)
    return names
  }

  // Per-operation resolution: a key rotated in Settings reaches the next query
  // without a restart. The value never leaves the Host.
  const resolveKey = async () => {
    for (const name of referenceNames()) {
      try {
        const hit = await ctx.credentials.resolve(name)
        const value = typeof hit === 'string' ? hit : hit?.value
        if (typeof value === 'string' && value.trim()) {
          return { key: value.trim(), source: name }
        }
      } catch { /* not configured under this name; try the next one */ }
    }
    return null
  }

  let cache = undefined // { key, at, value }
  let inflight = undefined

  // The cache entry records the key it was fetched with. A key that was removed
  // or rotated in Settings therefore never keeps serving the old account's
  // numbers: the entry is dropped and the next query is refused or refetched.
  const query = async (force = false) => {
    const found = await resolveKey()
    if (cache && (!found || cache.key !== found.key)) { cache = undefined; inflight = undefined }
    if (!found) {
      throw new Error(`未找到 GLM Coding Plan 的 API Key（已尝试引用名：${referenceNames().join('、')}）。请到 DSH「设置 → 模型」里为智谱（GLM）供应商填写 API Key；本插件与模型调用共用同一个 Key，无需在别处再保存一份。`)
    }
    if (!force && cache && Date.now() - cache.at < cacheMs) return cache.value
    if (!force && inflight) return inflight
    const { startTime, endTime } = splitTimeWindow()
    const query_ = `?startTime=${encodeURIComponent(startTime)}&endTime=${encodeURIComponent(endTime)}`
    inflight = (async () => {
      let quotaData, modelData, toolData
      try {
        ;[quotaData, modelData, toolData] = await Promise.all([
          fetchMonitor('/quota/limit', '', base, found.key),
          fetchMonitor('/model-usage', query_, base, found.key).catch(() => undefined),
          fetchMonitor('/tool-usage', query_, base, found.key).catch(() => undefined),
        ])
      } catch (error) {
        // A rejected key invalidates whatever an earlier key fetched.
        cache = undefined
        throw explainFailure(error, found.source)
      }
      const value = {
        ok: true,
        keySource: found.source,
        base,
        quota: normalizeQuota(quotaData),
        usage: normalizeUsage(modelData, toolData),
        fetchedAt: new Date().toISOString(),
      }
      cache = { key: found.key, at: Date.now(), value }
      return value
    })()
    try {
      return await inflight
    } finally {
      inflight = undefined
    }
  }

  const formatReport = (value) => {
    const q = value.quota || {}
    const u = value.usage || {}
    const lines = []
    lines.push(`GLM Coding Plan 套餐：${(q.plan || '未知档位').toUpperCase()}`)
    if (q.fiveHour && typeof q.fiveHour.usedPercent === 'number') {
      const f = q.fiveHour
      lines.push(`5 小时额度：已用 ${f.usedPercent}%${f.nextResetTime ? `，${f.nextResetTime} 重置` : ''}`)
    }
    if (q.week && typeof q.week.usedPercent === 'number') {
      const w = q.week
      lines.push(`周额度：已用 ${w.usedPercent}%${w.nextResetTime ? `，${w.nextResetTime} 重置` : ''}`)
    }
    if (q.mcp) {
      const m = q.mcp
      const counts = typeof m.used === 'number' && typeof m.limit === 'number' ? `已用 ${m.used}/${m.limit}` : typeof m.used === 'number' ? `已用 ${m.used}` : ''
      const detail = m.details?.length ? `（${m.details.map(d => `${d.code} ${d.usage}`).join(' · ')}）` : ''
      lines.push(`MCP 月度：${counts}${m.nextResetTime ? `，${m.nextResetTime} 重置` : ''}${detail}`)
    }
    if (typeof u.totalCalls === 'number' || typeof u.totalTokens === 'number') {
      const models = u.models?.length ? `（${u.models.map(m => `${m.name} ${m.tokens?.toLocaleString('en-US') ?? '?'} tok`).join(' · ')}）` : ''
      lines.push(`近 24 小时：${u.totalCalls?.toLocaleString('en-US') ?? '?'} 次调用 · ${u.totalTokens?.toLocaleString('en-US') ?? '?'} tokens${models}`)
    }
    if (u.tools?.length) {
      lines.push(`MCP 调用（近 24 小时）：${u.tools.map(t => `${t.name} ${t.calls}`).join(' · ')}`)
    }
    lines.push(`数据更新于：${new Date(value.fetchedAt).toLocaleString('zh-CN', { hour12: false })}`)
    return lines.join('\n')
  }

  // One operation, two callers: the agent tool and the widget route share `query`.
  ctx.tools.register(defineTool({
    name: 'glm_quota',
    description: 'Query the current GLM Coding Plan (Zhipu) subscription quota and usage: plan tier, the 5-hour and weekly quota used percent with reset times, monthly MCP tool usage, and the last-24h token usage. It uses the API key configured for the model provider in DSH Settings. Call it when the user asks about GLM / 智谱 套餐额度或用量.',
    parameters: {
      force: { type: 'boolean', description: 'Set true to skip the short cache and refresh from the API.' },
    },
    output: TOOL_OUTPUT,
    async execute(args) {
      const value = await query(Boolean(args?.force))
      return formatReport(value)
    },
  }))

  const ok = value => ({ ok: true, value })
  const fail = (message, code = 'glm-quota/error') => ({ ok: false, error: { code, message: String(message ?? 'request failed') } })

  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTE,
    methods: ['POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      let body
      try { body = await request.json() } catch { body = {} }
      let result
      if (body?.endpoint === 'quota') {
        try {
          result = ok(await query(Boolean(body?.payload?.force)))
        } catch (error) {
          result = fail(error?.message ?? String(error))
        }
      } else {
        result = fail(`Unknown endpoint ${body?.endpoint ?? ''}`, 'glm-quota/not-found')
      }
      return new Response(JSON.stringify(result), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  }), 'glm-quota: api route')
}
