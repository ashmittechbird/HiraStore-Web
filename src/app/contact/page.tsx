import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CONTACT_TOPICS, submitContact } from '@/lib/backend';
import { whatsappLink, instagramUrl } from '@/lib/contact';
import { useFrappeAuth } from '@/lib/frappe';
import { CONTACT_EMAIL } from '@/lib/structuredData.mjs';

/**
 * Contact page. Each message is saved as a Lead in ERPNext (hira.api.contact),
 * so it lands in CRM with the sender's details instead of in an inbox.
 *
 * `?topic=` preselects the topic, so other pages can link straight here.
 */

const MESSAGE_MIN = 10;

export default function ContactPage() {
  const { currentUser } = useFrappeAuth();
  const [params] = useSearchParams();
  const initialTopic: string = CONTACT_TOPICS.find(t => t === params.get('topic')) || CONTACT_TOPICS[0];
  const [form, setForm] = useState({ full_name: '', email: '', phone: '', topic: initialTopic, message: '', website: '' });
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');

  // A signed-in shopper shouldn't have to type their own address.
  useEffect(() => {
    if (currentUser && currentUser.includes('@')) setForm(f => (f.email ? f : { ...f, email: currentUser }));
  }, [currentUser]);

  const update = (field: keyof typeof form) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) =>
      setForm(f => ({ ...f, [field]: e.target.value }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!form.full_name.trim()) { setError('Please tell us your name'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) { setError('Please enter a valid email address so we can reply'); return; }
    if (form.message.trim().length < MESSAGE_MIN) { setError('Please write a little more so we know how to help'); return; }
    setSending(true);
    try {
      await submitContact(form);
      setSentTo(form.email.trim());
    } catch (err: unknown) {
      setError((err as Error).message || 'We could not send your message. Please try again.');
    }
    setSending(false);
  }

  function another() {
    setForm(f => ({ ...f, message: '' }));
    setSentTo('');
  }

  const wa = whatsappLink('Hi, I have a question.');

  return (
    <div className="contact-page">
      <header className="contact-hero">
        <p className="contact-eyebrow">Customer Care</p>
        <h1>Contact Us</h1>
        <p className="contact-lede">
          A question about a piece, an order, or something made just for you — send us a message
          and we&rsquo;ll reply by email.
        </p>
      </header>

      <div className="contact-body">
        <div className="contact-card">
          {sentTo ? (
            <div className="contact-done" role="status">
              <div className="contact-tick" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2.2"><polyline points="20 6 9 17 4 12" /></svg>
              </div>
              <h2>Thank you — your message is with us</h2>
              <p>We&rsquo;ll reply to <strong>{sentTo}</strong>. If it&rsquo;s urgent, WhatsApp is the quickest way to reach us.</p>
              <div className="contact-done-actions">
                <button type="button" className="contact-btn contact-btn-ghost" onClick={another}>Send another message</button>
                <Link to="/shop" className="contact-btn">Continue shopping</Link>
              </div>
            </div>
          ) : (
            <form onSubmit={submit} noValidate>
              <h2>Send us a message</h2>
              <div className="contact-grid">
                <label className="contact-field">
                  <span>Name <em aria-hidden="true">*</em></span>
                  <input type="text" autoComplete="name" value={form.full_name} onChange={update('full_name')} required maxLength={140} />
                </label>
                <label className="contact-field">
                  <span>Email <em aria-hidden="true">*</em></span>
                  <input type="email" autoComplete="email" value={form.email} onChange={update('email')} required maxLength={140} />
                </label>
                <label className="contact-field">
                  <span>Phone <small>(optional)</small></span>
                  <input type="tel" autoComplete="tel" placeholder="+1 (555) 000-0000" value={form.phone} onChange={update('phone')} maxLength={30} />
                </label>
                <label className="contact-field">
                  <span>What&rsquo;s it about?</span>
                  <select value={form.topic} onChange={update('topic')}>
                    {CONTACT_TOPICS.map(t => <option key={t} value={t}>{t}</option>)}
                  </select>
                </label>
                <label className="contact-field contact-wide">
                  <span>Message <em aria-hidden="true">*</em></span>
                  <textarea rows={6} value={form.message} onChange={update('message')} required maxLength={5000}
                    placeholder="Tell us what you're looking for, or your order number if it's about an order." />
                </label>
                {/* Honeypot: hidden from people, filled in by bots. */}
                <label className="contact-hp" aria-hidden="true">
                  Website
                  <input type="text" name="website" tabIndex={-1} autoComplete="off" value={form.website} onChange={update('website')} />
                </label>
              </div>
              {error && <div className="contact-error" role="alert">{error}</div>}
              <button type="submit" className="contact-btn contact-submit" disabled={sending}>
                {sending ? 'Sending…' : 'Send Message'}
              </button>
            </form>
          )}
        </div>

        <aside className="contact-aside" aria-label="Other ways to reach us">
          <div className="contact-way">
            <h3>Email</h3>
            <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>
          </div>
          {wa && (
            <div className="contact-way">
              <h3>WhatsApp</h3>
              <a href={wa} target="_blank" rel="noopener noreferrer">Message us on WhatsApp</a>
            </div>
          )}
          <div className="contact-way">
            <h3>Instagram</h3>
            <a href={instagramUrl()} target="_blank" rel="noopener noreferrer">Follow and message us</a>
          </div>
          <div className="contact-way">
            <h3>Studio</h3>
            <p>San Jose, California</p>
          </div>
          <div className="contact-way">
            <h3>Before you write</h3>
            <p><Link to="/help#shipping">Shipping</Link>, <Link to="/help#returns">returns</Link> and the <Link to="/help#size-guide">size guide</Link> may already have your answer.</p>
          </div>
        </aside>
      </div>

      <style>{styles}</style>
    </div>
  );
}

