import { Link } from 'react-router-dom';
import { useNotify } from '@/store/notify';

/** Shows what notify() announces. Mounted once, inside the router. */
export default function Toaster() {
  const notes = useNotify(s => s.notes);
  const dismiss = useNotify(s => s.dismiss);

  return (
    <div className="hs-toaster" role="status" aria-live="polite">
      {notes.map(n => (
        <div key={n.id} className="hs-toast">
          <svg className="hs-toast-tick" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.4" aria-hidden="true">
            <polyline points="20 6 9 17 4 12" />
          </svg>
          <div className="hs-toast-text">
            <strong>{n.title}</strong>
            {n.detail && <span>{n.detail}</span>}
          </div>
          {n.action && (n.action.to
            ? <Link className="hs-toast-action" to={n.action.to} onClick={() => dismiss(n.id)}>{n.action.label}</Link>
            : <button type="button" className="hs-toast-action" onClick={() => { n.action?.run?.(); dismiss(n.id); }}>{n.action.label}</button>)}
        </div>
      ))}
      <style>{`
        .hs-toaster {
          position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);
          z-index: 10000; display: flex; flex-direction: column; gap: 8px;
          width: min(420px, calc(100vw - 32px)); pointer-events: none;
        }
        .hs-toast {
          pointer-events: auto; display: flex; align-items: center; gap: 12px;
          background: #00434f; color: #fff; border-radius: 10px; padding: 12px 14px 12px 16px;
          box-shadow: 0 10px 30px rgba(0, 40, 48, .28); font-size: 13.5px;
          animation: hs-toast-in .22s ease-out;
        }
        .hs-toast-tick { flex-shrink: 0; color: #9fe0cf; }
        .hs-toast-text { display: flex; flex-direction: column; min-width: 0; flex: 1; }
        .hs-toast-text strong { font-weight: 600; }
        .hs-toast-text span { opacity: .8; font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .hs-toast-action {
          flex-shrink: 0; background: none; border: 1px solid rgba(255,255,255,.45); color: #fff;
          border-radius: 999px; padding: 6px 12px; font: inherit; font-size: 12px; font-weight: 600;
          letter-spacing: .03em; cursor: pointer; text-decoration: none; white-space: nowrap;
        }
        .hs-toast-action:hover { background: rgba(255,255,255,.12); }
        @keyframes hs-toast-in { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: none; } }
        /* Clear of the floating video-call and WhatsApp buttons on a phone. */
        @media (max-width: 768px) { .hs-toaster { bottom: 150px; } }
        @media (prefers-reduced-motion: reduce) { .hs-toast { animation: none; } }
      `}</style>
    </div>
  );
}
