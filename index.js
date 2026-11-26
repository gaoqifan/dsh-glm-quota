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
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const inject = ['tools', 'connection']

const ROUTE = '/api/glm-quota'
const TOOL_OUTPUT = { schema: { type: 'string' }, render: (_args, value) => [{ type: 'text', text: String(value) }] }

// Official plan credits (docs.bigmodel.cn/cn/coding-plan/overview, 2026-10):
// Lite 2,000/10,000 · Pro 12,000/60,000 · Max 28,000/140,000 (5h / week).
const PLAN_CREDITS = {
  lite: { fiveHour: 2000, week: 10000 },
  pro: { fiveHour: 12000, week: 60000 },
  max: { fiveHour: 28000, week: 140000 },
}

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
  // Absolute credits are an estimate derived from the documented plan tables.
  const credits = PLAN_CREDITS[out.plan]
  if (credits) {
    for (const [slot, limit] of [['fiveHour', credits.fiveHour], ['week', credits.week]]) {
      const entry = out[slot]
      if (entry && typeof entry.usedPercent === 'number') {
        entry.totalCredits = limit
        entry.usedCredits = Math.round(entry.usedPercent / 100 * limit)
        entry.remainingCredits = limit - entry.usedCredits
      }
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

async function fetchMonitor(path, query, base, key, signal) {
  const url = `${base}/api/monitor/usage${path}${query ?? ''}`
  const res = await fetch(url, {
    headers: { Authorization: key, 'Accept-Language': 'en-US,en', 'Content-Type': 'application/json' },
    signal,
  })
  const text = await res.text()
  let json
  try { json = JSON.parse(text) } catch { throw new Error(`GLM 用量接口返回了非 JSON 内容（HTTP ${res.status}）`) }
  if (!res.ok || json?.success === false || (json?.code !== undefined && json.code !== 200)) {
    throw new Error(json?.msg || json?.error?.message || `GLM 用量接口请求失败（HTTP ${res.status}）`)
  }
  return json.data
}

export function apply(ctx, config = {}) {
  const apiKeyEnvs = [
    ...(Array.isArray(config.apiKeyEnvs) ? config.apiKeyEnvs : []),
    config.apiKeyEnv,
    'ZHIPU_API_KEY',
    'ZAI_CODING_CN_API_KEY',
  ].filter(Boolean)
  const base = (config.baseUrl || 'https://open.bigmodel.cn').replace(/\/+$/, '')
  const cacheMs = Math.max(0, Number(config.cacheSeconds ?? 120) * 1000)

  // Environment first; $DSH_HOME/.env as the fallback, because the desktop Host
  // does not merge that file into process.env.
  const envFileKeys = () => {
    try {
      const home = process.env.DSH_HOME
      if (!home) return {}
      const text = readFileSync(join(home, '.env'), 'utf8')
      const out = {}
      for (const line of text.split(/\r?\n/)) {
        const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line)
        if (!match) continue
        out[match[1]] = match[2].replace(/^["']|["']$/g, '')
      }
      return out
    } catch { return {} }
  }

  const resolveKey = () => {
    const fromFile = envFileKeys()
    for (const name of apiKeyEnvs) {
      const direct = process.env[name]
      if (typeof direct === 'string' && direct.trim()) return { key: direct.trim(), env: name }
      const loaded = fromFile[name]
      if (typeof loaded === 'string' && loaded.trim()) return { key: loaded.trim(), env: `${name} ($DSH_HOME/.env)` }
    }
    return null
  }

  let cache = undefined // { at, value }
  let inflight = undefined

  const query = async (force = false) => {
    if (!force && cache && Date.now() - cache.at < cacheMs) return cache.value
    if (!force && inflight) return inflight
    const found = resolveKey()
    if (!found) {
      throw new Error(`未找到 GLM Coding Plan 的 API Key：请在环境变量 ${[...new Set(apiKeyEnvs)].join(' 或 ')} 之一配置（$DSH_HOME/.env 中的 ZHIPU_API_KEY 会在启动时注入）。`)
    }
    const { startTime, endTime } = splitTimeWindow()
    const query_ = `?startTime=${encodeURIComponent(startTime)}&endTime=${encodeURIComponent(endTime)}`
    inflight = (async () => {
      const [quotaData, modelData, toolData] = await Promise.all([
        fetchMonitor('/quota/limit', '', base, found.key).catch(error => { throw error }),
        fetchMonitor('/model-usage', query_, base, found.key).catch(() => undefined),
        fetchMonitor('/tool-usage', query_, base, found.key).catch(() => undefined),
      ])
      const value = {
        ok: true,
        keyEnv: found.env,
        base,
        quota: normalizeQuota(quotaData),
        usage: normalizeUsage(modelData, toolData),
        fetchedAt: new Date().toISOString(),
      }
      cache = { at: Date.now(), value }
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
      const credits = typeof f.totalCredits === 'number'
        ? `（约 ${f.usedCredits.toLocaleString('en-US')}/${f.totalCredits.toLocaleString('en-US')} 积分）` : ''
      lines.push(`5 小时额度：已用 ${f.usedPercent}%${credits}，剩余 ${f.remainingPercent}%${f.nextResetTime ? `，${f.nextResetTime} 重置` : ''}`)
    }
    if (q.week && typeof q.week.usedPercent === 'number') {
      const w = q.week
      const credits = typeof w.totalCredits === 'number'
        ? `（约 ${w.usedCredits.toLocaleString('en-US')}/${w.totalCredits.toLocaleString('en-US')} 积分）` : ''
      lines.push(`周额度：已用 ${w.usedPercent}%${credits}，剩余 ${w.remainingPercent}%${w.nextResetTime ? `，${w.nextResetTime} 重置` : ''}`)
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
    description: 'Query the current GLM Coding Plan (Zhipu) subscription quota and usage: plan tier, the 5-hour and weekly quota used/remaining percent with reset times (and estimated credits), monthly MCP tool usage, and the last-24h token usage. Call it when the user asks about GLM / 智谱 套餐额度、余额或用量.',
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