const styles = `
  .contact-page { background: #fdfbf6; padding-bottom: 80px; }

  .contact-hero { max-width: 1180px; margin: 0 auto; padding: 56px 24px 36px; }
  .contact-eyebrow {
    font-size: 10px; letter-spacing: .28em; text-transform: uppercase;
    color: #c8a97e; font-weight: 600; margin-bottom: 10px;
  }
  .contact-hero h1 {
    font-family: 'Playfair Display', serif; font-weight: 400;
    font-size: clamp(2rem, 4vw, 3rem); color: #005969; line-height: 1.1; margin-bottom: 14px;
  }
  .contact-lede { font-size: 15px; line-height: 1.7; color: #5b7a80; max-width: 58ch; }

  .contact-body {
    max-width: 1180px; margin: 0 auto; padding: 0 24px;
    display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: 48px; align-items: start;
  }

  .contact-card { background: #fff; border: 1px solid #eee5d3; border-radius: 14px; padding: 32px; }
  .contact-card h2 { font-family: 'Playfair Display', serif; font-weight: 400; font-size: 1.5rem; color: #005969; margin-bottom: 22px; }

  .contact-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
  .contact-field { display: flex; flex-direction: column; gap: 7px; min-width: 0; }
  .contact-field > span { font-size: 12px; letter-spacing: .04em; color: #3d5c62; font-weight: 600; }
  .contact-field em { color: #c8a97e; font-style: normal; }
  .contact-field small { font-weight: 400; color: #8aa5aa; }
  .contact-wide { grid-column: 1 / -1; }
  .contact-field input, .contact-field select, .contact-field textarea {
    width: 100%; font: inherit; font-size: 14px; color: #2c2c2c;
    padding: 11px 13px; border: 1px solid #e3dccd; border-radius: 8px; background: #fff;
    transition: border-color .18s, box-shadow .18s;
  }
  .contact-field textarea { resize: vertical; min-height: 140px; line-height: 1.6; }
  .contact-field input:focus, .contact-field select:focus, .contact-field textarea:focus {
    outline: none; border-color: #005969; box-shadow: 0 0 0 3px rgba(0, 89, 105, .12);
  }
  .contact-hp { position: absolute; left: -10000px; width: 1px; height: 1px; overflow: hidden; }

  .contact-error {
    margin-top: 18px; padding: 11px 14px; border-radius: 8px;
    background: #fdf1f1; color: #b42318; font-size: 13px;
  }
  .contact-btn {
    display: inline-flex; align-items: center; justify-content: center;
    padding: 13px 26px; border-radius: 999px; border: 1px solid #005969;
    background: #005969; color: #fff; font-size: 13px; letter-spacing: .06em; font-weight: 600;
    cursor: pointer; transition: background .18s, color .18s;
  }
  .contact-btn:hover { background: #00434f; }
  .contact-btn:disabled { opacity: .6; cursor: wait; }
  .contact-btn-ghost { background: #fff; color: #005969; }
  .contact-btn-ghost:hover { background: #f2fafb; }
  .contact-submit { margin-top: 22px; min-width: 180px; }

  .contact-done { text-align: center; padding: 16px 0; }
  .contact-tick {
    width: 56px; height: 56px; margin: 0 auto 18px; border-radius: 50%;
    display: grid; place-items: center; background: #e9f5f2; color: #0f7a5c;
  }
  .contact-done p { font-size: 14px; line-height: 1.7; color: #5b7a80; max-width: 44ch; margin: 0 auto 24px; }
  .contact-done-actions { display: flex; gap: 12px; justify-content: center; flex-wrap: wrap; }

  .contact-aside { display: flex; flex-direction: column; gap: 22px; padding-top: 6px; }
  .contact-way h3 { font-size: 11px; letter-spacing: .14em; text-transform: uppercase; color: #8aa5aa; font-weight: 600; margin-bottom: 6px; }
  .contact-way a, .contact-way p { font-size: 14px; line-height: 1.6; color: #2c2c2c; }
  .contact-way a { color: #005969; word-break: break-word; }
  .contact-way a:hover { text-decoration: underline; }

  @media (max-width: 860px) {
    .contact-body { grid-template-columns: 1fr; gap: 36px; }
    .contact-hero { padding: 40px 20px 28px; }
    .contact-body { padding: 0 16px; }
    .contact-card { padding: 22px 18px; }
    .contact-grid { grid-template-columns: 1fr; }
  }
`;
