import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { Notice, ViewDataEnvelope } from '@mpd/contracts';
import { MemoryRouter } from 'react-router';
import { EnvelopeBanner, isStatusNotice } from '../components/state';

const env = (over: Partial<ViewDataEnvelope<unknown>>, notices: Notice[] = []): ViewDataEnvelope<unknown> =>
  ({ state: 'current', data: {}, freshness: 'current', sourceUpdatedAt: '2026-11-28T05:58:00Z', generatedAt: '2026-11-28T06:00:00Z', notices, ...over });
const N = (code: string, message = code): Notice => ({ code, message });

describe('EnvelopeBanner: status dipisah dari catatan kualitas data', () => {
  afterEach(cleanup);
  it('memisahkan notice kesegaran/sumber dari notice kualitas data', () => {
    expect(['NO_TODAY_RECORDS', 'STALE', 'TOO_OLD', 'PARTIAL_FRESHNESS', 'FRESHNESS_UNKNOWN', 'PERSISTENT_SNAPSHOT', 'CONMAS_SCHEMA_DRIFT'].every((c) => isStatusNotice(N(c)))).toBe(true);
    expect(['DUPLICATE_ROWS', 'AMBIGUOUS_REVISIONS', 'MISSING_OUTPUT', 'CALENDAR_MISSING'].some((c) => isStatusNotice(N(c)))).toBe(false);
  });
  it('freshness unknown: baris status merah hanya memuat notice status; catatan kualitas masuk blok lipat terpisah', () => {
    const { container } = render(<EnvelopeBanner env={env({ freshness: 'unknown' }, [N('NO_TODAY_RECORDS', 'Belum ada catatan hari produksi ini.'), N('DUPLICATE_ROWS', '1 baris duplikat.'), N('MISSING_OUTPUT', '1 record Plan kosong.')])} />);
    const status = screen.getByRole('alert');
    expect(status).toHaveTextContent('Status data belum diketahui');
    expect(status).toHaveTextContent('Belum ada catatan hari produksi ini.');
    expect(status).not.toHaveTextContent('duplikat');
    const details = container.querySelector('details.notes-banner')!;
    expect(details).not.toHaveAttribute('open');
    expect(details.querySelector('.notes-count')).toHaveTextContent('2');
    expect(details).toHaveTextContent('Baris duplikat/revisi');
    expect(details).toHaveTextContent('1 record Plan kosong.');
  });
  it('hanya catatan kualitas (data current): tidak ada baris status, hanya blok lipat', () => {
    const { container } = render(<EnvelopeBanner env={env({}, [N('DUPLICATE_ROWS', '1 baris duplikat.')])} />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.querySelectorAll('details.notes-banner')).toHaveLength(1);
  });
  it('data > batas "bukan real-time" (TOO_OLD) tetap tampil sebagai baris status kuning, bukan disembunyikan', () => {
    render(<EnvelopeBanner env={env({ freshness: 'stale', state: 'stale' }, [N('TOO_OLD', 'Data hari ini berumur 90 menit; rekaman terakhir ditampilkan, bukan data real-time.')])} />);
    expect(screen.getByRole('status')).toHaveTextContent('Data terlambat');
    expect(screen.getByRole('status')).toHaveTextContent('bukan data real-time');
  });
  it('data terlambat memberi tautan ke Settings saat di dalam router', () => {
    render(<MemoryRouter><EnvelopeBanner env={env({ freshness: 'stale', state: 'stale' }, [N('PARTIAL_FRESHNESS', 'Data 2 mesin tertunda: M01 (update 06:40, 3 jam 0 mnt lalu).')])} /></MemoryRouter>);
    expect(screen.getByRole('status')).toHaveTextContent('M01');
    expect(screen.getByRole('link', { name: 'Atur batas waktu data' })).toHaveAttribute('href', '/settings');
  });
  it('tanpa masalah dan tanpa catatan: tidak merender apa pun', () => {
    const { container } = render(<EnvelopeBanner env={env({})} />);
    expect(container).toBeEmptyDOMElement();
  });
});
