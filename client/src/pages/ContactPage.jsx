import { useEffect, useState } from 'react';
import { Mail, MessageSquare, Send } from 'lucide-react';
import { api } from '../services/api.js';
import { useApp } from '../context/AppContext.jsx';
import { useDocumentTitle } from '../hooks/useDocumentTitle.js';
import PageTransition from '../components/PageTransition.jsx';

export default function ContactPage() {
  useDocumentTitle('Contact & Support', 'Send feedback, corrections, or technical inquiries to ORBINETRA.');
  const { user, notify } = useApp();
  const [form, setForm] = useState({
    name: user?.name || '',
    email: user?.email || '',
    category: 'General',
    subject: '',
    message: ''
  });
  const [busy, setBusy] = useState(false);
  const [submittedNote, setSubmittedNote] = useState('');

  useEffect(() => {
    if (!user) return;
    setForm((prev) => ({
      ...prev,
      name: prev.name || user.name || '',
      email: prev.email || user.email || ''
    }));
  }, [user]);

  async function handleSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setSubmittedNote('');
    try {
      const res = await api.submitContact(form);
      setSubmittedNote(res.message);
      notify('Support message sent.');
      setForm((prev) => ({ ...prev, subject: '', message: '' }));
    } catch (error) {
      notify(error.message || 'Please check your message fields.', true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <PageTransition>
      <div className="container">
        <div className="page-hero">
          <p className="eyebrow"><MessageSquare size={13} /> Support &amp; Editorial Desk</p>
          <h1>Contact &amp; Support</h1>
          <p>Report broken links, request source coverage, or submit technical feedback.</p>
        </div>

        <div className="two-col-layout">
          <div className="panel-card">
            <h3>Send a Message</h3>
            <form onSubmit={handleSubmit}>
              <div className="field-group">
                <label htmlFor="contact-name">Your Name</label>
                <input
                  id="contact-name"
                  className="input-control"
                  required
                  minLength={2}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Alex Reader"
                />
              </div>

              <div className="field-group">
                <label htmlFor="contact-email">Email Address</label>
                <input
                  id="contact-email"
                  type="email"
                  className="input-control"
                  required
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="alex@example.com"
                />
              </div>

              <div className="field-group">
                <label htmlFor="contact-category">Topic</label>
                <select
                  id="contact-category"
                  className="input-control"
                  value={form.category}
                  onChange={(e) => setForm({ ...form, category: e.target.value })}
                >
                  <option value="General">General Inquiry</option>
                  <option value="Editorial">Editorial &amp; Sources</option>
                  <option value="Technical Support">Technical Support</option>
                  <option value="Correction">Correction Request</option>
                  <option value="Partnerships">Partnerships</option>
                </select>
              </div>

              <div className="field-group">
                <label htmlFor="contact-subject">Subject</label>
                <input
                  id="contact-subject"
                  className="input-control"
                  required
                  minLength={3}
                  value={form.subject}
                  onChange={(e) => setForm({ ...form, subject: e.target.value })}
                  placeholder="Summary of your inquiry"
                />
              </div>

              <div className="field-group">
                <label htmlFor="contact-message">Message</label>
                <textarea
                  id="contact-message"
                  className="input-control"
                  rows={4}
                  required
                  minLength={10}
                  value={form.message}
                  onChange={(e) => setForm({ ...form, message: e.target.value })}
                  placeholder="Share details, country feed, or URL if applicable…"
                />
              </div>

              <button type="submit" className="btn btn-primary" disabled={busy}>
                <Send size={15} /> {busy ? 'Sending…' : 'Submit Inquiry'}
              </button>
            </form>

            {submittedNote && (
              <div className="mode-notice" role="status" style={{ marginTop: 16, marginBottom: 0 }}>
                {submittedNote}
              </div>
            )}
          </div>

          <div className="panel-card">
            <h3>Frequently Asked Questions</h3>
            <div className="setting-row">
              <div>
                <strong>How does ORBINETRA source and attribute live news?</strong>
                <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  ORBINETRA never fabricates headlines or presents placeholder content as real news. Live publisher RSS feeds and configured news APIs synchronize stories into MongoDB with original publisher attribution.
                </p>
              </div>
            </div>
            <div className="setting-row">
              <div>
                <strong>Direct Support</strong>
                <p style={{ margin: '6px 0 0', fontSize: 13.5, color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Mail size={14} /> <a href="mailto:support@orbinetra.news" className="read-link">support@orbinetra.news</a>
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </PageTransition>
  );
}
