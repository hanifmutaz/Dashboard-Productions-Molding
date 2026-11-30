import type { ReactNode } from 'react';
import type { Notice, ViewDataEnvelope } from '@mpd/contracts';
import { Link, useInRouterContext } from 'react-router';
import { ApiFailure } from '../lib/api';

interface EnvelopeBannerProps {
  env?: ViewDataEnvelope<unknown>;
  error?: unknown;
  onRetry?: () => void;
  retrying?: boolean;
}

/** Notice yang menjelaskan KONDISI SUMBER / KESEGARAN data tampil di baris status. Selain itu = catatan kualitas data. */
const STATUS_CODES = new Set(['NO_TODAY_RECORDS', 'STALE', 'TOO_OLD', 'PARTIAL_FRESHNESS', 'FRESHNESS_UNKNOWN', 'PERSISTENT_SNAPSHOT']);
export const isStatusNotice = (n: Notice): boolean => STATUS_CODES.has(n.code) || n.code.startsWith('CONMAS_');

const NOTE_LABELS: Record<string, string> = {
  DUPLICATE_ROWS: 'Baris duplikat/revisi', AMBIGUOUS_REVISIONS: 'Revisi ambigu', MISSING_OUTPUT: 'Plan/Actual kosong',
  NEGATIVE_VALUES: 'Nilai negatif', INVALID_ROWS: 'Baris tidak valid', APPROVED_MULTI_RECORD: 'Multi-record disetujui',
  CALENDAR_MISSING: 'Kalender belum lengkap', CALENDAR_COMPARISON: 'Pembanding kalender', CALENDAR_SHIFT: 'Kalender per shift',
  SCHEDULE_KPI: 'KPI jadwal', SCHEDULE_KPI_INCOMPLETE: 'KPI jadwal belum lengkap',
};
const noteLabel = (n: Notice) => NOTE_LABELS[n.code] ?? n.code;

/** Dua bagian terpisah: (1) baris status kesegaran/sumber data, (2) catatan kualitas data yang bisa dilipat.
 * Status tidak lagi ikut memerah hanya karena ada catatan kualitas data. */
export function EnvelopeBanner({ env, error, onRetry, retrying = false }: EnvelopeBannerProps) {
  const inRouter = useInRouterContext();
  const failure = Boolean(error) || env?.state === 'error';
  const unavailable = env?.state === 'unavailable' || env?.freshness === 'unavailable';
  const uncertain = env?.freshness === 'unknown';
  const stale = env?.state === 'stale' || env?.freshness === 'stale';
  const bad = failure || unavailable || uncertain;
  const statusNotices = env?.notices.filter(isStatusNotice) ?? [];
  const notes = env?.notices.filter((n) => !isStatusNotice(n)) ?? [];
  const showStatus = bad || stale;
  if (!showStatus && !notes.length) return null;

  const title = failure ? 'Gagal memuat data' : unavailable ? 'Sumber data tidak tersedia' : uncertain ? 'Status data belum diketahui' : 'Data terlambat';
  const description = error ? (error instanceof ApiFailure ? error.message : 'Terjadi kesalahan.')
    : statusNotices.map((n) => n.message).join(' ') || (stale ? 'Dashboard menampilkan rekaman terakhir.' : '');
  const rid = error instanceof ApiFailure ? error.requestId : undefined;

  return (
    <div className="env-banners">
      {showStatus && (
        <div className={bad ? 'banner e source-banner status-banner' : 'banner w source-banner status-banner'} role={bad ? 'alert' : 'status'}>
          <div className="status-line">
            <strong>{title}</strong>
            {description && <span> · {description}</span>}
            {!error && env?.sourceUpdatedAt && <span> · Update sumber terakhir <time dateTime={env.sourceUpdatedAt} className="mono">{new Date(env.sourceUpdatedAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })}</time></span>}
            {inRouter && !error && statusNotices.some((n) => n.code === 'STALE' || n.code === 'TOO_OLD' || n.code === 'PARTIAL_FRESHNESS') && (
              <span> · <Link className="lnk" to="/settings">Atur batas waktu data</Link></span>
            )}
            {rid && <span> · Request ID <span className="mono">{rid}</span></span>}
          </div>
          {(failure || unavailable) && onRetry && (
            <button className="btn" type="button" disabled={retrying} onClick={onRetry}>{retrying ? 'Memuat…' : 'Coba lagi'}</button>
          )}
        </div>
      )}
      {notes.length > 0 && (
        <details className="banner w notes-banner">
          <summary>
            <strong>Catatan kualitas data</strong>
            <span className="notes-count" aria-label={`${notes.length} catatan`}>{notes.length}</span>
            <span className="notes-labels">{notes.map(noteLabel).join(' · ')}</span>
          </summary>
          <ul>
            {notes.map((n, i) => <li key={`${n.code}-${i}`}><b>{noteLabel(n)}</b> {n.message}</li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

export const emptyMsg = (env?: ViewDataEnvelope<unknown>) =>
  !env ? 'Memuat data…' : env.state === 'unavailable' ? 'Sumber data tidak tersedia · angka disembunyikan, bukan nol.' : env.state === 'empty' ? 'Tidak ada catatan produksi untuk filter ini.' : '';

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty" role="status">{children}</div>;
}
