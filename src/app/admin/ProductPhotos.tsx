import { useCallback, useEffect, useState } from 'react';
import { call } from '@/lib/backend';

/**
 * Admin → Settings → Product photos: how many products have their photo in
 * ERPNext, and a button to move the rest there from the bundled catalogue.
 *
 * Once a photo is in ERPNext the store replaces it from Products (or the desk)
 * with no code change, and the shop serves it at every size it needs
 * (hira/photos.py). The move copies the files as they are — no quality lost.
 *
 * The same job brings moved photos up to date when the catalogue's copy has
 * been improved since, as long as the store hasn't replaced the photo.
 */

interface ImportState {
  state: 'queued' | 'running' | 'done'; done: number; total: number; failed: string[];
  moved?: number; updated?: number;
}
interface Status { total: number; in_erpnext: number; import: ImportState | null }

export default function ProductPhotos() {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);

  const load = useCallback(() => {
    call('hira.api.photos.photo_status', {}, { method: 'GET' })
      .then(r => setStatus(r.message as Status))
      .catch(e => setError(String(e?.message || e)));
  }, []);

  useEffect(load, [load]);

  const running = !!status?.import && status.import.state !== 'done';
  useEffect(() => {
    if (!running) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [running, load]);

  async function start() {
    setStarting(true);
    setError('');
    try {
      await call('hira.api.photos.start_catalogue_import', {});
      load();
    } catch (e) {
      setError(String((e as Error)?.message || e));
    }
    setStarting(false);
  }

  const left = status ? status.total - status.in_erpnext : 0;
  const run = status?.import;

  return (
    <div className="settings-section" aria-label="Product photos">
      <h2>Product photos</h2>
      {!status && !error && <p className="desc">Checking…</p>}
      {status && (
        <p className="desc">
          <strong>{status.in_erpnext} of {status.total}</strong> products have their photo in ERPNext.
          {left > 0
            ? ' The rest still use the photos built into the site, which only a developer can change.'
            : ' Replace any of them from Products — the shop picks up the new photo at once.'
              + ' When the site ships improved catalogue photos, update brings them in; photos you replaced are left alone.'}
        </p>
      )}
      {run && (
        <p className="desc" role="status">
          {run.state === 'done'
            ? `Done: ${run.moved ?? run.done - run.failed.length} moved, ${run.updated ?? 0} updated from the catalogue.`
            : `Checking photos… ${run.done} of ${run.total}`}
          {run.failed.length > 0 && ` ${run.failed.length} could not be moved: ${run.failed.slice(0, 5).join('; ')}`}
        </p>
      )}
      {error && <p className="desc" role="alert" style={{ color: 'var(--red)' }}>{error}</p>}
      {status && (
        <button type="button" className={left > 0 ? 'btn btn-gold' : 'btn btn-outline'} style={{ marginTop: 12 }}
          disabled={starting || running} onClick={start}>
          {running ? 'Working…' : starting ? 'Checking…'
            : left > 0 ? `Move ${left} photos into ERPNext` : 'Update photos from the catalogue'}
        </button>
      )}
    </div>
  );
}
