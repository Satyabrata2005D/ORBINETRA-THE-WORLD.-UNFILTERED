import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera, Check, CheckCircle2, Copy, Eye, EyeOff, Globe2, KeyRound,
  Lock, Mail, Phone, Search, ShieldCheck, Sparkles, Upload, UserRound, X
} from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { api } from '../services/api.js';

const WIZARD_STEPS = [
  { id: 1, title: 'Photo', label: 'Profile Photograph' },
  { id: 2, title: 'Name', label: 'Full Name' },
  { id: 3, title: 'Email', label: 'Email Verification' },
  { id: 4, title: 'Phone', label: 'Phone Number' },
  { id: 5, title: 'DOB', label: 'Date of Birth' },
  { id: 6, title: 'Country', label: 'Home Country' },
  { id: 7, title: 'Password', label: 'Create Password' }
];

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

function computePasswordStrength(pw) {
  if (!pw) return { score: 0, label: 'Enter a password', tone: 'muted' };
  let score = 0;
  if (pw.length >= 12) score += 1;
  if (pw.length >= 16) score += 1;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
  if (/\d/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw)) score += 1;
  if (pw.length < 12) return { score: 1, label: 'Too short (minimum 12 characters)', tone: 'danger' };
  if (score <= 2) return { score: 2, label: 'Fair — add uppercase, numbers, or symbols', tone: 'warn' };
  if (score <= 3) return { score: 3, label: 'Good password', tone: 'ok' };
  return { score: 4, label: 'Strong password', tone: 'strong' };
}

function formatTimer(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

function OtpDigitsInput({ value, onChange, disabled }) {
  const refs = useRef([]);
  const digits = useMemo(() => {
    const clean = String(value || '').replace(/\D/g, '').slice(0, 6);
    return Array.from({ length: 6 }, (_, i) => clean[i] || '');
  }, [value]);

  function setAt(index, char) {
    const next = [...digits];
    next[index] = char;
    onChange(next.join(''));
  }

  function handleChange(index, e) {
    const raw = e.target.value.replace(/\D/g, '');
    if (!raw) {
      setAt(index, '');
      return;
    }
    if (raw.length > 1) {
      onChange(raw.slice(0, 6));
      const focusIdx = Math.min(5, raw.length - 1);
      refs.current[focusIdx]?.focus();
      return;
    }
    setAt(index, raw);
    if (index < 5) refs.current[index + 1]?.focus();
  }

  function handleKeyDown(index, e) {
    if (e.key === 'Backspace' && !digits[index] && index > 0) {
      refs.current[index - 1]?.focus();
    }
  }

  function handlePaste(e) {
    const pasted = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6);
    if (pasted) {
      e.preventDefault();
      onChange(pasted);
      refs.current[Math.min(5, pasted.length - 1)]?.focus();
    }
  }

  return (
    <div className="otp-digit-grid" role="group" aria-label="Six-digit verification code" onPaste={handlePaste}>
      {digits.map((d, idx) => (
        <input
          key={idx}
          ref={(el) => { refs.current[idx] = el; }}
          type="text"
          inputMode="numeric"
          autoComplete={idx === 0 ? 'one-time-code' : 'off'}
          maxLength={6}
          aria-label={`Digit ${idx + 1}`}
          className="otp-digit-box"
          value={d}
          disabled={disabled}
          onChange={(e) => handleChange(idx, e)}
          onKeyDown={(e) => handleKeyDown(idx, e)}
        />
      ))}
    </div>
  );
}

