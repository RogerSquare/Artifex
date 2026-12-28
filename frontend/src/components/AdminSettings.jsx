import { useState, useEffect, useCallback } from 'react'
import { ArrowLeft, Users, HardDrives, Image, FilmStrip, Heart, Shield, ShieldSlash, Trash, ArrowCounterClockwise, Prohibit, Key, CircleNotch, Check, ArrowClockwise, ShareNetwork, Globe, Plus, X, EyeSlash, SquaresFour, List, CaretDown, CaretRight } from '@phosphor-icons/react'
import { API_URL } from '../config'
import { useAuth } from '../context/AuthContext'
import usePeerHealth from '../hooks/usePeerHealth'

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'content', label: 'Content' },
  { id: 'users', label: 'Users' },
  { id: 'ml', label: 'ML' },
  { id: 'federation', label: 'Federation' },
]

const formatSize = (bytes) => {
  if (!bytes) return '0 B'
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1073741824) return `${(bytes / 1048576).toFixed(1)} MB`
  return `${(bytes / 1073741824).toFixed(2)} GB`
}

const Badge = ({ color = 'accent', children }) => (
  <span className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-md bg-${color}/10 text-${color}`}>{children}</span>
)

const ActionBtn = ({ onClick, loading, color = 'accent', children }) => (
  <button onClick={onClick} disabled={loading} className={`h-8 px-4 bg-${color} text-white rounded-lg text-[12px] font-semibold hover:bg-${color}/80 transition-colors shrink-0 flex items-center gap-1.5 disabled:opacity-50`}>
    {loading && <CircleNotch className="w-3 h-3 animate-spin" />}
    {children}
  </button>
)

// ─── Overview Tab ───
function OverviewTab({ stats }) {
  const [health, setHealth] = useState(null)

  useEffect(() => {
    fetch(`${API_URL}/health`).then(r => r.json()).then(setHealth).catch(() => {})
  }, [])

  if (!stats) return null

  return (
    <div className="space-y-6">
      {/* Stat cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {[
          { label: 'Users', value: stats.users, icon: Users },
          { label: 'Images', value: stats.images, icon: Image },
          { label: 'Videos', value: stats.videos, icon: FilmStrip },
          { label: 'Favorites', value: stats.favorites, icon: Heart },
          { label: 'Storage', value: formatSize(stats.storage), icon: HardDrives },
        ].map(s => (
          <div key={s.label} className="bg-bg-card rounded-2xl p-4 text-center">
            <s.icon className="w-5 h-5 text-text-muted mx-auto mb-2" />
            <p className="text-xl font-bold text-text">{s.value}</p>
            <p className="text-[11px] text-text-muted mt-0.5">{s.label}</p>
          </div>
        ))}
      </div>

      {/* System health (was the System tab's readout) */}
      {health && (
        <div>
          <h3 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide mb-3">System Health</h3>
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-bg-card rounded-xl p-4 text-center">
              <p className="text-xl font-bold text-green">{Math.floor(health.uptime / 60)}m</p>
              <p className="text-[11px] text-text-muted mt-1">Uptime</p>
            </div>
            <div className="bg-bg-card rounded-xl p-4 text-center">
              <p className="text-xl font-bold text-text">{health.images}</p>
              <p className="text-[11px] text-text-muted mt-1">Total Images</p>
            </div>
            <div className="bg-bg-card rounded-xl p-4 text-center">
              <p className="text-xl font-bold text-accent">OK</p>
              <p className="text-[11px] text-text-muted mt-1">Status</p>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Audit Log Tab ───
function AuditTab({ authHeaders }) {
  const [logs, setLogs] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [filter, setFilter] = useState('')
  const [offset, setOffset] = useState(0)

  const fetchLogs = useCallback(async (off = 0) => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ limit: 50, offset: off })
      if (filter) params.set('action', filter)
      const res = await fetch(`${API_URL}/admin/audit?${params}`, { headers: authHeaders })
      if (res.ok) {
        const data = await res.json()
        setLogs(off === 0 ? data.logs : prev => [...prev, ...data.logs])
        setTotal(data.total)
      }
    } catch {}
    setLoading(false)
  }, [authHeaders, filter])

  // eslint-disable-next-line react-hooks/set-state-in-effect -- reset paging when filter changes
  useEffect(() => { setOffset(0); fetchLogs(0) }, [fetchLogs])

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <select value={filter} onChange={e => setFilter(e.target.value)} className="h-7 bg-white/[0.06] rounded-md px-2.5 text-[12px] font-medium text-text-secondary cursor-pointer focus:outline-none appearance-none">
          <option value="">All Actions</option>
          <option value="user.">Auth</option>
          <option value="image.">Images</option>
          <option value="admin.">Admin</option>
        </select>
        <span className="text-[12px] text-text-muted ml-auto">{total} entries</span>
      </div>

      <div className="bg-bg-card rounded-2xl overflow-hidden divide-y divide-white/[0.04]">
        {logs.map(log => (
          <div key={log.id} className="px-4 py-3 flex items-start gap-3">
            <span className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded-md shrink-0 mt-0.5
              ${log.action.includes('delete') || log.action.includes('purge') || log.action.includes('disable') ? 'bg-red/10 text-red' :
                log.action.includes('upload') || log.action.includes('register') || log.action.includes('enable') ? 'bg-green/10 text-green' :
                log.action.includes('login') || log.action.includes('password') ? 'bg-accent/10 text-accent' :
                'bg-yellow/10 text-yellow'}`}
            >{log.action}</span>
            <div className="flex-1 min-w-0">
              <span className="text-[13px] text-text">{log.username || 'system'}</span>
              {log.resource_type && <span className="text-[11px] text-text-muted ml-2">{log.resource_type}:{log.resource_id}</span>}
              {log.details && <p className="text-[11px] text-text-muted/60 mt-0.5 truncate">{log.details}</p>}
            </div>
            <div className="text-right shrink-0">
              <p className="text-[11px] text-text-muted">{new Date(log.created_at).toLocaleDateString()}</p>
              <p className="text-[10px] text-text-muted/60">{new Date(log.created_at).toLocaleTimeString()}</p>
            </div>
          </div>
        ))}
        {logs.length === 0 && !loading && <div className="px-4 py-8 text-center text-[13px] text-text-muted">No audit entries</div>}
      </div>

      {logs.length < total && (
        <button onClick={() => { const next = offset + 50; setOffset(next); fetchLogs(next) }} disabled={loading} className="w-full py-2 text-[13px] text-accent hover:text-accent-hover transition-colors">
          {loading ? 'Loading...' : 'Load More'}
        </button>
      )}
    </div>
  )
}

