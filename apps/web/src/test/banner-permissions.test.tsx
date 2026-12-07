import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { PERMISSIONS, type Notice, type Permission, type ViewDataEnvelope } from '@mpd/contracts';
import { EnvelopeBanner } from '../components/state';

let held: Permission[] = [];
vi.mock('../lib/session', () => ({ useOptionalSession: () => ({ can: (p: Permission) => held.includes(p) }) }));

const N = (code: string, message = code): Notice => ({ code, message });
const env = (over: Partial<ViewDataEnvelope<unknown>>, notices: Notice[] = []): ViewDataEnvelope<unknown> =>
  ({ state: 'current', data: {}, freshness: 'current', sourceUpdatedAt: '2026-11-28T05:58:00Z', generatedAt: '2026-11-28T06:00:00Z', notices, ...over });
const show = (e: ViewDataEnvelope<unknown>) => render(<MemoryRouter><EnvelopeBanner env={e} /></MemoryRouter>);

describe('EnvelopeBanner follows the notice permissions', () => {
  afterEach(cleanup);
  const stale = env({ freshness: 'stale' }, [N('STALE', 'Data lebih lama dari batas.')]);

  it('with "Lihat peringatan data terlambat": stale banner is shown', () => {
    held = [PERMISSIONS.viewFreshnessNotice];
    show(stale);
    expect(screen.getByRole('status')).toHaveTextContent('Data terlambat');
  });
  it('without it: no stale banner at all (the topbar indicator still reports it)', () => {
    held = [];
    const { container } = show(stale);
    expect(container).toBeEmptyDOMElement();
  });
  it('"not real-time" (too old / snapshot) is shown even without the permission', () => {
    held = [];
    show(env({ freshness: 'stale' }, [N('TOO_OLD', 'Sudah sangat lama.')]));
    expect(screen.getByRole('status')).toHaveTextContent('Data terlambat');
    cleanup();
    show(env({ freshness: 'stale' }, [N('PERSISTENT_SNAPSHOT', 'Snapshot, bukan real-time.')]));
    expect(screen.getByRole('status')).toHaveTextContent('Snapshot');
  });
  it('failure / unavailable / unknown are never hidden by the permission', () => {
    held = [];
    show(env({ state: 'unavailable', freshness: 'unavailable' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Sumber data tidak tersedia');
    cleanup();
    show(env({ freshness: 'unknown' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Status data belum diketahui');
  });
  it('the Settings link only shows for someone who may open Settings', () => {
    held = [PERMISSIONS.viewFreshnessNotice];
    show(stale);
    expect(screen.queryByText('Atur batas waktu data')).toBeNull();
    cleanup();
    held = [PERMISSIONS.viewFreshnessNotice, PERMISSIONS.viewSettings];
    show(stale);
    expect(screen.getByText('Atur batas waktu data')).toBeInTheDocument();
  });
});
