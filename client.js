// GLM Coding Plan quota — Web client half.
// A compact quota pill in the composer dock; clicking it opens a popover that
// floats above the composer (absolute, no layout shift), like the built-in
// token-usage control. Esc or an outside click closes it.
window.__ModuleLoader__.load({
  id: '@local/glm-quota',
  factory(require) {
    const React = require('react')
    const { useState, useEffect, useCallback, useRef } = React
    const h = React.createElement

    const NAMESPACE = 'glm-quota'
    const ROUTE = 'api/glm-quota'
    const REFRESH_MS = 10 * 60 * 1000

    const ZH = {
      'GLM {plan} · 5h used {five} · week used {week}': 'GLM {plan} · 5小时已用 {five} · 周已用 {week}',
      'GLM quota': 'GLM 额度',
      'GLM Coding Plan': 'GLM Coding Plan',
      Refresh: '刷新',
      'Resets {time}': '{time} 重置',
      '5-hour quota': '5 小时额度',
      'Weekly quota': '周额度',
      'used {pct}': '已用 {pct}',
      'MCP this month': 'MCP 本月',
      'Last 24h': '近 24 小时',
      '{calls} calls · {tokens} tokens': '{calls} 次调用 · {tokens} tokens',
      'Updated {time}': '更新于 {time}',
      'Refresh failed. Showing data from {time}.': '刷新失败，显示的是 {time} 的数据。',
      'Query failed. Click to retry.': '查询失败，点击重试',
      'Loading…': '读取中…',
      'No quota data': '暂无额度数据',
    }

    const fill = (text, params) => params
      ? String(text).replace(/\{(\w+)\}/g, (m, name) => name in params ? String(params[name]) : m)
      : String(text)
    let bound = null
    const t = (key, params) => (bound ? bound(key, params) : fill(key, params))
    const isZh = () => {
      try {
        const locale = bound?.getLocale?.().active
        return typeof locale === 'string' ? locale.startsWith('zh') : true
      } catch { return true }
    }

    const fmtTime = (value) => {
      try {
        return new Date(value).toLocaleString(isZh() ? 'zh-CN' : 'en-US', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      } catch { return String(value) }
    }
    const fmtNum = (n) => (typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US') : '—')
    const fmtTokens = (n) => {
      if (typeof n !== 'number' || !Number.isFinite(n)) return '—'
      if (n >= 1e8) return `${(n / 1e8).toFixed(2)}亿`
      if (n >= 1e4) return `${(n / 1e4).toFixed(1)}万`
      return String(n)
    }
    const pct = (n) => (typeof n === 'number' && Number.isFinite(n) ? `${Math.round(n)}%` : '—')

    async function callQuota(force, signal) {
      const response = await fetch(ROUTE, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ endpoint: 'quota', payload: { force: Boolean(force) } }),
        signal,
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const result = await response.json()
      if (!result?.ok) throw new Error(result?.error?.message || 'request failed')
      return result.value
    }

    const RefreshIcon = () => h('svg', {
      width: 13, height: 13, viewBox: '0 0 16 16', 'aria-hidden': true,
      style: { display: 'block' },
    },
      h('path', {
        d: 'M8 2.5a5.5 5.5 0 1 0 5.28 4',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round',
      }),
      h('path', { d: 'M13.6 2.4v3.2h-3.2z', fill: 'currentColor' }))

    const WarnIcon = () => h('svg', {
      width: 13, height: 13, viewBox: '0 0 16 16', 'aria-hidden': true,
      style: { display: 'block', flexShrink: 0 },
    },
      h('path', {
        d: 'M8 2.2 15 14H1z',
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinejoin: 'round',
      }),
      h('path', { d: 'M8 6.2v3.4', fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }),
      h('circle', { cx: 8, cy: 11.9, r: 0.85, fill: 'currentColor' }))

    function Bar(props) {
      // Usage progress: the bar fills as the quota is consumed.
      const used = props.used
      const color = typeof used !== 'number'
        ? 'rgba(255, 255, 255, 0.35)'
        : used >= 90 ? 'var(--dsw-alias-state-error-primary)'
          : used >= 75 ? 'var(--dsw-alias-state-warn-primary)'
            : 'var(--dsw-alias-state-success-primary)'
      const width = typeof used === 'number' ? Math.max(0, Math.min(100, used)) : 0
      return h('div', {
        style: { height: 4, borderRadius: 2, backgroundColor: 'rgba(255, 255, 255, 0.14)', overflow: 'hidden', flex: 1, minWidth: 60 },
      }, h('div', { style: { height: '100%', width: `${width}%`, borderRadius: 2, backgroundColor: color } }))
    }

    // Text on the dark hovercard, matching the built-in card's white-on-#2C2C2E look.
    const CARD_TEXT = 'rgba(255, 255, 255, 0.92)'
    const CARD_TEXT_DIM = 'rgba(255, 255, 255, 0.55)'

    function BarRow(props) {
      return h('div', null,
        h('div', {
          style: { display: 'flex', alignItems: 'baseline', gap: '8px', marginBottom: '4px' },
        },
          h('span', { style: { color: CARD_TEXT_DIM, fontSize: '11px', flexShrink: 0 } }, props.label),
          h('span', {
            style: { color: CARD_TEXT, fontSize: '11px', marginLeft: 'auto', textAlign: 'right' },
          }, props.value)),
        h(Bar, { used: props.used }))
    }

    function LineRow(props) {
      return h('div', {
        style: { display: 'flex', alignItems: 'baseline', gap: '8px' },
      },
        h('span', { style: { color: CARD_TEXT_DIM, fontSize: '11px', flexShrink: 0 } }, props.label),
        h('span', {
          style: { color: CARD_TEXT, fontSize: '11px', marginLeft: 'auto', textAlign: 'right' },
        }, props.value))
    }

    function QuotaWidget() {
      const [data, setData] = useState(null)
      const [error, setError] = useState(null)
      const [loading, setLoading] = useState(false)
      const [open, setOpen] = useState(false)
      const mounted = useRef(true)
      const rootRef = useRef(null)

      const load = useCallback(async (force) => {
        setLoading(true)
        try {
          const value = await callQuota(force)
          if (!mounted.current) return
          setData(value)
          setError(null)
        } catch (e) {
          if (!mounted.current) return
          if (e?.name === 'AbortError') return
          setError(e?.message || String(e))
        } finally {
          if (mounted.current) setLoading(false)
        }
      }, [])

      useEffect(() => {
        mounted.current = true
        void load(false)
        const timer = setInterval(() => { void load(false) }, REFRESH_MS)
        return () => { mounted.current = false; clearInterval(timer) }
      }, [load])

      // The popover closes on Escape and on any pointerdown outside it.
      useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          if (rootRef.current && !rootRef.current.contains(event.target)) setOpen(false)
        }
        const onKeyDown = (event) => { if (event.key === 'Escape') setOpen(false) }
        document.addEventListener('pointerdown', onPointerDown, true)
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('pointerdown', onPointerDown, true)
          document.removeEventListener('keydown', onKeyDown, true)
        }
      }, [open])

      const quota = data?.quota
      const five = quota?.fiveHour
      const week = quota?.week
      const mcp = quota?.mcp
      const usage = data?.usage
      const plan = (quota?.plan || '?').toUpperCase()

      const used = five?.usedPercent
      const tone = typeof used !== 'number'
        ? 'var(--dsw-alias-label-secondary)'
        : used >= 90 ? 'var(--dsw-alias-state-error-primary)'
          : used >= 75 ? 'var(--dsw-alias-state-warn-primary)'
            : 'var(--dsw-alias-label-secondary)'

      const summary = t('GLM {plan} · 5h used {five} · week used {week}', {
        plan, five: pct(five?.usedPercent), week: pct(week?.usedPercent),
      })

      // Data from an earlier successful load can outlive the key that fetched it.
      // Once a refresh fails the numbers are no longer current, so the pill says so
      // instead of keeping the old figures as if nothing had happened.
      const stale = Boolean(error) && Boolean(data)
      const updated = t('Updated {time}', { time: data ? fmtTime(data.fetchedAt) : '—' })
      const staleNotice = stale
        ? `${t('Refresh failed. Showing data from {time}.', { time: fmtTime(data.fetchedAt) })}\n${error}`
        : null

      // No data yet: show why. Host messages are already in the user's language
      // and say where to fix the problem, so the real reason is worth the space.
      if (error && !data) {
        const hint = error.length > 60 ? `${error.slice(0, 60)}…` : error
        return h('button', {
          type: 'button',
          onClick: () => { void load(true) },
          title: `${error}\n${t('Query failed. Click to retry.')}`,
          style: {
            all: 'unset', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px',
            fontSize: '12px', padding: '2px 8px', borderRadius: 999, maxWidth: '100%',
            color: 'var(--dsw-alias-state-error-primary)',
            border: '1px solid var(--dsw-alias-border-l1)',
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          },
        }, `${t('GLM quota')}: ${hint}`)
      }

      const popover = open ? h('div', {
        role: 'dialog',
        'aria-label': t('GLM Coding Plan'),
        // Same recipe as the built-in hovercard (_card_…: #2C2C2E, no border,
        // radius-lg, shadow-lv3), so the two cards look identical.
        style: {
          position: 'absolute',
          bottom: 'calc(100% + 8px)',
          right: 0,
          zIndex: 100,
          boxSizing: 'border-box',
          width: '300px',
          maxWidth: 'calc(100vw - 48px)',
          display: 'flex', flexDirection: 'column', gap: '10px',
          padding: '12px 16px',
          borderRadius: 'var(--dsw-radius-lg, 10px)',
          backgroundColor: '#2C2C2E',
          boxShadow: 'var(--dsw-shadow-lv3, 0 12px 32px rgba(0, 0, 0, 0.24))',
        },
      },
        h('div', {
          style: { display: 'flex', alignItems: 'baseline', gap: '8px' },
        },
          h('span', {
            style: { color: CARD_TEXT, fontSize: '12px', fontWeight: 600 },
          }, `${t('GLM Coding Plan')} · ${plan}`),
          h('span', {
            style: { color: CARD_TEXT_DIM, fontSize: '11px', marginLeft: 'auto' },
          }, loading ? t('Loading…') : updated)),
        stale ? h('div', {
          role: 'alert',
          style: { display: 'flex', flexDirection: 'column', gap: '2px' },
        },
          h('span', {
            style: { color: 'var(--dsw-alias-state-warn-primary)', fontSize: '11px', lineHeight: '16px' },
          }, t('Refresh failed. Showing data from {time}.', { time: fmtTime(data.fetchedAt) })),
          h('span', { style: { color: CARD_TEXT_DIM, fontSize: '11px', lineHeight: '16px' } }, error)) : null,
        five ? h(BarRow, {
          label: t('5-hour quota'),
          value: `${t('used {pct}', { pct: pct(five.usedPercent) })}${five.nextResetTime ? ' · ' + t('Resets {time}', { time: five.nextResetTime }) : ''}`,
          used: five.usedPercent,
        }) : null,
        week ? h(BarRow, {
          label: t('Weekly quota'),
          value: `${t('used {pct}', { pct: pct(week.usedPercent) })}${week.nextResetTime ? ' · ' + t('Resets {time}', { time: week.nextResetTime }) : ''}`,
          used: week.usedPercent,
        }) : null,
        mcp ? h(LineRow, {
          label: t('MCP this month'),
          value: `${fmtNum(mcp.used)} / ${fmtNum(mcp.limit)}${mcp.nextResetTime ? ' · ' + t('Resets {time}', { time: mcp.nextResetTime }) : ''}${mcp.details?.length ? `（${mcp.details.map(d => `${d.code} ${d.usage}`).join(' · ')}）` : ''}`,
        }) : null,
        typeof usage?.totalCalls === 'number' || typeof usage?.totalTokens === 'number' ? h(LineRow, {
          label: t('Last 24h'),
          value: t('{calls} calls · {tokens} tokens', { calls: fmtNum(usage.totalCalls), tokens: fmtTokens(usage.totalTokens) })
            + (usage.models?.length ? `（${usage.models.map(m => `${m.name} ${fmtTokens(m.tokens)}`).join(' · ')}）` : ''),
        }) : null,
      ) : null

      return h('div', {
        ref: rootRef,
        style: { position: 'relative', display: 'inline-flex', alignItems: 'center', gap: '6px', minHeight: '22px' },
      },
        popover,
        h('button', {
          type: 'button',
          onClick: () => { setOpen(v => !v) },
          'aria-expanded': open,
          'aria-haspopup': 'dialog',
          title: stale ? staleNotice : loading ? t('Loading…') : updated,
          style: {
            all: 'unset', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px',
            padding: '2px 8px', borderRadius: 999, fontSize: '12px', lineHeight: '18px',
            color: stale ? 'var(--dsw-alias-state-warn-primary)' : tone, backgroundColor: 'transparent',
            border: '1px solid var(--dsw-alias-border-l1)',
          },
        }, stale ? h(WarnIcon) : null, loading ? `${summary} …` : summary),
        h('button', {
          type: 'button',
          onClick: () => { void load(true) },
          'aria-label': t('Refresh'),
          title: t('Refresh'),
          style: {
            all: 'unset', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            width: '22px', height: '22px', borderRadius: 6, color: 'var(--dsw-alias-label-secondary)',
          },
        }, h(RefreshIcon)))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        if (ctx.effect) {
          ctx.effect(() => {
            // 'locale' is declared in inject: the loader defers this plugin until
            // the service is provided (it appears asynchronously after the native
            // IPC bootstrap) and re-runs this effect if the service bounces.
            // The previous ctx.get('locale') one-shot lookup raced that and lost.
            const locale = ctx.locale
            if (!locale || typeof locale.register !== 'function' || typeof locale.bind !== 'function') return () => {}
            bound = locale.bind(NAMESPACE)
            const off = locale.register(NAMESPACE, 'zh', ZH)
            return () => { bound = null; if (typeof off === 'function') off() }
          }, 'glm-quota: locale')
        }
        ctx.slots.inject('conversation.composer.dock', () => ctx.slots.register({
          name: 'conversation.composer.dock', id: 'glm-quota', order: 40,
        }, QuotaWidget))
      },
    }
  },
})
