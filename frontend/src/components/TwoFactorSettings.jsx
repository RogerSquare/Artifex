import { useState } from 'react'
import { CircleNotch, ShieldCheck, Copy, DownloadSimple, Check, Warning } from '@phosphor-icons/react'
import { API_URL } from '../config'
import { useAuth } from '../context/AuthContext'

/**
 * Account security — enable, disable and re-issue two-factor authentication.
 *
 * Recovery codes are shown exactly once, at the moment they are generated.
 * The panel will not re-display them, so the acknowledgement step is the only
 * thing standing between the user and losing them.
 */
export default function TwoFactorSettings() {
  const { user, authHeaders, refreshUser } = useAuth()

  // idle | enrolling | confirming | codes | disabling | regenerating
  const [mode, setMode] = useState('idle')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [enrollment, setEnrollment] = useState(null)
  const [recoveryCodes, setRecoveryCodes] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)

  const enabled = !!user?.totp_enabled

  const reset = () => {
    setMode('idle')
    setPassword('')
    setCode('')
    setEnrollment(null)
    setRecoveryCodes(null)
    setError('')
    setCopied(false)
  }

  const post = async (path, body) => {
    const res = await fetch(`${API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...authHeaders },
      body: JSON.stringify(body),
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'Something went wrong')
    return data
  }

  const run = async (fn) => {
    setError('')
    setBusy(true)
    try {
      await fn()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const startEnrollment = () =>
    run(async () => {
      setEnrollment(await post('/auth/2fa/enroll', { password }))
      setPassword('')
      setMode('confirming')
    })

  const confirmEnrollment = () =>
    run(async () => {
      const data = await post('/auth/2fa/activate', { code: code.trim() })
      setRecoveryCodes(data.recovery_codes)
      setCode('')
      setEnrollment(null)
      setMode('codes')
      await refreshUser()
    })

  const disable = () =>
    run(async () => {
      await post('/auth/2fa/disable', { password, code: code.trim() })
      reset()
      await refreshUser()
    })

  const regenerate = () =>
    run(async () => {
      const data = await post('/auth/2fa/recovery-codes', { password, code: code.trim() })
      setRecoveryCodes(data.recovery_codes)
      setPassword('')
      setCode('')
      setMode('codes')
    })

  const copyCodes = () => {
    navigator.clipboard?.writeText(recoveryCodes.join('\n'))
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const downloadCodes = () => {
    const blob = new Blob([`Artifex recovery codes for ${user.username}\n\n${recoveryCodes.join('\n')}\n`], {
      type: 'text/plain',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `artifex-recovery-codes-${user.username}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  const field = (props) => (
    <input
      {...props}
      className="w-full h-10 bg-bg-card rounded-xl px-4 text-[15px] text-text placeholder:text-text-muted focus:outline-none focus:ring-1 focus:ring-accent/30"
    />
  )

  return (
    <div className="mb-8">
      <h3 className="text-[12px] font-semibold text-text-muted uppercase tracking-wide mb-4">Security</h3>

      <div className="bg-bg-card rounded-2xl p-5 max-w-[440px]">
        <div className="flex items-start gap-3">
          <ShieldCheck className={`w-5 h-5 shrink-0 mt-0.5 ${enabled ? 'text-green' : 'text-text-muted'}`} />
          <div className="flex-1 min-w-0">
            <p className="text-[15px] font-semibold text-text">Two-factor authentication</p>
            <p className="text-[13px] text-text-muted mt-0.5">
              {enabled
                ? 'On — a code from your authenticator app is required at sign-in.'
                : 'Add a code from an authenticator app to your sign-in.'}
            </p>
          </div>
        </div>

        {error && (
          <div className="mt-4 px-4 py-3 bg-red/10 rounded-xl text-[13px] text-red font-medium">{error}</div>
        )}

        {/* Recovery codes — displayed once, never retrievable afterwards. */}
        {mode === 'codes' && recoveryCodes && (
          <div className="mt-4">
            <div className="flex items-start gap-2 px-3 py-2.5 bg-yellow/10 rounded-xl mb-3">
              <Warning className="w-4 h-4 text-yellow shrink-0 mt-0.5" />
              <p className="text-[13px] text-text-secondary">
                Save these now. Each code works once, and they will not be shown again.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2 font-mono text-[13px] text-text mb-3">
              {recoveryCodes.map((c) => (
                <div key={c} className="bg-bg rounded-lg px-3 py-2 text-center tracking-wide">{c}</div>
              ))}
            </div>
            <div className="flex gap-2">
              <button onClick={copyCodes} className="h-9 px-3 rounded-xl text-[13px] font-medium text-text-secondary hover:text-text hover:bg-white/[0.06] transition-colors flex items-center gap-1.5">
                {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />} {copied ? 'Copied' : 'Copy'}
              </button>
              <button onClick={downloadCodes} className="h-9 px-3 rounded-xl text-[13px] font-medium text-text-secondary hover:text-text hover:bg-white/[0.06] transition-colors flex items-center gap-1.5">
                <DownloadSimple className="w-4 h-4" /> Download
              </button>
              <button onClick={reset} className="h-9 px-4 ml-auto bg-accent text-white rounded-xl text-[13px] font-semibold hover:bg-accent-hover transition-colors">
                I&apos;ve saved these
              </button>
            </div>
          </div>
        )}

        {/* Step 1 of enabling: confirm the password. */}
        {mode === 'enrolling' && (
          <div className="mt-4 space-y-3">
            {field({
              type: 'password', value: password, autoFocus: true,
              onChange: (e) => setPassword(e.target.value),
              placeholder: 'Confirm your password',
            })}
            <div className="flex gap-2">
              <button onClick={startEnrollment} disabled={busy || !password} className="h-9 px-4 bg-accent disabled:opacity-40 text-white rounded-xl text-[13px] font-semibold hover:bg-accent-hover transition-colors flex items-center gap-1.5">
                {busy && <CircleNotch className="w-4 h-4 animate-spin" />} Continue
              </button>
              <button onClick={reset} className="h-9 px-4 text-text-secondary hover:text-text rounded-xl text-[13px] font-medium hover:bg-white/[0.06] transition-colors">Cancel</button>
            </div>
          </div>
        )}

        {/* Step 2: scan, then prove the authenticator is in sync. */}
        {mode === 'confirming' && enrollment && (
          <div className="mt-4 space-y-3">
            <img src={enrollment.qr_data_uri} alt="Scan this QR code with your authenticator app" className="w-[180px] h-[180px] rounded-xl bg-white p-2" />
            <div>
              <p className="text-[12px] text-text-muted mb-1">Or enter this key manually</p>
              <code className="block bg-bg rounded-lg px-3 py-2 text-[13px] font-mono text-text break-all">{enrollment.manual_key}</code>
            </div>
            {field({
              type: 'text', value: code, autoFocus: true, inputMode: 'numeric',
              autoComplete: 'one-time-code', maxLength: 6,
              onChange: (e) => setCode(e.target.value),
              placeholder: 'Enter the 6-digit code',
            })}
            <div className="flex gap-2">
              <button onClick={confirmEnrollment} disabled={busy || !code.trim()} className="h-9 px-4 bg-accent disabled:opacity-40 text-white rounded-xl text-[13px] font-semibold hover:bg-accent-hover transition-colors flex items-center gap-1.5">
                {busy && <CircleNotch className="w-4 h-4 animate-spin" />} Turn on
              </button>
              <button onClick={reset} className="h-9 px-4 text-text-secondary hover:text-text rounded-xl text-[13px] font-medium hover:bg-white/[0.06] transition-colors">Cancel</button>
            </div>
          </div>
        )}

        {/* Disabling, or re-issuing codes — both need password + a live code. */}
        {(mode === 'disabling' || mode === 'regenerating') && (
          <div className="mt-4 space-y-3">
            {field({
              type: 'password', value: password, autoFocus: true,
              onChange: (e) => setPassword(e.target.value),
              placeholder: 'Confirm your password',
            })}
            {field({
              type: 'text', value: code, inputMode: 'text', autoComplete: 'one-time-code',
              onChange: (e) => setCode(e.target.value),
              placeholder: 'Authenticator or recovery code',
            })}
            <div className="flex gap-2">
              <button
                onClick={mode === 'disabling' ? disable : regenerate}
                disabled={busy || !password || !code.trim()}
                className={`h-9 px-4 disabled:opacity-40 text-white rounded-xl text-[13px] font-semibold transition-colors flex items-center gap-1.5 ${mode === 'disabling' ? 'bg-red hover:opacity-90' : 'bg-accent hover:bg-accent-hover'}`}
              >
                {busy && <CircleNotch className="w-4 h-4 animate-spin" />}
                {mode === 'disabling' ? 'Turn off' : 'Generate new codes'}
              </button>
              <button onClick={reset} className="h-9 px-4 text-text-secondary hover:text-text rounded-xl text-[13px] font-medium hover:bg-white/[0.06] transition-colors">Cancel</button>
            </div>
          </div>
        )}

        {mode === 'idle' && (
          <div className="flex gap-2 mt-4">
            {enabled ? (
              <>
                <button onClick={() => setMode('regenerating')} className="h-9 px-4 rounded-xl text-[13px] font-medium text-text-secondary hover:text-text hover:bg-white/[0.06] transition-colors">
                  New recovery codes
                </button>
                <button onClick={() => setMode('disabling')} className="h-9 px-4 rounded-xl text-[13px] font-medium text-red hover:bg-red/10 transition-colors">
                  Turn off
                </button>
              </>
            ) : (
              <button onClick={() => setMode('enrolling')} className="h-9 px-4 bg-accent text-white rounded-xl text-[13px] font-semibold hover:bg-accent-hover transition-colors">
                Turn on
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
