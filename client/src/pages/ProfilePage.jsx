import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle, Bookmark, Camera, Check, CheckCircle2, Copy, Globe2,
  KeyRound, Lock, LogOut, Mail, ShieldCheck, UserRound
} from 'lucide-react';
import { useApp } from '../context/AppContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import { api } from '../services/api.js';
import { formatDateTime, getTodayIsoInTz } from '../utils/formatters.js';
import { LoadingGrid } from '../components/StateViews.jsx';
import PageTransition from '../components/PageTransition.jsx';

const IMMUTABLE_EMAIL_NOTICE = 'Your verified email address is permanently linked to your ORBINETRA account and cannot be changed.';

export default function ProfilePage() {
  useDocumentTitle('User Profile', 'Manage your ORBINETRA profile, permanent User ID, password, and country briefing.', { robots: 'noindex, nofollow' });
  const { authReady, user, setUser, setAuthModal, signOut, updateProfile, savedArticles, countries, preferences, notify } = useApp();
  const todayIso = getTodayIsoInTz(preferences.timezone);

  const [name, setName] = useState(user?.name || '');
  const [phoneNumber, setPhoneNumber] = useState(user?.phoneNumber || '');
  const [dateOfBirth, setDateOfBirth] = useState(user?.dateOfBirth || '');
  const [countryOfOrigin, setCountryOfOrigin] = useState(user?.countryOfOrigin || 'IN');
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarBroken, setAvatarBroken] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef(null);

  // Separate password change state
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newPasswordConfirm, setNewPasswordConfirm] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  useEffect(() => {
    setAvatarBroken(false);
    setName(user?.name || '');
    setPhoneNumber(user?.phoneNumber || '');
    setDateOfBirth(user?.dateOfBirth || '');
    setCountryOfOrigin(user?.countryOfOrigin || 'IN');
  }, [user]);

  useEffect(() => () => {
    window.clearTimeout(copyTimerRef.current);
  }, []);

  async function handleCopyId() {
    if (!user?.userId) return;
    try {
      await navigator.clipboard.writeText(user.userId);
      setCopied(true);
      notify('Permanent ORBINETRA User ID copied.');
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000);
    } catch {
      notify('Copy the ID manually.', true);
    }
  }

  async function handleSaveProfile(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const patch = { name: name.trim() };
      if (phoneNumber.trim()) patch.phoneNumber = phoneNumber.trim();
      if (dateOfBirth) patch.dateOfBirth = dateOfBirth;
      if (countryOfOrigin) patch.countryOfOrigin = countryOfOrigin;
      await updateProfile(patch);
    } catch (err) {
      notify(err.message || 'Could not update profile.', true);
    } finally {
      setSaving(false);
    }
  }

  async function handleAvatarUpload(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      notify('Profile photograph must be 5 MB or smaller.', true);
      return;
    }
    setUploadingAvatar(true);
    try {
      const fd = new FormData();
      fd.append('avatar', file);
      const res = await api.updateAvatar(fd);
      if (res?.user) {
        setUser(res.user);
        notify('Profile photograph updated.');
      }
    } catch (err) {
      notify(err.message || 'Could not upload avatar.', true);
    } finally {
      setUploadingAvatar(false);
      event.target.value = '';
    }
  }

  async function handleChangePassword(event) {
    event.preventDefault();
    if (newPassword !== newPasswordConfirm) {
      notify('New passwords do not match.', true);
      return;
    }
    setPwBusy(true);
    try {
      await api.changePassword({ currentPassword, newPassword, newPasswordConfirm });
      setCurrentPassword('');
      setNewPassword('');
      setNewPasswordConfirm('');
      notify('Password updated successfully.');
    } catch (err) {
      notify(err.message || 'Could not change password.', true);
    } finally {
      setPwBusy(false);
    }
  }

  const homeCountryObj = countries.find((c) => c.code === user?.countryOfOrigin);
  const preferredCountryObj = countries.find((c) => c.code === (preferences.preferredCountry || user?.countryOfOrigin));

  return (
    <PageTransition>
      <div className="container">
        <div className="page-hero">
          <p className="eyebrow"><UserRound size={13} /> Reader Identity</p>
          <h1>User Profile</h1>
          <p>View your permanent verified email and ORBINETRA User ID, manage your photograph, personal details, password, and country briefing.</p>
        </div>

        {!authReady ? (
          <LoadingGrid count={3} />
        ) : !user ? (
          <div className="panel-card" style={{ maxWidth: 560 }}>
            <h3>Sign in to access your profile</h3>
            <p style={{ color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.6 }}>
              Create a verified ORBINETRA account with our seven-step wizard or sign in with your email address or permanent ORBINETRA User ID.
            </p>
            <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-primary" onClick={() => setAuthModal('login')}>
                Sign in
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => setAuthModal('register')}>
                Create account
              </button>
            </div>
          </div>
        ) : (
          <div className="profile-dashboard-grid">
            {/* Identity Header Banner */}
            <div className="panel-card profile-identity-banner">
              <div className="profile-avatar-block">
                <div className="profile-avatar-ring">
                  {user.avatarUrl && !avatarBroken ? (
                    <img src={user.avatarUrl} alt={user.name} onError={() => setAvatarBroken(true)} />
                  ) : (
                    <span>{user.name?.slice(0, 1).toUpperCase() || 'U'}</span>
                  )}
                </div>
                <label className="btn btn-ghost btn-sm sr-only-focus-parent" style={{ cursor: 'pointer' }}>
                  <Camera size={14} /> {uploadingAvatar ? 'Uploading…' : 'Change photo'}
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={handleAvatarUpload} disabled={uploadingAvatar} />
                </label>
              </div>

              <div className="profile-identity-meta">
                <h2>{user.name}</h2>
                <div className="profile-chip-row">
                  <span className={`auth-verified-chip ${user.emailVerified ? '' : 'pending'}`}>
                    {user.emailVerified ? <CheckCircle2 size={12} /> : <AlertTriangle size={12} />}
                    {user.emailVerified ? 'Email verified · permanent' : 'Email verification pending'}
                  </span>
                  <span className="profile-status-pill">{user.accountStatus || 'active'}</span>
                  <span className="profile-status-pill">{user.role}</span>
                  {homeCountryObj && (
                    <span className="profile-status-pill">{homeCountryObj.flag} {homeCountryObj.name}</span>
                  )}
                </div>

                <div className="orb-id-inline">
                  <span>Permanent ORBINETRA ID:</span>
                  <code>{user.userId || '—'}</code>
                  {user.userId && (
                    <button type="button" className="btn btn-ghost btn-sm" onClick={handleCopyId}>
                      {copied ? <Check size={13} /> : <Copy size={13} />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                  )}
                </div>

                <p className="field-hint" style={{ marginTop: 6 }}>
                  Member since {user.createdAt ? formatDateTime(user.createdAt, preferences.timezone) : '—'} · Phone numbers are stored privately (not SMS-verified) · Date of birth is never public.
                </p>
              </div>
            </div>

            {user.requiresOnboardingCompletion && (
              <div className="panel-card auth-dev-note" style={{ gridColumn: '1 / -1' }}>
                <AlertTriangle size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />
                <strong>Complete your profile:</strong> Add your profile photograph, phone number, date of birth, and home country below to finish onboarding.
              </div>
            )}

            {/* Editable Profile Details */}
            <div className="panel-card">
              <h3>Personal Information</h3>
              <form onSubmit={handleSaveProfile}>
                <div className="field-group">
                  <label htmlFor="profile-name">Full Name</label>
                  <input
                    id="profile-name"
                    className="input-control"
                    minLength={2}
                    maxLength={100}
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="profile-phone">Phone Number (International E.164, private)</label>
                  <input
                    id="profile-phone"
                    className="input-control"
                    type="tel"
                    placeholder="+919876543210"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="profile-dob">Date of Birth (private — never public)</label>
                  <input
                    id="profile-dob"
                    className="input-control"
                    type="date"
                    max={todayIso}
                    value={dateOfBirth}
                    onChange={(e) => setDateOfBirth(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label htmlFor="profile-country">Home Country</label>
                  <select
                    id="profile-country"
                    className="input-control"
                    value={countryOfOrigin}
                    onChange={(e) => setCountryOfOrigin(e.target.value)}
                  >
                    {countries.map((c) => (
                      <option key={c.code} value={c.code}>{c.flag} {c.name} ({c.code})</option>
                    ))}
                  </select>
                </div>
                <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
                  <button type="submit" className="btn btn-primary" disabled={saving}>
                    {saving ? 'Saving…' : 'Save Profile Changes'}
                  </button>
                  <button type="button" className="btn btn-ghost" onClick={signOut}>
                    <LogOut size={15} /> Sign out
                  </button>
                </div>
              </form>
            </div>

            {/* Immutable Email & Password Security */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
              <div className="panel-card">
                <h3><Mail size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} /> Permanent Email Address</h3>
                <div className="field-group">
                  <label htmlFor="profile-email-readonly">
                    <Lock size={12} style={{ verticalAlign: 'text-bottom', marginRight: 4 }} />
                    Registered Email (Read-only)
                  </label>
                  <input
                    id="profile-email-readonly"
                    className="input-control"
                    value={user.email || ''}
                    readOnly
                    disabled
                    aria-readonly="true"
                  />
                </div>
                <p className="privacy-micro-note" style={{ marginTop: 4 }}>
                  {IMMUTABLE_EMAIL_NOTICE}
                </p>
              </div>

              <div className="panel-card">
                <h3><KeyRound size={16} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} /> Change Password</h3>
                <form onSubmit={handleChangePassword}>
                  <div className="field-group">
                    <label htmlFor="cur-pw">Current Password</label>
                    <input
                      id="cur-pw"
                      className="input-control"
                      type="password"
                      autoComplete="current-password"
                      required
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="new-pw">New Password (12–128 chars)</label>
                    <input
                      id="new-pw"
                      className="input-control"
                      type="password"
                      autoComplete="new-password"
                      minLength={12}
                      maxLength={128}
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                  </div>
                  <div className="field-group">
                    <label htmlFor="new-pw-c">Confirm New Password</label>
                    <input
                      id="new-pw-c"
                      className="input-control"
                      type="password"
                      autoComplete="new-password"
                      minLength={12}
                      maxLength={128}
                      required
                      value={newPasswordConfirm}
                      onChange={(e) => setNewPasswordConfirm(e.target.value)}
                    />
                  </div>
                  <button type="submit" className="btn btn-primary btn-sm" disabled={pwBusy}>
                    {pwBusy ? 'Updating…' : 'Update Password'}
                  </button>
                </form>
              </div>
            </div>

            {/* Reading Overview */}
            <div className="panel-card" style={{ gridColumn: '1 / -1' }}>
              <h3>Reading Overview</h3>
              <div className="setting-row">
                <div>
                  <strong>Security &amp; Session</strong>
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    <ShieldCheck size={14} style={{ verticalAlign: 'text-bottom', marginRight: 5 }} />
                    Argon2id credentials · HTTP-only JWT cookie
                  </div>
                </div>
                {user.role === 'admin' && (
                  <Link to="/admin" className="btn btn-ghost btn-sm">Admin Dashboard</Link>
                )}
              </div>
              <div className="setting-row">
                <div>
                  <strong>Saved Articles</strong>
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    {savedArticles.length} stories in your reading list
                  </div>
                </div>
                <Link to="/saved" className="btn btn-ghost btn-sm">
                  <Bookmark size={14} /> Open Saved
                </Link>
              </div>
              <div className="setting-row">
                <div>
                  <strong>Preferred News Briefing Country</strong>
                  <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
                    {preferredCountryObj ? `${preferredCountryObj.flag} ${preferredCountryObj.name} (${preferredCountryObj.code})` : (preferences.preferredCountry || 'Not selected (Global)')}
                  </div>
                </div>
                <Link to="/settings" className="btn btn-ghost btn-sm">
                  <Globe2 size={14} /> Change Preference
                </Link>
              </div>
            </div>
          </div>
        )}
      </div>
    </PageTransition>
  );
}