// ─── Job Queue Tab ───
function JobsTab({ authHeaders }) {
  const [stats, setStats] = useState(null)
  const [loading, setLoading] = useState(false)

  const fetchStats = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/tags/jobs/stats`, { headers: authHeaders })
      if (res.ok) setStats(await res.json())
    } catch {}
  }, [authHeaders])

  // eslint-disable-next-line react-hooks/set-state-in-effect -- standard data-fetch + polling effect
  useEffect(() => { fetchStats(); const t = setInterval(fetchStats, 5000); return () => clearInterval(t) }, [fetchStats])

  const retryFailed = async () => {
    setLoading(true)
    await fetch(`${API_URL}/tags/jobs/retry`, { method: 'POST', headers: authHeaders })
    await fetchStats()
    setLoading(false)
  }

  const cleanup = async () => {
    setLoading(true)
    await fetch(`${API_URL}/tags/jobs/cleanup`, { method: 'DELETE', headers: authHeaders })
    await fetchStats()
    setLoading(false)
  }

  if (!stats) return <div className="text-center py-8 text-text-muted">Loading...</div>

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-4 gap-3">
        {[
          { label: 'Pending', value: stats.pending, color: 'text-yellow' },
          { label: 'Processing', value: stats.processing, color: 'text-accent' },
          { label: 'Completed', value: stats.done, color: 'text-green' },
          { label: 'Failed', value: stats.failed, color: 'text-red' },
        ].map(s => (
          <div key={s.label} className="bg-bg-card rounded-xl p-4 text-center">
            <p className={`text-2xl font-bold ${s.color}`}>{s.value}</p>
            <p className="text-[11px] text-text-muted mt-1">{s.label}</p>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-3">
        {stats.failed > 0 && (
          <ActionBtn onClick={retryFailed} loading={loading} color="accent">
            <ArrowClockwise className="w-3.5 h-3.5" /> Retry {stats.failed} Failed
          </ActionBtn>
        )}
        {stats.done > 0 && (
          <ActionBtn onClick={cleanup} loading={loading} color="accent">
            <Trash className="w-3.5 h-3.5" /> Clean {stats.done} Completed
          </ActionBtn>
        )}
        <span className="text-[12px] text-text-muted ml-auto">Auto-refreshing every 5s</span>
      </div>
    </div>
  )
}

// ─── Users Tab ───
function UsersTab({ authHeaders }) {
  const [users, setUsers] = useState([])
  const [resetPasswordId, setResetPasswordId] = useState(null)
  const [newPassword, setNewPassword] = useState('')
  const [confirmAction, setConfirmAction] = useState(null)
  // Clearing someone's 2FA is gated on the acting admin's own password.
  const [reset2faId, setReset2faId] = useState(null)
  const [adminPassword, setAdminPassword] = useState('')
  const [reset2faError, setReset2faError] = useState('')

  const fetchUsers = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/admin/users`, { headers: authHeaders })
      if (res.ok) setUsers(await res.json())
    } catch {}
  }, [authHeaders])

  // eslint-disable-next-line react-hooks/set-state-in-effect -- standard data-fetch on mount
  useEffect(() => { fetchUsers() }, [fetchUsers])

  const handleAction = async (type, userId) => {
    try {
      if (type === 'role') {
        const u = users.find(u => u.id === userId)
        await fetch(`${API_URL}/admin/users/${userId}/role`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders }, body: JSON.stringify({ role: u.role === 'admin' ? 'member' : 'admin' }) })
      } else if (type === 'disable') {
        await fetch(`${API_URL}/admin/users/${userId}/disable`, { method: 'PUT', headers: authHeaders })
      } else if (type === 'purge') {
        await fetch(`${API_URL}/admin/users/${userId}/data`, { method: 'DELETE', headers: authHeaders })
      } else if (type === 'delete') {
        await fetch(`${API_URL}/admin/users/${userId}?purge=true`, { method: 'DELETE', headers: authHeaders })
      } else if (type === 'reset-password') {
        if (!newPassword || newPassword.length < 8) return
        await fetch(`${API_URL}/admin/users/${userId}/reset-password`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders }, body: JSON.stringify({ newPassword }) })
        setResetPasswordId(null); setNewPassword('')
      }
      setConfirmAction(null)
      fetchUsers()
    } catch {}
  }

  const reset2fa = async (userId) => {
    setReset2faError('')
    try {
      const res = await fetch(`${API_URL}/admin/users/${userId}/2fa/reset`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ password: adminPassword }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) return setReset2faError(data.error || 'Could not reset')
      setReset2faId(null)
      setAdminPassword('')
      fetchUsers()
    } catch {
      setReset2faError('Could not reset')
    }
  }

  return (
    <>
      <div className="bg-bg-card rounded-2xl overflow-hidden divide-y divide-white/[0.04]">
        {users.map(u => (
          <div key={u.id} className="px-5 py-4">
            <div className="flex items-center gap-3">
              <div className={`w-9 h-9 rounded-full flex items-center justify-center text-[13px] font-bold shrink-0 ${u.disabled ? 'bg-red/10 text-red' : 'bg-accent/10 text-accent'}`}>
                {(u.display_name || u.username).charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-[14px] font-medium text-text">{u.display_name || u.username}</span>
                  <Badge color={u.role === 'admin' ? 'orange' : 'text-muted'}>{u.role}</Badge>
                  {u.disabled && <Badge color="red">Disabled</Badge>}
                  {u.totp_enabled && <Badge color="green">2FA</Badge>}
                </div>
                <div className="flex items-center gap-3 mt-0.5 text-[11px] text-text-muted">
                  <span>@{u.username}</span>
                  <span>{u.image_count} items</span>
                  <span>{formatSize(u.storage_used)}</span>
                  {u.last_login && <span>Last: {new Date(u.last_login).toLocaleDateString()}</span>}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button onClick={() => handleAction('role', u.id)} className="p-1.5 rounded-md text-text-muted hover:text-text hover:bg-white/[0.06] transition-all" title="Toggle role"><Shield className="w-4 h-4" /></button>
                <button onClick={() => setResetPasswordId(resetPasswordId === u.id ? null : u.id)} className="p-1.5 rounded-md text-text-muted hover:text-text hover:bg-white/[0.06] transition-all" title="Reset password"><Key className="w-4 h-4" /></button>
                {u.totp_enabled && (
                  <button
                    onClick={() => { setReset2faId(reset2faId === u.id ? null : u.id); setAdminPassword(''); setReset2faError('') }}
                    className="p-1.5 rounded-md text-text-muted hover:text-yellow hover:bg-yellow/10 transition-all"
                    title="Reset two-factor authentication"
                  >
                    <ShieldSlash className="w-4 h-4" />
                  </button>
                )}
                <button onClick={() => handleAction('disable', u.id)} className={`p-1.5 rounded-md transition-all ${u.disabled ? 'text-green hover:bg-green/10' : 'text-text-muted hover:text-yellow hover:bg-yellow/10'}`} title={u.disabled ? 'Enable' : 'Disable'}><Prohibit className="w-4 h-4" /></button>
                <button onClick={() => setConfirmAction({ type: 'purge', userId: u.id, username: u.username })} className="p-1.5 rounded-md text-text-muted hover:text-orange hover:bg-orange/10 transition-all" title="Purge data"><ArrowCounterClockwise className="w-4 h-4" /></button>
                <button onClick={() => setConfirmAction({ type: 'delete', userId: u.id, username: u.username })} className="p-1.5 rounded-md text-text-muted hover:text-red hover:bg-red/10 transition-all" title="Delete account"><Trash className="w-4 h-4" /></button>
              </div>
            </div>
            {reset2faId === u.id && (
              <div className="mt-3 ml-12">
                <p className="text-[12px] text-text-muted mb-2">
                  Clears 2FA for <span className="text-text font-medium">@{u.username}</span>, letting them sign in with a password alone. Confirm with <span className="text-text font-medium">your</span> password.
                </p>
                <div className="flex items-center gap-2">
                  <input type="password" value={adminPassword} onChange={e => setAdminPassword(e.target.value)} placeholder="Your password" className="h-8 flex-1 max-w-[240px] bg-bg-elevated rounded-lg px-3 text-[13px] text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-accent/30" autoFocus />
                  <button onClick={() => reset2fa(u.id)} disabled={!adminPassword} className="h-8 px-3 bg-yellow text-white rounded-lg text-[12px] font-semibold hover:opacity-90 disabled:opacity-40 transition-all">Reset 2FA</button>
                </div>
                {reset2faError && <p className="text-[12px] text-red mt-1.5">{reset2faError}</p>}
              </div>
            )}
            {resetPasswordId === u.id && (
              <div className="flex items-center gap-2 mt-3 ml-12">
                <input type="password" value={newPassword} onChange={e => setNewPassword(e.target.value)} placeholder="New password (min 8 chars)" className="h-8 flex-1 max-w-[240px] bg-bg-elevated rounded-lg px-3 text-[13px] text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-accent/30" autoFocus />
                <button onClick={() => handleAction('reset-password', u.id)} className="h-8 px-3 bg-accent text-white rounded-lg text-[12px] font-semibold hover:bg-accent-hover transition-colors">Reset</button>
                <button onClick={() => { setResetPasswordId(null); setNewPassword('') }} className="text-[12px] text-text-muted hover:text-text transition-colors">Cancel</button>
              </div>
            )}
          </div>
        ))}
      </div>

      {confirmAction && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4" onClick={() => setConfirmAction(null)}>
          <div className="bg-bg-card rounded-2xl shadow-2xl shadow-black/50 w-full max-w-sm p-6 border border-white/[0.06] text-center" onClick={e => e.stopPropagation()}>
            <p className="text-[15px] font-semibold text-text mb-2">{confirmAction.type === 'purge' ? 'Purge All Data' : 'Delete Account'}</p>
            <p className="text-[13px] text-text-secondary mb-5">
              {confirmAction.type === 'purge'
                ? `Delete all images/videos by @${confirmAction.username}? Account will remain.`
                : `Permanently delete @${confirmAction.username} and all their data?`}
            </p>
            <div className="flex items-center justify-center gap-2">
              <button onClick={() => setConfirmAction(null)} className="h-9 px-4 rounded-xl text-[13px] font-medium text-text-secondary hover:text-text hover:bg-white/[0.06] transition-all">Cancel</button>
              <button onClick={() => handleAction(confirmAction.type, confirmAction.userId)} className="h-9 px-4 bg-red text-white rounded-xl text-[13px] font-semibold hover:bg-red/80 transition-colors">
                {confirmAction.type === 'purge' ? 'Purge' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}

// Tag manager — usage counts, rename/merge, cleanup, and per-tag NSFW rule
// toggles (any tag flipped on counts as NSFW for moderation + safe mode)
function TagManagerSection({ authHeaders }) {
  const [tags, setTags] = useState([])
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [nsfwRules, setNsfwRules] = useState([])

  const load = useCallback(async (q = '') => {
    try {
      const res = await fetch(`${API_URL}/tags/manage${q ? `?q=${encodeURIComponent(q)}` : ''}`, { headers: authHeaders })
      if (res.ok) { const d = await res.json(); setTags(d.tags || []) }
    } catch { /* ignore */ }
  }, [authHeaders])

  // eslint-disable-next-line react-hooks/set-state-in-effect -- data fetch on mount
  useEffect(() => { load() }, [load])
  useEffect(() => {
    fetch(`${API_URL}/tags/settings`, { headers: authHeaders }).then(r => r.json())
      .then(d => setNsfwRules(d.nsfw_tags || [])).catch(() => {})
  }, [authHeaders])

  const saveRules = async (list) => {
    setNsfwRules(list)
    await fetch(`${API_URL}/tags/settings`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ nsfw_tags: list })
    })
  }

  const toggleNsfwRule = (name) => {
    const has = nsfwRules.includes(name)
    saveRules(has ? nsfwRules.filter(n => n !== name) : [...nsfwRules, name])
  }

  // Rule names with no matching tag row (e.g. defaults before any image
  // carries them) — shown as removable chips so they stay visible/editable
  const tagNames = new Set(tags.map(t => t.name))
  const detachedRules = nsfwRules.filter(n => !tagNames.has(n))

  const rename = async (tag) => {
    const name = window.prompt(`Rename "${tag.name}" (${tag.category}) to:`, tag.name)
    if (!name || name.trim().toLowerCase() === tag.name) return
    await fetch(`${API_URL}/tags/${tag.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders }, body: JSON.stringify({ name }) })
    load(query)
  }

  const merge = async (tag) => {
    const targetName = window.prompt(`Merge "${tag.name}" into which tag? (name in category "${tag.category}")`)
    if (!targetName) return
    const target = tags.find(t => t.name === targetName.trim().toLowerCase() && t.category === tag.category && t.id !== tag.id)
    if (!target) { window.alert(`No tag "${targetName}" found in category "${tag.category}" — check the list.`) ; return }
    await fetch(`${API_URL}/tags/merge`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders }, body: JSON.stringify({ from_ids: [tag.id], into_id: target.id }) })
    load(query)
  }

  const remove = async (tag) => {
    if (!window.confirm(`Delete tag "${tag.name}" from all ${tag.usage_count} images?`)) return
    await fetch(`${API_URL}/tags/${tag.id}`, { method: 'DELETE', headers: authHeaders })
    load(query)
  }

  const sweepOrphans = async () => {
    setBusy(true)
    try {
      const res = await fetch(`${API_URL}/tags/orphans`, { method: 'DELETE', headers: authHeaders })
      const d = await res.json()
      window.alert(`Removed ${d.removed} unused tags`)
    } catch { /* ignore */ }
    setBusy(false)
    load(query)
  }

  return (
    <div>
      <div className="flex items-center gap-2 mb-3 flex-wrap">
        <input
          type="text" value={query} placeholder="Filter tags..."
          onChange={e => { setQuery(e.target.value); load(e.target.value) }}
          className="flex-1 max-w-[240px] h-8 bg-bg-elevated rounded-lg px-3 text-[13px] text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-accent/30"
        />
        <div className="flex-1" />
        {/* NSFW rule names that exist only as rules (no tag row yet) */}
        {detachedRules.map(name => (
          <span key={name} className="h-7 px-2 rounded-md bg-red/10 text-red text-[11px] font-medium flex items-center gap-1 shrink-0" title="NSFW rule (no tag with this name yet)">
            <EyeSlash className="w-3 h-3" /> {name}
            <button onClick={() => toggleNsfwRule(name)} className="hover:text-white transition-colors"><X className="w-3 h-3" /></button>
          </span>
        ))}
        <button onClick={sweepOrphans} disabled={busy} className="h-8 px-3 rounded-lg text-[12px] font-medium text-text-secondary hover:text-text bg-white/[0.06] disabled:opacity-40 transition-all shrink-0">
          Sweep unused tags
        </button>
      </div>
      <p className="text-[11px] text-text-muted/70 mb-2">The <EyeSlash className="w-3 h-3 inline" /> toggle marks a tag as an NSFW rule — flagged items appear in Moderation and blur for viewers with safe mode on.</p>
      <div className="bg-bg-card rounded-2xl overflow-hidden divide-y divide-white/[0.04] max-h-[420px] overflow-y-auto">
        {tags.length === 0 ? (
          <p className="text-[13px] text-text-muted text-center py-6">No tags{query ? ' match' : ''}</p>
        ) : tags.map(tag => (
          <div key={tag.id} className="px-4 py-2.5 flex items-center gap-3">
            <button
              onClick={() => toggleNsfwRule(tag.name)}
              className={`p-1 rounded-md transition-all shrink-0 ${nsfwRules.includes(tag.name) ? 'text-red bg-red/10' : 'text-text-muted/40 hover:text-text-secondary'}`}
              title={nsfwRules.includes(tag.name) ? 'NSFW rule — click to remove' : 'Mark as NSFW rule'}
            >
              <EyeSlash className="w-3.5 h-3.5" />
            </button>
            <span className="text-[13px] text-text truncate">{tag.name}</span>
            <span className="text-[10px] uppercase text-text-muted bg-white/[0.05] rounded px-1.5 py-0.5 shrink-0">{tag.category}</span>
            <span className="text-[11px] text-text-muted tabular-nums shrink-0">{tag.usage_count}</span>
            <div className="flex-1" />
            <button onClick={() => rename(tag)} className="text-[11px] font-medium text-text-secondary hover:text-accent transition-colors shrink-0">Rename</button>
            <button onClick={() => merge(tag)} className="text-[11px] font-medium text-text-secondary hover:text-accent transition-colors shrink-0">Merge</button>
            <button onClick={() => remove(tag)} className="text-[11px] font-medium text-text-secondary hover:text-red transition-colors shrink-0">Delete</button>
          </div>
        ))}
      </div>
    </div>
  )
}

// ─── Content Moderation Tab ───
function ModerationTab({ authHeaders }) {
  const [flagged, setFlagged] = useState([])
  const [preview, setPreview] = useState(null)
  const [loading, setLoading] = useState(true)
  // Collapsed by default — flagged content stays hidden until deliberately opened
  const [expanded, setExpanded] = useState(false)
  const [viewMode, setViewMode] = useState('grid')

  useEffect(() => {
    (async () => {
      try {
        // All local content matching the NSFW rules (detector rating OR
        // admin-listed tags), regardless of owner/visibility
        const res = await fetch(`${API_URL}/images/moderation?limit=100`, { headers: authHeaders })
        if (res.ok) { const d = await res.json(); setFlagged(d.images || []) }
      } catch {}
      setLoading(false)
    })()
  }, [authHeaders])

  const remove = async (img) => {
    if (!window.confirm(`Delete "${img.title || img.original_name}"? This cannot be undone.`)) return
    await fetch(`${API_URL}/images/${img.id}`, { method: 'DELETE', headers: authHeaders })
    setFlagged(prev => prev.filter(i => i.id !== img.id))
  }

  if (loading) return <div className="text-center py-8 text-text-muted">Loading...</div>

  return (
    <div className="space-y-4">
      <div className="bg-bg-card rounded-2xl">
        <button onClick={() => setExpanded(e => !e)} className="w-full px-5 py-4 flex items-center gap-3 text-left">
          {expanded ? <CaretDown className="w-4 h-4 text-text-muted shrink-0" /> : <CaretRight className="w-4 h-4 text-text-muted shrink-0" />}
          <div className="flex-1">
            <p className="text-[14px] font-medium text-text">Flagged content</p>
            <p className="text-[12px] text-text-secondary mt-0.5">{flagged.length} item{flagged.length !== 1 ? 's' : ''} matching the NSFW rules (detector rating or listed tags) — hidden until expanded</p>
          </div>
          {flagged.length > 0 && <Badge color="red">{flagged.length}</Badge>}
        </button>
        {expanded && (
          <div className="px-5 pb-5">
            {flagged.length === 0 ? (
              <div className="py-6 text-center text-text-muted">
                <Check className="w-8 h-8 mx-auto mb-2 text-green" />
                <p className="text-[14px] font-medium">No flagged content</p>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-end gap-1 mb-3">
                  <button onClick={() => setViewMode('grid')} title="Grid view"
                    className={`p-1.5 rounded-lg transition-all ${viewMode === 'grid' ? 'bg-white/[0.08] text-text' : 'text-text-muted hover:text-text-secondary'}`}>
                    <SquaresFour className="w-4 h-4" />
                  </button>
                  <button onClick={() => setViewMode('list')} title="List view"
                    className={`p-1.5 rounded-lg transition-all ${viewMode === 'list' ? 'bg-white/[0.08] text-text' : 'text-text-muted hover:text-text-secondary'}`}>
                    <List className="w-4 h-4" />
                  </button>
                </div>
                {viewMode === 'grid' ? (
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {flagged.map(img => (
                      <div key={img.id} onClick={() => setPreview(img)} className="relative group rounded-xl overflow-hidden bg-bg-elevated aspect-square cursor-pointer">
                        <img src={`${API_URL.replace('/api', '')}/uploads/${img.thumbnail_path || img.filepath}`} alt="" className="w-full h-full object-cover" />
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <span className="text-[11px] font-medium text-white">Click to inspect</span>
                        </div>
                        <div className="absolute top-1 left-1">
                          <Badge color="red">NSFW</Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-xl overflow-hidden divide-y divide-white/[0.04] bg-bg-elevated">
                    {flagged.map(img => (
                      <div key={img.id} className="px-3 py-2 flex items-center gap-3">
                        <img
                          src={`${API_URL.replace('/api', '')}/uploads/${img.thumbnail_path || img.filepath}`}
                          alt="" onClick={() => setPreview(img)}
                          className="w-10 h-10 rounded-lg object-cover shrink-0 cursor-pointer"
                        />
                        <div className="flex-1 min-w-0">
                          <p className="text-[13px] text-text truncate">{img.title || img.original_name}</p>
                          <p className="text-[11px] text-text-muted truncate">
                            {img.uploaded_by} · {img.visibility} · {img.media_type}{img.created_at ? ` · ${new Date(img.created_at).toLocaleDateString()}` : ''}
                          </p>
                        </div>
                        <button onClick={() => setPreview(img)} className="text-[11px] font-medium text-text-secondary hover:text-accent transition-colors shrink-0">Inspect</button>
                        <button onClick={() => remove(img)} className="text-[11px] font-medium text-text-secondary hover:text-red transition-colors shrink-0 flex items-center gap-1">
                          <Trash className="w-3.5 h-3.5" /> Delete
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Full-size inspection before any delete decision */}
      {preview && (
        <div className="fixed inset-0 z-50 bg-black/90 flex flex-col" onClick={() => setPreview(null)}>
          <div className="flex-1 min-h-0 flex items-center justify-center p-6" onClick={e => e.stopPropagation()}>
            {preview.media_type === 'video' ? (
              <video src={`${API_URL.replace('/api', '')}/uploads/${preview.filepath}`} controls autoPlay muted className="max-w-full max-h-full rounded-xl" />
            ) : (
              <img src={`${API_URL.replace('/api', '')}/uploads/${preview.filepath}`} alt="" className="max-w-full max-h-full object-contain rounded-xl" />
            )}
          </div>
          <div className="shrink-0 pb-8 flex items-center justify-center gap-3" onClick={e => e.stopPropagation()}>
            <span className="text-[13px] text-white/60 mr-2 truncate max-w-[240px]">{preview.title || preview.original_name}</span>
            <button onClick={async () => {
              await fetch(`${API_URL}/images/${preview.id}`, { method: 'DELETE', headers: authHeaders })
              setFlagged(prev => prev.filter(i => i.id !== preview.id))
              setPreview(null)
            }} className="px-4 py-2 bg-red rounded-lg text-white text-[13px] font-semibold hover:bg-red/80 transition-colors flex items-center gap-2">
              <Trash className="w-4 h-4" /> Delete
            </button>
            <button onClick={() => setPreview(null)} className="px-4 py-2 bg-white/[0.1] rounded-lg text-white text-[13px] font-medium hover:bg-white/[0.2] transition-colors">
              Keep
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

// ─── Storage Tab ───
function StorageTab({ stats, authHeaders }) {
  const [loading, setLoading] = useState(false)

  if (!stats) return null

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        {[
          { label: 'Total Storage', value: formatSize(stats.storage) },
          { label: 'Images', value: stats.images },
          { label: 'Videos', value: stats.videos },
        ].map(s => (
          <div key={s.label} className="bg-bg-card rounded-xl p-4 text-center">
            <p className="text-xl font-bold text-text">{s.value}</p>
            <p className="text-[11px] text-text-muted mt-1">{s.label}</p>
          </div>
        ))}
      </div>

      <div className="bg-bg-card rounded-2xl overflow-hidden divide-y divide-white/[0.04]">
        {stats.orphanFiles > 0 && (
          <div className="px-5 py-4 flex items-center justify-between">
            <div>
              <p className="text-[14px] font-medium text-text">Orphan Files</p>
              <p className="text-[12px] text-text-secondary mt-0.5">{stats.orphanFiles} files on disk with no database record</p>
            </div>
            <ActionBtn onClick={async () => {
              if (!window.confirm(`Delete ${stats.orphanFiles} orphan files?`)) return
              setLoading(true)
              await fetch(`${API_URL}/admin/orphan-files`, { method: 'DELETE', headers: authHeaders })
              setLoading(false)
              window.location.reload()
            }} loading={loading} color="red">Clean Up</ActionBtn>
          </div>
        )}
        {stats.orphans > 0 && (
          <div className="px-5 py-4 flex items-center justify-between">
            <div>
              <p className="text-[14px] font-medium text-text">Orphaned DB Records</p>
              <p className="text-[12px] text-text-secondary mt-0.5">{stats.orphans} images with no owner</p>
            </div>
            <ActionBtn onClick={async () => {
              if (!window.confirm(`Delete ${stats.orphans} orphaned records?`)) return
              await fetch(`${API_URL}/admin/orphans`, { method: 'DELETE', headers: authHeaders })
              window.location.reload()
            }} color="red">Delete All</ActionBtn>
          </div>
        )}
        {stats.videos > 0 && (
          <div className="px-5 py-4 flex items-center justify-between">
            <div>
              <p className="text-[14px] font-medium text-text">Regenerate Video Previews</p>
              <p className="text-[12px] text-text-secondary mt-0.5">Re-encode all {stats.videos} video previews</p>
            </div>
            <ActionBtn onClick={async () => {
              if (!window.confirm('Regenerate all video previews?')) return
              setLoading(true)
              await fetch(`${API_URL}/admin/regenerate-previews`, { method: 'POST', headers: authHeaders })
              setLoading(false)
            }} loading={loading}>Regenerate</ActionBtn>
          </div>
        )}
      </div>
    </div>
  )
}

// ─── System Tab ───
// ─── Federation Tab ───
function FederationTab({ authHeaders }) {
  const [settings, setSettings] = useState(null)
  const [peers, setPeers] = useState([])
  const [newPeerUrl, setNewPeerUrl] = useState('')
  const [adding, setAdding] = useState(false)
  const [syncing, setSyncing] = useState({})
  const [error, setError] = useState('')
  const peerHealth = usePeerHealth(authHeaders)

  const [loadError, setLoadError] = useState('')

  const fetchData = useCallback(async () => {
    try {
      const [settingsRes, peersRes] = await Promise.all([
        fetch(`${API_URL}/federation/settings`, { headers: authHeaders }),
        fetch(`${API_URL}/federation/peers`, { headers: authHeaders }),
      ])
      if (settingsRes.ok) {
        setSettings(await settingsRes.json())
        setLoadError('')
      } else {
        const err = await settingsRes.json().catch(() => ({}))
        setLoadError(err.error || `Failed to load federation settings (HTTP ${settingsRes.status})`)
      }
      // Admin tab manages the instance-wide (global) list; personal peers
      // live on each user's My Network page
      if (peersRes.ok) { const d = await peersRes.json(); setPeers((d.peers || []).filter(p => p.scope !== 'mine')) }
    } catch {
      setLoadError('Failed to reach the server')
    }
  }, [authHeaders])

  // eslint-disable-next-line react-hooks/set-state-in-effect -- standard data-fetch on mount
  useEffect(() => { fetchData() }, [fetchData])

  const updateSetting = async (field, value) => {
    await fetch(`${API_URL}/federation/settings`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ [field]: value })
    })
    fetchData()
  }

  const addPeer = async () => {
    if (!newPeerUrl.trim()) return
    setAdding(true); setError('')
    try {
      const res = await fetch(`${API_URL}/federation/peers`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...authHeaders },
        body: JSON.stringify({ url: newPeerUrl.trim() })
      })
      const data = await res.json()
      if (!res.ok) setError(data.error)
      else { setNewPeerUrl(''); fetchData() }
    } catch { setError('Failed to connect') }
    setAdding(false)
  }

  const removePeer = async (id) => {
    if (!window.confirm('Remove this peer and all cached content?')) return
    await fetch(`${API_URL}/federation/peers/${id}`, { method: 'DELETE', headers: authHeaders })
    fetchData()
  }

  const setPeerMode = async (id, mode) => {
    await fetch(`${API_URL}/federation/peers/${id}`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify({ mode })
    })
    fetchData()
  }

  const syncPeer = async (id) => {
    setSyncing(prev => ({ ...prev, [id]: true }))
    await fetch(`${API_URL}/federation/peers/${id}/sync`, { method: 'POST', headers: authHeaders })
    setSyncing(prev => ({ ...prev, [id]: false }))
    fetchData()
  }

  const syncAll = async () => {
    setSyncing(prev => ({ ...prev, all: true }))
    await fetch(`${API_URL}/federation/sync`, { method: 'POST', headers: authHeaders })
    setSyncing(prev => ({ ...prev, all: false }))
    fetchData()
  }

  if (!settings) {
    if (loadError) {
      return (
        <div className="text-center py-8">
          <p className="text-[13px] text-red mb-3">{loadError}</p>
          <button onClick={fetchData} className="px-4 py-2 bg-accent text-white rounded-lg text-[12px] font-semibold hover:bg-accent-hover transition-all">
            Retry
          </button>
        </div>
      )
    }
    return <div className="text-center py-8 text-text-muted">Loading...</div>
  }

  return (
    <div className="space-y-6">
      {/* Instance Identity */}
      <div className="bg-bg-card rounded-2xl p-5">
        <h3 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide mb-4">Instance Identity</h3>
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-[13px] text-text-secondary">Instance ID</span>
            <span className="text-[12px] text-text-muted font-mono">{settings.instance_id?.substring(0, 8)}...</span>
          </div>
          <div>
            <label className="block text-[12px] text-text-muted mb-1">Instance Name</label>
            <input
              type="text" value={settings.instance_name || ''} onChange={e => setSettings(prev => ({ ...prev, instance_name: e.target.value }))}
              onBlur={e => updateSetting('instance_name', e.target.value)}
              className="w-full h-8 bg-bg-elevated rounded-lg px-3 text-[13px] text-text focus:outline-none focus:ring-1 focus:ring-accent/30"
            />
          </div>
          <div>
            <label className="block text-[12px] text-text-muted mb-1">Public URL</label>
            <input
              type="text" value={settings.instance_url || ''} placeholder="https://gallery.example.com"
              onChange={e => setSettings(prev => ({ ...prev, instance_url: e.target.value }))}
              onBlur={e => updateSetting('instance_url', e.target.value)}
              className="w-full h-8 bg-bg-elevated rounded-lg px-3 text-[13px] text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-accent/30"
            />
          </div>
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[13px] text-text">Federation</span>
              <p className="text-[11px] text-text-muted">Allow other instances to discover and sync your public images</p>
            </div>
            <button
              onClick={() => updateSetting('federation_enabled', !settings.federation_enabled)}
              className={`w-12 h-7 rounded-full transition-all duration-200 ${settings.federation_enabled ? 'bg-accent' : 'bg-white/[0.1]'}`}
            >
              <div className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${settings.federation_enabled ? 'translate-x-6' : 'translate-x-1'}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Discovery */}
      <div className="bg-bg-card rounded-2xl p-5">
        <h3 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide mb-4">Discovery</h3>
        {settings.discovery_enabled && settings.directory_status?.status === 'unreachable' && (
          <div className="mb-3 px-3 py-2 rounded-lg bg-red/10 text-[12px] text-red">
            Directory unreachable — {settings.directory_status.last_error || 'no response'}. Listings age out after 24h without a heartbeat.
          </div>
        )}
        <div className="flex items-center justify-between mb-3">
          <div>
            <span className="text-[13px] text-text">List in public directory</span>
            <p className="text-[11px] text-text-muted">Other instances can find and add this gallery from the directory's Discovery section</p>
          </div>
          <button
            onClick={() => updateSetting('discovery_enabled', !settings.discovery_enabled)}
            className={`w-12 h-7 rounded-full transition-all duration-200 ${settings.discovery_enabled ? 'bg-accent' : 'bg-white/[0.1]'}`}
          >
            <div className={`w-5 h-5 rounded-full bg-white shadow-sm transition-transform duration-200 ${settings.discovery_enabled ? 'translate-x-6' : 'translate-x-1'}`} />
          </button>
        </div>
        <div>
          <label className="block text-[12px] text-text-muted mb-1">Directory URL</label>
          <input
            type="text" value={settings.directory_url || ''} placeholder="https://directory.example.com"
            onChange={e => setSettings(prev => ({ ...prev, directory_url: e.target.value }))}
            onBlur={e => updateSetting('directory_url', e.target.value)}
            className="w-full h-8 bg-bg-elevated rounded-lg px-3 text-[13px] text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-accent/30"
          />
        </div>
        {settings.discovery_enabled && settings.directory_status?.status === 'ok' && settings.directory_status.last_success && (
          <p className="text-[11px] text-green mt-2">Listed — last confirmed {new Date(settings.directory_status.last_success).toLocaleString()}</p>
        )}
      </div>

      {/* Peers */}
      <div className="bg-bg-card rounded-2xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide">Peers ({peers.length})</h3>
          {peers.length > 0 && (
            <button onClick={syncAll} disabled={syncing.all} className="text-[12px] font-medium text-accent hover:text-accent-hover transition-colors flex items-center gap-1">
              {syncing.all ? <CircleNotch className="w-3 h-3 animate-spin" /> : <ArrowClockwise className="w-3 h-3" />} Sync All
            </button>
          )}
        </div>

        {/* Add peer */}
        <div className="flex items-center gap-2 mb-4">
          <input
            type="text" value={newPeerUrl} onChange={e => setNewPeerUrl(e.target.value)}
            placeholder="https://other-gallery.example.com"
            className="flex-1 h-8 bg-bg-elevated rounded-lg px-3 text-[13px] text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-accent/30"
            onKeyDown={e => e.key === 'Enter' && addPeer()}
          />
          <button onClick={addPeer} disabled={adding || !newPeerUrl.trim()} className="h-8 px-3 bg-accent text-white rounded-lg text-[12px] font-semibold hover:bg-accent-hover disabled:opacity-40 transition-all flex items-center gap-1">
            {adding ? <CircleNotch className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />} Add
          </button>
        </div>
        {error && <p className="text-[12px] text-red mb-3">{error}</p>}

        {/* Peer list */}
        {peers.length === 0 ? (
          <div className="text-center py-6">
            <ShareNetwork className="w-8 h-8 text-text-muted/30 mx-auto mb-2" />
            <p className="text-[13px] text-text-muted">No peers added yet</p>
            <p className="text-[11px] text-text-muted/60 mt-0.5">Enter another Artifex instance URL above</p>
          </div>
        ) : (
          <div className="space-y-2">
            {peers.map(peer => {
              const live = peerHealth[peer.id]
              const dotClass = live
                ? (live.online ? 'bg-green' : 'bg-red')
                : (peer.status === 'active' ? 'bg-green' : peer.status === 'error' ? 'bg-red' : 'bg-yellow')
              const dotTitle = live
                ? (live.online ? `Online (${live.latency_ms}ms)` : 'Offline')
                : 'Status from last sync'
              return (
              <div key={peer.id} className="flex items-center gap-3 p-3 bg-bg-elevated rounded-xl">
                <span className={`w-2 h-2 rounded-full shrink-0 ${dotClass}`} title={dotTitle} />
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[13px] font-medium text-text truncate">{peer.name}</span>
                    <span className="text-[11px] text-text-muted">{peer.image_count} images</span>
                    {live && !live.online && <span className="text-[10px] font-medium text-red">offline</span>}
                  </div>
                  <p className="text-[11px] text-text-muted/60 truncate">{peer.url}</p>
                  {peer.error && peer.mode !== 'live' && <p className="text-[10px] text-red truncate">{peer.error}</p>}
                  {peer.mode === 'live'
                    ? <p className="text-[10px] text-text-muted/40">Live — pulled from peer on demand, nothing cached</p>
                    : peer.last_synced_at && <p className="text-[10px] text-text-muted/40">Last sync: {new Date(peer.last_synced_at).toLocaleString()}</p>}
                </div>
                <button
                  onClick={() => setPeerMode(peer.id, peer.mode === 'live' ? 'synced' : 'live')}
                  className={`shrink-0 px-2 py-1 rounded-md text-[11px] font-semibold transition-all ${peer.mode === 'live' ? 'bg-accent/15 text-accent' : 'bg-white/[0.06] text-text-muted hover:text-text'}`}
                  title={peer.mode === 'live' ? 'Pulling live from peer — click to sync & cache locally' : 'Caching locally — click to pull live (removes cached copies)'}
                >
                  {peer.mode === 'live' ? 'Live' : 'Cached'}
                </button>
                {peer.mode !== 'live' && (
                <button onClick={() => syncPeer(peer.id)} disabled={syncing[peer.id]} className="p-1.5 rounded-md text-text-muted hover:text-accent hover:bg-accent/10 transition-all" title="Sync now">
                  {syncing[peer.id] ? <CircleNotch className="w-4 h-4 animate-spin" /> : <ArrowClockwise className="w-4 h-4" />}
                </button>
                )}
                <button onClick={() => removePeer(peer.id)} className="p-1.5 rounded-md text-text-muted hover:text-red hover:bg-red/10 transition-all" title="Remove">
                  <Trash className="w-4 h-4" />
                </button>
              </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

// Tagging knobs (WD threshold + max tags) — composed under the ML tab
function TaggingSettingsSection({ authHeaders }) {
  const [settings, setSettings] = useState(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    fetch(`${API_URL}/tags/settings`, { headers: authHeaders }).then(r => r.json()).then(setSettings).catch(() => {})
  }, [authHeaders])

  const save = async (patch) => {
    const res = await fetch(`${API_URL}/tags/settings`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify(patch)
    })
    if (res.ok) { setSettings(await res.json()); setSaved(true); setTimeout(() => setSaved(false), 1500) }
  }

  if (!settings) return null
  return (
    <div>
      <h3 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide mb-3">Tagging Settings</h3>
      <div className="bg-bg-card rounded-2xl p-5 flex flex-wrap items-end gap-5">
        <div>
          <label className="block text-[12px] text-text-muted mb-1">Confidence threshold</label>
          <input
            type="number" min="0.05" max="0.95" step="0.05" defaultValue={settings.threshold}
            onBlur={e => { const v = parseFloat(e.target.value); if (Number.isFinite(v)) save({ threshold: v }) }}
            className="w-24 h-8 bg-bg-elevated rounded-lg px-3 text-[13px] text-text focus:outline-none focus:ring-1 focus:ring-accent/30"
          />
          <p className="text-[10px] text-text-muted/60 mt-1">Lower = more tags, noisier. Default 0.35</p>
        </div>
        <div>
          <label className="block text-[12px] text-text-muted mb-1">Max tags per image</label>
          <input
            type="number" min="1" max="100" step="1" defaultValue={settings.maxTags}
            onBlur={e => { const v = parseInt(e.target.value); if (Number.isFinite(v)) save({ max_tags: v }) }}
            className="w-24 h-8 bg-bg-elevated rounded-lg px-3 text-[13px] text-text focus:outline-none focus:ring-1 focus:ring-accent/30"
          />
          <p className="text-[10px] text-text-muted/60 mt-1">Default 30</p>
        </div>
        {saved && <span className="text-[12px] text-green pb-2">Saved — applies to new tagging runs</span>}
      </div>
    </div>
  )
}

// Batch ML operations — composed under the ML tab next to the job queue
function BatchOpsSection({ authHeaders }) {
  const [loading, setLoading] = useState({})
  const [retagResult, setRetagResult] = useState(null)

  const runBatch = async (endpoint, key) => {
    setLoading(prev => ({ ...prev, [key]: true }))
    try {
      await fetch(`${API_URL}/tags/${endpoint}?limit=100`, { method: 'POST', headers: authHeaders })
    } catch {}
    setLoading(prev => ({ ...prev, [key]: false }))
  }

  const retagEverything = async () => {
    if (!window.confirm('Re-tag ALL images with the current tagging settings? Existing vision tags are replaced. Runs 100 items per pass — repeat for large libraries.')) return
    setLoading(prev => ({ ...prev, retag_all: true }))
    try {
      const res = await fetch(`${API_URL}/tags/vision/batch?all=true&limit=100`, { method: 'POST', headers: authHeaders })
      const data = await res.json()
      setRetagResult(res.ok ? `Re-tagged ${data.processed} items — run again for the next batch` : (data.error || 'Failed'))
    } catch { setRetagResult('Failed') }
    setLoading(prev => ({ ...prev, retag_all: false }))
  }

  return (
    <div className="space-y-6">
      <div>
        <h3 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide mb-3">Batch Operations</h3>
        <div className="bg-bg-card rounded-2xl overflow-hidden divide-y divide-white/[0.04]">
          {[
            { label: 'Re-tag All Images', desc: 'Run vision tagging (WD Tagger + CLIP) on untagged images', endpoint: 'vision/batch', key: 'vision' },
            { label: 'Re-caption All Images', desc: 'Generate BLIP captions for uncaptioned images', endpoint: 'caption/batch', key: 'caption' },
            { label: 'NSFW Scan All', desc: 'Run NSFW detection on unscanned images', endpoint: 'nsfw/batch', key: 'nsfw' },
            { label: 'Backfill Metadata Tags', desc: 'Extract tags from metadata for untagged images', endpoint: 'backfill', key: 'backfill' },
          ].map(op => (
            <div key={op.key} className="px-5 py-4 flex items-center justify-between">
              <div>
                <p className="text-[14px] font-medium text-text">{op.label}</p>
                <p className="text-[12px] text-text-secondary mt-0.5">{op.desc}</p>
              </div>
              <ActionBtn onClick={() => runBatch(op.endpoint, op.key)} loading={loading[op.key]}>Run</ActionBtn>
            </div>
          ))}
          <div className="px-5 py-4 flex items-center justify-between">
            <div>
              <p className="text-[14px] font-medium text-text">Re-tag Everything</p>
              <p className="text-[12px] text-text-secondary mt-0.5">Replace ALL vision tags using the current tagging settings (100 items per pass)</p>
              {retagResult && <p className="text-[12px] text-accent mt-1">{retagResult}</p>}
            </div>
            <ActionBtn onClick={retagEverything} loading={loading.retag_all}>Run</ActionBtn>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─── Main Admin Dashboard ───
export default function AdminSettings({ onBack }) {
  const { user, authHeaders } = useAuth()
  const [tab, setTab] = useState('overview')
  const [stats, setStats] = useState(null)

  useEffect(() => {
    fetch(`${API_URL}/admin/stats`, { headers: authHeaders }).then(r => r.json()).then(setStats).catch(() => {})
  }, [authHeaders])

  return (
    <div className="min-h-screen bg-bg text-text">
      {/* Header */}
      <div className="sticky top-0 z-40 bg-bg/80 backdrop-blur-xl border-b border-white/[0.06]">
        <div className="max-w-[1100px] mx-auto px-5 sm:px-8">
          <div className="h-11 flex items-center gap-3">
            <button onClick={onBack} className="p-1.5 -ml-1 rounded-md text-text-secondary hover:text-text hover:bg-white/[0.06] transition-all duration-200">
              <ArrowLeft className="w-4 h-4" />
            </button>
            <h1 className="text-[15px] font-semibold">Admin Dashboard</h1>
          </div>
          {/* Tabs */}
          <nav className="flex items-center gap-0.5 -mb-px overflow-x-auto pb-px">
            {TABS.map(t => (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`px-3 py-2 text-[13px] font-medium border-b-2 transition-all duration-200 whitespace-nowrap
                  ${tab === t.id ? 'text-accent border-accent' : 'text-text-muted border-transparent hover:text-text-secondary'}`}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>
      </div>

      {/* Tab content */}
      <div className="max-w-[1100px] mx-auto px-5 sm:px-8 py-8">
        {tab === 'overview' && (
          <div className="space-y-8">
            <OverviewTab stats={stats} />
            <div>
              <h3 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide mb-3">Audit Log</h3>
              <AuditTab authHeaders={authHeaders} />
            </div>
          </div>
        )}
        {tab === 'content' && (
          <div className="space-y-8">
            <div>
              <h3 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide mb-3">Moderation</h3>
              <ModerationTab authHeaders={authHeaders} />
            </div>
            <div>
              <h3 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide mb-3">Storage Maintenance</h3>
              <StorageTab stats={stats} authHeaders={authHeaders} />
            </div>
            <div>
              <h3 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide mb-3">Tags</h3>
              <TagManagerSection authHeaders={authHeaders} />
            </div>
          </div>
        )}
        {tab === 'users' && <UsersTab authHeaders={authHeaders} currentUser={user} />}
        {tab === 'ml' && (
          <div className="space-y-8">
            <JobsTab authHeaders={authHeaders} />
            <TaggingSettingsSection authHeaders={authHeaders} />
            <BatchOpsSection authHeaders={authHeaders} />
          </div>
        )}
        {tab === 'federation' && <FederationTab authHeaders={authHeaders} />}
      </div>
    </div>
  )
}