export function AuthPanel({ mode: initialMode = 'login', onModeChange, onDone, standalone = false }) {
  const { hydrateUserSession, countries, notify } = useApp();
  const [mode, setMode] = useState(initialMode); // 'login' | 'register' | 'forgot'
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Login state
  const [loginIdentifier, setLoginIdentifier] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPw, setShowLoginPw] = useState(false);

  // Reference data from backend
  const [callingCodes, setCallingCodes] = useState([]);
  const [minAge, setMinAge] = useState(13);

  // 7-step Registration wizard state (preserved across Back/Next)
  const [step, setStep] = useState(1);
  const [photoFile, setPhotoFile] = useState(null);
  const [photoPreview, setPhotoPreview] = useState('');
  const [cropZoom, setCropZoom] = useState(1);
  const [cropX, setCropX] = useState(0.5);
  const [cropY, setCropY] = useState(0.5);
  const [avatarUploadToken, setAvatarUploadToken] = useState('');
  const [avatarDirty, setAvatarDirty] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [registrationId, setRegistrationId] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [otpExpirySec, setOtpExpirySec] = useState(0);
  const [resendCooldownSec, setResendCooldownSec] = useState(0);
  const [deliveryMode, setDeliveryMode] = useState('');
  const [emailVerified, setEmailVerified] = useState(false);
  const [completionToken, setCompletionToken] = useState('');
  const [duplicateEmailMsg, setDuplicateEmailMsg] = useState('');

  const [dialIso, setDialIso] = useState('IN');
  const [nationalPhone, setNationalPhone] = useState('');

  const [dobDay, setDobDay] = useState('');
  const [dobMonth, setDobMonth] = useState('');
  const [dobYear, setDobYear] = useState('');

  const [countrySearch, setCountrySearch] = useState('');
  const [homeCountry, setHomeCountry] = useState('IN');

  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [showRegPw, setShowRegPw] = useState(false);
  const [createdUser, setCreatedUser] = useState(null);
  const [copiedId, setCopiedId] = useState(false);

  // Forgot password state
  const [fpStep, setFpStep] = useState(1); // 1: identifier, 2: otp, 3: new pw, 4: done
  const [fpIdentifier, setFpIdentifier] = useState('');
  const [fpResetId, setFpResetId] = useState('');
  const [fpOtp, setFpOtp] = useState('');
  const [fpToken, setFpToken] = useState('');
  const [fpPw, setFpPw] = useState('');
  const [fpPwConfirm, setFpPwConfirm] = useState('');
  const [fpDeliveryMode, setFpDeliveryMode] = useState('');
  const copyTimerRef = useRef(null);

  useEffect(() => {
    setMode(initialMode);
    setErrorMsg('');
  }, [initialMode]);

  useEffect(() => {
    const controller = new AbortController();
    api.getCallingCodes(controller.signal)
      .then((data) => {
        if (Array.isArray(data?.callingCodes)) setCallingCodes(data.callingCodes);
        if (typeof data?.minimumAgeYears === 'number') setMinAge(data.minimumAgeYears);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (otpExpirySec <= 0 && resendCooldownSec <= 0) return undefined;
    const timer = window.setInterval(() => {
      setOtpExpirySec((s) => (s > 0 ? s - 1 : 0));
      setResendCooldownSec((s) => (s > 0 ? s - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [otpExpirySec, resendCooldownSec]);

  useEffect(() => () => {
    if (photoPreview && photoPreview.startsWith('blob:')) URL.revokeObjectURL(photoPreview);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
  }, [photoPreview]);

  function resetForgotState(prefillId = '') {
    setFpStep(1);
    setFpIdentifier(prefillId);
    setFpResetId('');
    setFpOtp('');
    setFpToken('');
    setFpPw('');
    setFpPwConfirm('');
    setFpDeliveryMode('');
  }

  const switchMode = (next) => {
    setMode(next);
    setErrorMsg('');
    if (next === 'forgot') resetForgotState('');
    onModeChange?.(next);
  };

  const selectedDial = useMemo(
    () => callingCodes.find((c) => c.code === dialIso) || { code: 'IN', callingCode: '+91', flag: '🇮🇳', name: 'India' },
    [callingCodes, dialIso]
  );

  const filteredCountries = useMemo(() => {
    const q = countrySearch.trim().toLowerCase();
    if (!q) return countries;
    return countries.filter((c) => (
      c.name.toLowerCase().includes(q)
      || c.code.toLowerCase().includes(q)
      || (c.aliases || []).some((a) => a.toLowerCase().includes(q))
    ));
  }, [countries, countrySearch]);

  const selectedHomeCountry = useMemo(
    () => countries.find((c) => c.code === homeCountry) || null,
    [countries, homeCountry]
  );

  const strength = computePasswordStrength(mode === 'forgot' ? fpPw : password);
  const currentYear = new Date().getUTCFullYear();
  const years = useMemo(() => Array.from({ length: 120 }, (_, i) => currentYear - i), [currentYear]);

  function handleSelectPhoto(e) {
    setErrorMsg('');
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!ALLOWED_MIME.has(file.type)) {
      setErrorMsg('Please select a JPG, JPEG, PNG, or WebP photograph.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg('Profile photograph must be 5 MB or smaller.');
      return;
    }
    if (photoPreview && photoPreview.startsWith('blob:')) URL.revokeObjectURL(photoPreview);
    setPhotoFile(file);
    setPhotoPreview(URL.createObjectURL(file));
    setCropZoom(1);
    setCropX(0.5);
    setCropY(0.5);
    setAvatarUploadToken('');
    setAvatarDirty(true);
  }

  function handleRemovePhoto() {
    if (photoPreview && photoPreview.startsWith('blob:')) URL.revokeObjectURL(photoPreview);
    setPhotoFile(null);
    setPhotoPreview('');
    setAvatarUploadToken('');
    setAvatarDirty(false);
    setCropZoom(1);
    setCropX(0.5);
    setCropY(0.5);
  }

  async function ensureAvatarUploaded() {
    if (avatarUploadToken && !avatarDirty) return avatarUploadToken;
    if (!photoFile) throw new Error('Please upload a profile photograph to continue.');
    const fd = new FormData();
    fd.append('avatar', photoFile);
    fd.append('zoom', String(cropZoom));
    fd.append('cropX', String(cropX));
    fd.append('cropY', String(cropY));
    const res = await api.uploadRegisterAvatar(fd);
    setAvatarUploadToken(res.avatarUploadToken);
    setAvatarDirty(false);
    return res.avatarUploadToken;
  }

  async function handleLoginSubmit(e) {
    e.preventDefault();
    setErrorMsg('');
    setBusy(true);
    try {
      const payload = await api.login({ identifier: loginIdentifier.trim(), password: loginPassword });
      await hydrateUserSession(payload.user);
      notify(`Welcome back, ${payload.user.name.split(' ')[0]}.`);
      onDone?.(payload.user);
    } catch (err) {
      setErrorMsg(err.message || 'Invalid credentials.');
    } finally {
      setBusy(false);
    }
  }

  async function handleNextFromStep1() {
    setErrorMsg('');
    if (!photoFile && !avatarUploadToken) {
      setErrorMsg('Please upload a profile photograph before continuing.');
      return;
    }
    setBusy(true);
    try {
      await ensureAvatarUploaded();
      setStep(2);
    } catch (err) {
      setErrorMsg(err.message || 'Could not process profile photograph.');
    } finally {
      setBusy(false);
    }
  }

  function handleNextFromStep2() {
    setErrorMsg('');
    const trimmed = fullName.trim();
    if (trimmed.length < 2 || trimmed.length > 100) {
      setErrorMsg('Full name must be between 2 and 100 characters.');
      return;
    }
    setFullName(trimmed);
    setStep(3);
  }

  async function handleSendOtp() {
    setErrorMsg('');
    setDuplicateEmailMsg('');
    const cleanEmail = email.trim().toLowerCase();
    if (!/^\S+@\S+\.\S+$/.test(cleanEmail)) {
      setErrorMsg('Please enter a valid email address.');
      return;
    }
    setBusy(true);
    try {
      const token = await ensureAvatarUploaded();
      const res = await api.requestRegisterOtp({ name: fullName.trim(), email: cleanEmail, avatarUploadToken: token });
      setEmail(cleanEmail);
      setRegistrationId(res.registrationId);
      setOtpSent(true);
      setEmailVerified(false);
      setCompletionToken('');
      setOtpCode('');
      setOtpExpirySec(res.expiresInSeconds || 600);
      setResendCooldownSec(res.resendAfterSeconds || 60);
      setDeliveryMode(res.deliveryMode || '');
      notify(res.deliveryMode === 'smtp' ? 'Verification code sent to your email.' : 'Development test mailer active.');
    } catch (err) {
      if (err.code === 'EMAIL_ALREADY_REGISTERED' || err.status === 409) {
        setDuplicateEmailMsg(err.message || 'This email address is already associated with an ORBINETRA account. Please sign in or use Forgot Password.');
      } else {
        setErrorMsg(err.message || 'Could not send verification code.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleResendOtp() {
    setErrorMsg('');
    if (!registrationId || resendCooldownSec > 0) return;
    setBusy(true);
    try {
      const res = await api.resendRegisterOtp({ registrationId });
      setOtpCode('');
      setOtpExpirySec(res.expiresInSeconds || 600);
      setResendCooldownSec(res.resendAfterSeconds || 60);
      setDeliveryMode(res.deliveryMode || deliveryMode);
      notify('A new verification code has been requested.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not resend verification code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtp() {
    setErrorMsg('');
    if (!/^\d{6}$/.test(otpCode)) {
      setErrorMsg('Enter all 6 digits of the verification code.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.verifyRegisterOtp({ registrationId, otp: otpCode });
      setEmailVerified(true);
      setCompletionToken(res.completionToken);
      setOtpExpirySec(0);
      notify('Email verified successfully.');
    } catch (err) {
      setErrorMsg(err.message || 'Incorrect or expired verification code.');
    } finally {
      setBusy(false);
    }
  }

  function handleResetEmail() {
    setEmailVerified(false);
    setOtpSent(false);
    setOtpCode('');
    setRegistrationId('');
    setCompletionToken('');
    setOtpExpirySec(0);
    setResendCooldownSec(0);
    setDeliveryMode('');
    setErrorMsg('');
    setDuplicateEmailMsg('');
  }

  function buildE164Candidate() {
    const raw = nationalPhone.trim();
    if (!raw) return '';
    if (raw.startsWith('+')) return `+${raw.slice(1).replace(/[^\d]/g, '')}`;
    return `${selectedDial.callingCode}${raw.replace(/[^\d]/g, '')}`;
  }

  function handleNextFromStep4() {
    setErrorMsg('');
    const candidate = buildE164Candidate();
    const e164Digits = candidate.replace(/[^\d]/g, '');
    if (e164Digits.length < 7 || e164Digits.length > 15) {
      setErrorMsg('Please enter a valid international phone number (7–15 digits including country code).');
      return;
    }
    setStep(5);
  }

  function buildDobIso() {
    if (!dobDay || !dobMonth || !dobYear) return '';
    return `${String(dobYear).padStart(4, '0')}-${String(dobMonth).padStart(2, '0')}-${String(dobDay).padStart(2, '0')}`;
  }

  function handleNextFromStep5() {
    setErrorMsg('');
    const iso = buildDobIso();
    if (!iso) {
      setErrorMsg('Please select day, month, and year of birth.');
      return;
    }
    const y = Number(dobYear);
    const m = Number(dobMonth);
    const d = Number(dobDay);
    const dt = new Date(Date.UTC(y, m - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
      setErrorMsg('Please select a valid calendar date.');
      return;
    }
    const now = new Date();
    const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    if (dt > todayUtc) {
      setErrorMsg('Date of birth cannot be in the future.');
      return;
    }
    let age = todayUtc.getUTCFullYear() - y;
    const md = todayUtc.getUTCMonth() - (m - 1);
    if (md < 0 || (md === 0 && todayUtc.getUTCDate() < d)) age -= 1;
    if (age < minAge) {
      setErrorMsg(`You must be at least ${minAge} years old to create an ORBINETRA account.`);
      return;
    }
    setStep(6);
  }

  function handleNextFromStep6() {
    setErrorMsg('');
    if (!homeCountry || !selectedHomeCountry) {
      setErrorMsg('Please select your home country.');
      return;
    }
    setStep(7);
  }

  async function handleCompleteRegistration(e) {
    e.preventDefault();
    setErrorMsg('');
    if (password.length < 12 || password.length > 128) {
      setErrorMsg('Password must be between 12 and 128 characters.');
      return;
    }
    if (password !== passwordConfirm) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const latestAvatarToken = await ensureAvatarUploaded();
      const payload = await api.completeRegistration({
        registrationId,
        completionToken,
        name: fullName.trim(),
        avatarUploadToken: latestAvatarToken,
        phoneNumber: buildE164Candidate(),
        dateOfBirth: buildDobIso(),
        countryOfOrigin: homeCountry,
        password,
        passwordConfirm
      });
      await hydrateUserSession(payload.user);
      setCreatedUser(payload.user);
      setPassword('');
      setPasswordConfirm('');
      notify(`Account created! Your ORBINETRA ID is ${payload.user.userId}.`);
    } catch (err) {
      setErrorMsg(err.message || 'Could not complete registration.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCopyUserId() {
    if (!createdUser?.userId) return;
    try {
      await navigator.clipboard.writeText(createdUser.userId);
      setCopiedId(true);
      notify('ORBINETRA User ID copied.');
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopiedId(false), 2000);
    } catch {
      notify('Select and copy your ID manually.', true);
    }
  }

  // Forgot Password handlers
  async function handleFpRequest(e) {
    e.preventDefault();
    setErrorMsg('');
    setBusy(true);
    try {
      const res = await api.requestForgotPasswordOtp({ identifier: fpIdentifier.trim() });
      setFpResetId(res.resetId);
      setFpDeliveryMode(res.deliveryMode || '');
      setFpStep(2);
      setOtpExpirySec(res.expiresInSeconds || 600);
      setResendCooldownSec(res.resendAfterSeconds || 60);
    } catch (err) {
      setErrorMsg(err.message || 'Could not send reset code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleFpVerify(e) {
    e.preventDefault();
    setErrorMsg('');
    setBusy(true);
    try {
      const res = await api.verifyForgotPasswordOtp({ resetId: fpResetId, otp: fpOtp });
      setFpToken(res.resetToken);
      setFpStep(3);
    } catch (err) {
      setErrorMsg(err.message || 'Invalid or expired reset code.');
    } finally {
      setBusy(false);
    }
  }

  async function handleFpReset(e) {
    e.preventDefault();
    setErrorMsg('');
    if (fpPw.length < 12) {
      setErrorMsg('New password must be at least 12 characters.');
      return;
    }
    if (fpPw !== fpPwConfirm) {
      setErrorMsg('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      await api.resetPassword({ resetId: fpResetId, resetToken: fpToken, password: fpPw, passwordConfirm: fpPwConfirm });
      setFpStep(4);
      setFpPw('');
      setFpPwConfirm('');
      notify('Password reset complete. Sign in with your new password.');
    } catch (err) {
      setErrorMsg(err.message || 'Could not reset password.');
    } finally {
      setBusy(false);
    }
  }

  // Success screen after completing 7-step registration
  if (mode === 'register' && createdUser) {
    const hc = countries.find((c) => c.code === createdUser.countryOfOrigin);
    return (
      <div className="auth-success-card">
        <div className="auth-success-badge">
          <CheckCircle2 size={28} />
        </div>
        <p className="eyebrow" style={{ justifyContent: 'center' }}>Account Activated</p>
        <h2 style={{ fontSize: 28, marginBottom: 6 }}>Welcome to ORBINETRA</h2>
        <p style={{ color: 'var(--text-secondary)', fontSize: 13.5, margin: '0 0 18px' }}>
          Your email is verified and your permanent global reader identity is ready.
        </p>

        <div className="auth-success-identity">
          {createdUser.avatarUrl && (
            <img src={createdUser.avatarUrl} alt={createdUser.name} className="auth-success-avatar" />
          )}
          <div>
            <strong>{createdUser.name}</strong>
            <div className="auth-verified-chip">
              <Check size={12} /> {createdUser.email}
            </div>
            {hc && (
              <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
                {hc.flag} {hc.name}
              </div>
            )}
          </div>
        </div>

        <div className="orb-id-box">
          <span className="orb-id-label">Your Permanent ORBINETRA User ID</span>
          <div className="orb-id-value-row">
            <code>{createdUser.userId}</code>
            <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopyUserId}>
              {copiedId ? <Check size={14} /> : <Copy size={14} />}
              {copiedId ? 'Copied' : 'Copy'}
            </button>
          </div>
          <span className="orb-id-hint">Save this ID — you can sign in with either your verified email or this ID plus your password.</span>
        </div>

        <button type="button" className="btn btn-primary" style={{ width: '100%', marginTop: 18 }} onClick={() => onDone?.(createdUser)}>
          CONTINUE TO ORBINETRA
        </button>
      </div>
    );
  }

  return (
    <div className={standalone ? 'auth-standalone-panel' : ''}>
      <div className="eyebrow">
        <Sparkles size={13} /> ORBINETRA Reader Identity
      </div>

      <h2 style={{ fontSize: mode === 'register' ? 25 : 28, marginBottom: 6 }}>
        {mode === 'login'
          ? 'Welcome back'
          : mode === 'forgot'
            ? 'Reset your password'
            : 'Create your ORBINETRA account'}
      </h2>
      <p style={{ color: 'var(--text-secondary)', fontSize: 13.5, marginBottom: 16 }}>
        {mode === 'login'
          ? 'Sign in using your verified email address or permanent ORBINETRA User ID.'
          : mode === 'forgot'
            ? 'Verify ownership via a six-digit email code to set a new password.'
            : 'Complete all seven quick steps for a verified, personalized global news identity.'}
      </p>

      {mode !== 'forgot' && (
        <div className="auth-tabs" role="tablist" aria-label="Authentication mode">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={mode === 'login' ? 'active' : ''}
            onClick={() => switchMode('login')}
          >
            Sign in
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={mode === 'register' ? 'active' : ''}
            onClick={() => switchMode('register')}
          >
            Create account
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="auth-error-banner" role="alert">
          {errorMsg}
        </div>
      )}

      {/* LOGIN */}
      {mode === 'login' && (
        <form onSubmit={handleLoginSubmit}>
          <div className="field-group">
            <label htmlFor="auth-identifier">Email Address or ORBINETRA User ID</label>
            <input
              id="auth-identifier"
              className="input-control"
              required
              value={loginIdentifier}
              onChange={(e) => setLoginIdentifier(e.target.value)}
              placeholder="you@example.com or ORB-XXXXXXXXXXXX"
              autoComplete="username"
            />
          </div>

          <div className="field-group">
            <label htmlFor="auth-login-password">Password</label>
            <div className="pw-input-wrap">
              <input
                id="auth-login-password"
                className="input-control"
                type={showLoginPw ? 'text' : 'password'}
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Your account password"
                autoComplete="current-password"
              />
              <button
                type="button"
                className="pw-toggle-btn"
                onClick={() => setShowLoginPw((v) => !v)}
                aria-label={showLoginPw ? 'Hide password' : 'Show password'}
              >
                {showLoginPw ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
            <button
              type="button"
              className="text-link-btn"
              onClick={() => {
                resetForgotState(loginIdentifier.includes('@') || /^orb-/i.test(loginIdentifier) ? loginIdentifier.trim() : '');
                setMode('forgot');
                setErrorMsg('');
                onModeChange?.('forgot');
              }}
            >
              Forgot password?
            </button>
          </div>

          <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
            {busy ? 'Signing in…' : 'Sign in securely'}
          </button>
        </form>
      )}

      {/* FORGOT PASSWORD */}
      {mode === 'forgot' && (
        <div>
          {fpStep === 1 && (
            <form onSubmit={handleFpRequest}>
              <div className="field-group">
                <label htmlFor="fp-identifier">Email Address or ORBINETRA User ID</label>
                <input
                  id="fp-identifier"
                  className="input-control"
                  required
                  value={fpIdentifier}
                  onChange={(e) => setFpIdentifier(e.target.value)}
                  placeholder="you@example.com or ORB-XXXXXXXXXXXX"
                />
              </div>
              <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
                {busy ? 'Sending code…' : 'Send Password Reset Code'}
              </button>
            </form>
          )}
          {fpStep === 2 && (
            <form onSubmit={handleFpVerify}>
              {fpDeliveryMode === 'dev_console_fallback' && (
                <div className="auth-dev-note">
                  Development mode: SMTP is not configured in <code>.env</code>. Check the backend terminal log for the test reset code.
                </div>
              )}
              <p style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 0 }}>
                Enter the 6-digit code sent to your account email. Expires in <strong>{formatTimer(otpExpirySec)}</strong>.
              </p>
              <OtpDigitsInput value={fpOtp} onChange={setFpOtp} disabled={busy || otpExpirySec === 0} />
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, gap: 8 }}>
                <button
                  type="button"
                  className="text-link-btn"
                  disabled={busy || resendCooldownSec > 0}
                  onClick={handleFpRequest}
                >
                  {resendCooldownSec > 0 ? `Resend code in ${resendCooldownSec}s` : 'Resend reset code'}
                </button>
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy || fpOtp.length !== 6 || otpExpirySec === 0}>
                  {busy ? 'Verifying…' : 'Verify Reset Code'}
                </button>
              </div>
            </form>
          )}
          {fpStep === 3 && (
            <form onSubmit={handleFpReset}>
              <div className="field-group">
                <label htmlFor="fp-pw">New Password (12–128 characters)</label>
                <input
                  id="fp-pw"
                  className="input-control"
                  type="password"
                  required
                  minLength={12}
                  maxLength={128}
                  value={fpPw}
                  onChange={(e) => setFpPw(e.target.value)}
                />
                <div className="pw-strength-meter">
                  <div className={`pw-strength-bar tone-${strength.tone}`} style={{ width: `${Math.min(100, strength.score * 25)}%` }} />
                </div>
                <span className="field-hint">{strength.label}</span>
              </div>
              <div className="field-group">
                <label htmlFor="fp-pw-confirm">Confirm New Password</label>
                <input
                  id="fp-pw-confirm"
                  className="input-control"
                  type="password"
                  required
                  value={fpPwConfirm}
                  onChange={(e) => setFpPwConfirm(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-primary" style={{ width: '100%' }} disabled={busy}>
                {busy ? 'Updating…' : 'Update Password'}
              </button>
            </form>
          )}
          {fpStep === 4 && (
            <div style={{ textAlign: 'center', padding: '12px 0' }}>
              <CheckCircle2 size={32} color="var(--emerald-bright)" />
              <p style={{ marginTop: 10 }}>Your password has been updated. Your permanent ORBINETRA User ID remains unchanged.</p>
            </div>
          )}
          <div style={{ marginTop: 14, textAlign: 'center' }}>
            <button type="button" className="text-link-btn" onClick={() => switchMode('login')}>
              ← Back to Sign in
            </button>
          </div>
        </div>
      )}

      {/* 7-STEP REGISTRATION WIZARD */}
      {mode === 'register' && (
        <div className="reg-wizard">
          <div className="wizard-progress" aria-label={`Registration step ${step} of 7`}>
            <div className="wizard-step-meta">
              <span>Step {step} of 7</span>
              <strong>{WIZARD_STEPS[step - 1].label}</strong>
            </div>
            <div className="wizard-bar-track">
              <div className="wizard-bar-fill" style={{ width: `${(step / 7) * 100}%` }} />
            </div>
            <div className="wizard-dots" aria-hidden="true">
              {WIZARD_STEPS.map((s) => (
                <span key={s.id} className={`wizard-dot ${s.id === step ? 'active' : s.id < step ? 'done' : ''}`} />
              ))}
            </div>
          </div>

          {/* Step 1: Profile Photograph */}
          {step === 1 && (
            <form className="wizard-step-body" onSubmit={(e) => { e.preventDefault(); handleNextFromStep1(); }}>
              <div className="avatar-upload-stage">
                <div className="avatar-crop-circle">
                  {photoPreview ? (
                    <img
                      src={photoPreview}
                      alt="Profile photograph preview"
                      style={{
                        transform: `scale(${cropZoom})`,
                        objectPosition: `${Math.round(cropX * 100)}% ${Math.round(cropY * 100)}%`
                      }}
                    />
                  ) : (
                    <div className="avatar-crop-placeholder">
                      <Camera size={28} />
                      <span>Upload photo</span>
                    </div>
                  )}
                </div>

                <div className="avatar-upload-controls">
                  <label className="btn btn-ghost btn-sm sr-only-focus-parent" style={{ cursor: 'pointer' }}>
                    <Upload size={14} /> {photoPreview ? 'Change photograph' : 'Choose photograph'}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={handleSelectPhoto}
                    />
                  </label>
                  {photoPreview && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={handleRemovePhoto}>
                      Remove
                    </button>
                  )}
                  <span className="field-hint">JPG, PNG, or WebP · Max 5 MB · Required</span>
                </div>
              </div>

              {photoPreview && (
                <div className="crop-sliders">
                  <label>
                    <span>Zoom ({cropZoom.toFixed(1)}×)</span>
                    <input
                      type="range"
                      min="1"
                      max="2.5"
                      step="0.05"
                      value={cropZoom}
                      onChange={(e) => { setCropZoom(Number(e.target.value)); setAvatarDirty(true); }}
                    />
                  </label>
                  <label>
                    <span>Horizontal Position</span>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.02"
                      value={cropX}
                      onChange={(e) => { setCropX(Number(e.target.value)); setAvatarDirty(true); }}
                    />
                  </label>
                  <label>
                    <span>Vertical Position</span>
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.02"
                      value={cropY}
                      onChange={(e) => { setCropY(Number(e.target.value)); setAvatarDirty(true); }}
                    />
                  </label>
                </div>
              )}

              <p className="privacy-micro-note">
                This photograph is stored strictly as your profile picture (EXIF metadata stripped, re-encoded to WebP). It is not used for biometric or identity verification.
              </p>

              <div className="wizard-nav-row">
                <span />
                <button type="submit" className="btn btn-primary" disabled={busy || (!photoFile && !avatarUploadToken)}>
                  {busy ? 'Uploading…' : 'Next: Full Name →'}
                </button>
              </div>
            </form>
          )}

          {/* Step 2: Full Name */}
          {step === 2 && (
            <form className="wizard-step-body" onSubmit={(e) => { e.preventDefault(); handleNextFromStep2(); }}>
              <div className="field-group">
                <label htmlFor="reg-fullname"><UserRound size={14} style={{ verticalAlign: 'text-bottom' }} /> Full Name</label>
                <input
                  id="reg-fullname"
                  className="input-control"
                  required
                  minLength={2}
                  maxLength={100}
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Enter your full name (international scripts supported)"
                  autoComplete="name"
                />
                <span className="field-hint">2–100 characters. Spaces at the edges are trimmed automatically.</span>
              </div>
              <div className="wizard-nav-row">
                <button type="button" className="btn btn-ghost" onClick={() => setStep(1)}>← Back</button>
                <button type="submit" className="btn btn-primary">Next: Email Verification →</button>
              </div>
            </form>
          )}

          {/* Step 3: Email & OTP Verification */}
          {step === 3 && (
            <div className="wizard-step-body">
              <div className="field-group">
                <label htmlFor="reg-email"><Mail size={14} style={{ verticalAlign: 'text-bottom' }} /> Email Address</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    id="reg-email"
                    className="input-control"
                    type="email"
                    required
                    disabled={otpSent || emailVerified}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    autoComplete="email"
                  />
                  {!otpSent && !emailVerified && (
                    <button type="button" className="btn btn-primary btn-sm" onClick={handleSendOtp} disabled={busy} style={{ whiteSpace: 'nowrap' }}>
                      {busy ? 'Sending…' : 'Send Code'}
                    </button>
                  )}
                </div>
                {(otpSent || emailVerified) && (
                  <button type="button" className="text-link-btn" style={{ marginTop: 6 }} onClick={handleResetEmail}>
                    Change email address
                  </button>
                )}
              </div>

              {duplicateEmailMsg && (
                <div className="auth-dev-note" role="alert" style={{ marginBottom: 12 }}>
                  <p style={{ margin: '0 0 10px', fontWeight: 500 }}>{duplicateEmailMsg}</p>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        setLoginIdentifier(email.trim().toLowerCase());
                        setDuplicateEmailMsg('');
                        switchMode('login');
                      }}
                    >
                      Sign In
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        resetForgotState(email.trim().toLowerCase());
                        setDuplicateEmailMsg('');
                        setMode('forgot');
                        setErrorMsg('');
                        onModeChange?.('forgot');
                      }}
                    >
                      Forgot Password
                    </button>
                  </div>
                </div>
              )}

              {otpSent && !emailVerified && (
                <div className="otp-panel">
                  {deliveryMode === 'dev_console_fallback' && (
                    <div className="auth-dev-note">
                      <strong>Development test mailer active:</strong> SMTP is not configured in <code>.env</code> yet. Read the 6-digit test OTP from the backend terminal log.
                    </div>
                  )}
                  <div className="otp-panel-head">
                    <span>Enter 6-digit verification code</span>
                    <span className="otp-timer">Expires {formatTimer(otpExpirySec)}</span>
                  </div>
                  <OtpDigitsInput value={otpCode} onChange={setOtpCode} disabled={busy || otpExpirySec === 0} />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 12, gap: 8 }}>
                    <button
                      type="button"
                      className="text-link-btn"
                      disabled={busy || resendCooldownSec > 0}
                      onClick={handleResendOtp}
                    >
                      {resendCooldownSec > 0 ? `Resend code in ${resendCooldownSec}s` : 'Resend verification code'}
                    </button>
                    <button type="button" className="btn btn-primary btn-sm" disabled={busy || otpCode.length !== 6 || otpExpirySec === 0} onClick={handleVerifyOtp}>
                      {busy ? 'Verifying…' : 'Verify Code'}
                    </button>
                  </div>
                </div>
              )}

              {emailVerified && (
                <div className="auth-verified-banner">
                  <CheckCircle2 size={16} /> Email address verified: <strong>{email}</strong>
                </div>
              )}

              <div className="wizard-nav-row">
                <button type="button" className="btn btn-ghost" onClick={() => setStep(2)}>← Back</button>
                <button type="button" className="btn btn-primary" disabled={!emailVerified} onClick={() => setStep(4)}>
                  Next: Phone Number →
                </button>
              </div>
            </div>
          )}

          {/* Step 4: Phone Number */}
          {step === 4 && (
            <form className="wizard-step-body" onSubmit={(e) => { e.preventDefault(); handleNextFromStep4(); }}>
              <div className="field-group">
                <label htmlFor="reg-dial-code"><Phone size={14} style={{ verticalAlign: 'text-bottom' }} /> Country Dialing Code</label>
                <select
                  id="reg-dial-code"
                  className="input-control"
                  value={dialIso}
                  onChange={(e) => setDialIso(e.target.value)}
                >
                  {(callingCodes.length > 0 ? callingCodes : [{ code: 'IN', flag: '🇮🇳', name: 'India', callingCode: '+91' }, { code: 'US', flag: '🇺🇸', name: 'United States', callingCode: '+1' }]).map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.name} ({c.callingCode})
                    </option>
                  ))}
                </select>
              </div>

              <div className="field-group">
                <label htmlFor="reg-phone">Phone Number</label>
                <input
                  id="reg-phone"
                  className="input-control"
                  type="tel"
                  required
                  value={nationalPhone}
                  onChange={(e) => setNationalPhone(e.target.value)}
                  placeholder="98765 43210"
                  autoComplete="tel-national"
                />
                <span className="field-hint">
                  Stored privately in international E.164 format ({buildE164Candidate() || `${selectedDial.callingCode}...`}). Not SMS-verified.
                </span>
              </div>

              <div className="wizard-nav-row">
                <button type="button" className="btn btn-ghost" onClick={() => setStep(3)}>← Back</button>
                <button type="submit" className="btn btn-primary">Next: Date of Birth →</button>
              </div>
            </form>
          )}

          {/* Step 5: Date of Birth */}
          {step === 5 && (
            <form className="wizard-step-body" onSubmit={(e) => { e.preventDefault(); handleNextFromStep5(); }}>
              <div className="dob-picker-grid">
                <div className="field-group">
                  <label htmlFor="reg-dob-day">Day</label>
                  <select id="reg-dob-day" className="input-control" value={dobDay} onChange={(e) => setDobDay(e.target.value)}>
                    <option value="">Day</option>
                    {Array.from({ length: 31 }, (_, i) => i + 1).map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="reg-dob-month">Month</label>
                  <select id="reg-dob-month" className="input-control" value={dobMonth} onChange={(e) => setDobMonth(e.target.value)}>
                    <option value="">Month</option>
                    {MONTHS.map((m, idx) => (
                      <option key={m} value={idx + 1}>{m}</option>
                    ))}
                  </select>
                </div>
                <div className="field-group">
                  <label htmlFor="reg-dob-year">Year</label>
                  <select id="reg-dob-year" className="input-control" value={dobYear} onChange={(e) => setDobYear(e.target.value)}>
                    <option value="">Year</option>
                    {years.map((y) => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="privacy-micro-note">
                Your date of birth is private and never shown publicly. You must be at least {minAge} years old to register.
              </p>
              <div className="wizard-nav-row">
                <button type="button" className="btn btn-ghost" onClick={() => setStep(4)}>← Back</button>
                <button type="submit" className="btn btn-primary">Next: Home Country →</button>
              </div>
            </form>
          )}

          {/* Step 6: Home Country */}
          {step === 6 && (
            <form className="wizard-step-body" onSubmit={(e) => { e.preventDefault(); handleNextFromStep6(); }}>
              <div className="field-group">
                <label htmlFor="reg-country-search"><Globe2 size={14} style={{ verticalAlign: 'text-bottom' }} /> Search Home Country</label>
                <div className="pw-input-wrap">
                  <input
                    id="reg-country-search"
                    className="input-control"
                    value={countrySearch}
                    onChange={(e) => setCountrySearch(e.target.value)}
                    placeholder="Search country name or code (e.g. India, IN, US)…"
                  />
                  <Search size={15} className="search-icon-inline" />
                </div>
              </div>

              <div className="country-radio-list" role="listbox" aria-label="Home country">
                {filteredCountries.map((c) => {
                  const active = homeCountry === c.code;
                  return (
                    <button
                      key={c.code}
                      type="button"
                      role="option"
                      aria-selected={active}
                      className={`country-radio-item ${active ? 'active' : ''}`}
                      onClick={() => setHomeCountry(c.code)}
                    >
                      <span>{c.flag} {c.name}</span>
                      <span className="country-code-tag">{c.code}</span>
                    </button>
                  );
                })}
              </div>

              {selectedHomeCountry && (
                <p className="field-hint" style={{ marginTop: 8 }}>
                  Selected home country: <strong>{selectedHomeCountry.flag} {selectedHomeCountry.name} ({selectedHomeCountry.code})</strong>. This initializes your personalized news briefing without blocking any other country.
                </p>
              )}

              <div className="wizard-nav-row">
                <button type="button" className="btn btn-ghost" onClick={() => setStep(5)}>← Back</button>
                <button type="submit" className="btn btn-primary">Next: Password →</button>
              </div>
            </form>
          )}

          {/* Step 7: Permanent Password */}
          {step === 7 && (
            <form className="wizard-step-body" onSubmit={handleCompleteRegistration}>
              <div className="field-group">
                <label htmlFor="reg-pw"><Lock size={14} style={{ verticalAlign: 'text-bottom' }} /> Create Password (12–128 characters)</label>
                <div className="pw-input-wrap">
                  <input
                    id="reg-pw"
                    className="input-control"
                    type={showRegPw ? 'text' : 'password'}
                    required
                    minLength={12}
                    maxLength={128}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 12 characters"
                    autoComplete="new-password"
                  />
                  <button
                    type="button"
                    className="pw-toggle-btn"
                    onClick={() => setShowRegPw((v) => !v)}
                    aria-label={showRegPw ? 'Hide password' : 'Show password'}
                  >
                    {showRegPw ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
                <div className="pw-strength-meter">
                  <div className={`pw-strength-bar tone-${strength.tone}`} style={{ width: `${Math.min(100, strength.score * 25)}%` }} />
                </div>
                <span className="field-hint">{strength.label}</span>
              </div>

              <div className="field-group">
                <label htmlFor="reg-pw-confirm"><KeyRound size={14} style={{ verticalAlign: 'text-bottom' }} /> Confirm Password</label>
                <input
                  id="reg-pw-confirm"
                  className="input-control"
                  type={showRegPw ? 'text' : 'password'}
                  required
                  value={passwordConfirm}
                  onChange={(e) => setPasswordConfirm(e.target.value)}
                  placeholder="Re-enter your password"
                  autoComplete="new-password"
                />
              </div>

              <div className="wizard-nav-row">
                <button type="button" className="btn btn-ghost" onClick={() => setStep(6)} disabled={busy}>← Back</button>
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  {busy ? 'Creating account…' : 'Complete Registration'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      <p style={{ display: 'flex', alignItems: 'center', gap: 6, margin: '16px 0 0', fontSize: 11.5, color: 'var(--text-muted)' }}>
        <ShieldCheck size={14} color="var(--emerald-bright)" />
        Argon2id password hashing, HMAC-protected OTPs &amp; HTTP-only JWT session cookies.
      </p>
    </div>
  );
}

export default function AuthModal() {
  const { authModal, setAuthModal } = useApp();
  const dialogRef = useRef(null);

  useEffect(() => {
    if (!authModal) return undefined;
    const prevOverflow = document.body.style.overflow;
    const prevFocused = document.activeElement;
    document.body.style.overflow = 'hidden';

    const focusTimer = window.setTimeout(() => {
      const firstInput = dialogRef.current?.querySelector('input:not([disabled]), button:not([disabled]), select:not([disabled])');
      firstInput?.focus();
    }, 20);

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        setAuthModal(null);
        return;
      }
      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      if (prevFocused && typeof prevFocused.focus === 'function') {
        try { prevFocused.focus(); } catch { /* ignore */ }
      }
    };
  }, [authModal, setAuthModal]);

  if (!authModal) return null;

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={() => setAuthModal(null)}>
      <section
        ref={dialogRef}
        className={`auth-modal ${authModal === 'register' ? 'auth-modal-wide' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={authModal === 'register' ? 'Create your ORBINETRA account' : 'Sign in to ORBINETRA'}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <button type="button" className="modal-close-btn" onClick={() => setAuthModal(null)} aria-label="Close modal">
          <X size={18} />
        </button>

        <AuthPanel
          mode={authModal}
          onModeChange={(next) => setAuthModal(next)}
          onDone={() => setAuthModal(null)}
        />
      </section>
    </div>
  );
}
