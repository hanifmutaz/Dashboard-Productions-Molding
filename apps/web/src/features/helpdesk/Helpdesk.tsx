import { useState, type ClipboardEvent, type FormEvent } from 'react';
import { useLocation } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Modal, Seg } from '../../components/ui';
import { api } from '../../lib/api';
import { useSession } from '../../lib/session';
import { compressImage } from './compressImage';
import './helpdesk.css';

interface TicketComment { by: string; text: string; system: boolean; at: string }
interface Ticket { id: string; title: string; status: string; statusLabel: string; awaitingConfirmation: boolean; created: string; comments: TicketComment[] }

const KEY = ['helpdesk', 'tickets'];
const URL_TICKETS = '/api/helpdesk/tickets';
const TONE: Record<string, string> = { Submitted: 'warn', Done: 'good', Reopened: 'bad' };
const chip = (status: string) => `chip ${TONE[status] ?? ''}`;
const date = (v: string) => new Date(v).toLocaleDateString('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
const time = (v: string) => new Date(v).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const message = (e: unknown) => (e instanceof Error ? e.message : 'Terjadi kesalahan.');

function NewTicket({ onCreated }: { onCreated: (id: string) => void }) {
  const { pathname, search } = useLocation();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const create = useMutation({
    mutationFn: () => api.post<{ ticket: Ticket }>(URL_TICKETS, { title, description, image: image ?? undefined, page: (pathname + search).slice(0, 200) }),
    onSuccess: ({ ticket }) => onCreated(ticket.id),
  });
  const pick = (file?: File) => {
    if (!file) return;
    setImageError(null);
    compressImage(file).then(setImage, () => setImageError('File ini tidak bisa dibaca sebagai gambar.'));
  };
  const paste = (e: ClipboardEvent) => {
    const file = [...e.clipboardData.files].find((f) => f.type.startsWith('image/'));
    if (file) { e.preventDefault(); pick(file); }
  };
  const submit = (e: FormEvent) => { e.preventDefault(); create.mutate(); };

  return (
    <form className="hd-col" onSubmit={submit} onPaste={paste}>
      <label className="hd-field">Judul
        <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} required placeholder="Contoh: OEE MC 29 tidak muncul" />
      </label>
      <label className="hd-field">Apa yang terjadi?
        <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={3500} required placeholder="Ceritakan langkahnya dan hasil yang seharusnya" />
      </label>
      {image ? (
        <div className="hd-preview">
          <img src={image} alt="Pratinjau screenshot" />
          <button type="button" className="btn" onClick={() => setImage(null)}>Hapus screenshot</button>
        </div>
      ) : (
        <label className="hd-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
          <strong>Tambah screenshot</strong>
          <span>Klik, seret gambar ke sini, atau tekan Ctrl+V</span>
          <input type="file" accept="image/png,image/jpeg,image/webp" className="hd-file" onChange={(e) => pick(e.target.files?.[0])} />
        </label>
      )}
      {(imageError || create.isError) && <p role="alert" className="hd-error">{imageError ?? message(create.error)}</p>}
      <div className="hd-row">
        <span className="hd-hint">Halaman {pathname} ikut terkirim</span>
        <button type="submit" className="btn pri" disabled={create.isPending}>{create.isPending ? 'Mengirim…' : 'Kirim tiket'}</button>
      </div>
    </form>
  );
}

function Detail({ ticket, me, onBack, onChanged }: { ticket: Ticket; me: string; onBack: () => void; onChanged: () => Promise<void> }) {
  const [text, setText] = useState('');
  const comment = useMutation({ mutationFn: () => api.post(`${URL_TICKETS}/${ticket.id}/comments`, { text }), onSuccess: () => { setText(''); return onChanged(); } });
  const confirm = useMutation({ mutationFn: (status: 'Closed' | 'Reopened') => api.post(`${URL_TICKETS}/${ticket.id}/confirm`, { status }), onSuccess: onChanged });
  const error = comment.error ?? confirm.error;

  return (
    <div className="hd-col">
      <button type="button" className="btn hd-back" onClick={onBack}>← Semua tiket</button>
      <div className="hd-row">
        <div><strong>{ticket.title}</strong><div className="hd-hint">{ticket.id}, dibuat {date(ticket.created)}</div></div>
        <span className={chip(ticket.status)}>{ticket.statusLabel}</span>
      </div>
      <ul className="hd-thread">
        {ticket.comments.map((c, i) => c.system
          ? <li key={i} className="hd-event">{c.text} ({time(c.at)})</li>
          : (
            <li key={i} className={`hd-msg${c.by === me ? ' mine' : ''}`}>
              <span className="hd-hint">{c.by === me ? 'Anda' : c.by}, {time(c.at)}</span>
              <p>{c.text}</p>
            </li>
          ))}
      </ul>
      {ticket.awaitingConfirmation && (
        <div className="hd-confirm">
          <strong>Tiket ini ditandai selesai. Sudah beres di tempat Anda?</strong>
          <div className="hd-actions">
            <button type="button" className="btn pri" disabled={confirm.isPending} onClick={() => confirm.mutate('Closed')}>Sudah beres</button>
            <button type="button" className="btn" disabled={confirm.isPending} onClick={() => confirm.mutate('Reopened')}>Belum beres</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="hd-error">{message(error)}</p>}
      <form className="hd-reply" onSubmit={(e) => { e.preventDefault(); if (text.trim()) comment.mutate(); }}>
        <input aria-label="Balasan" placeholder="Tulis balasan" maxLength={4000} value={text} onChange={(e) => setText(e.target.value)} />
        <button type="submit" className="btn pri" disabled={comment.isPending || !text.trim()}>Kirim</button>
      </form>
    </div>
  );
}

function Panel({ me }: { me: string }) {
  const [tab, setTab] = useState<'new' | 'list'>('new');
  const [openId, setOpenId] = useState<string | null>(null);
  const qc = useQueryClient();
  const query = useQuery({ queryKey: KEY, queryFn: () => api.get<{ tickets: Ticket[] }>(URL_TICKETS), refetchInterval: 30_000 });
  const refresh = () => qc.invalidateQueries({ queryKey: KEY });
  const tickets = query.data?.tickets ?? [];
  const selected = tickets.find((t) => t.id === openId);

  return (
    <div className="hd-col">
      <Seg items={[{ id: 'new', label: 'Lapor masalah' }, { id: 'list', label: tickets.length ? `Tiket saya (${tickets.length})` : 'Tiket saya' }]}
        value={tab} onChange={(v) => { setTab(v); setOpenId(null); }} />
      {tab === 'new' && <NewTicket onCreated={(id) => void refresh().then(() => { setTab('list'); setOpenId(id); })} />}
      {tab === 'list' && selected && <Detail key={selected.id} ticket={selected} me={me} onBack={() => setOpenId(null)} onChanged={refresh} />}
      {tab === 'list' && !selected && (
        <div className="hd-col">
          {query.isPending && <p className="hd-hint">Memuat tiket…</p>}
          {query.isError && <p role="alert" className="hd-error">{message(query.error)}</p>}
          {query.isSuccess && !tickets.length && <p className="empty">Belum ada tiket. Buat dari tab Lapor masalah.</p>}
          {tickets.map((t) => (
            <button key={t.id} type="button" className="hd-item" onClick={() => setOpenId(t.id)}>
              <span><strong>{t.title}</strong><span className="hd-hint">{t.id}, {date(t.created)}</span></span>
              <span className={chip(t.status)}>{t.awaitingConfirmation ? 'Perlu konfirmasi' : t.statusLabel}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function HelpdeskButton() {
  const { me } = useSession();
  const [open, setOpen] = useState(false);
  const user = me?.kind === 'user' ? me.user : null;
  const status = useQuery({ queryKey: ['helpdesk', 'status'], queryFn: () => api.get<{ enabled: boolean }>('/api/helpdesk/status'), enabled: !!user, staleTime: 5 * 60_000 });
  if (!user || !status.data?.enabled) return null;
  return (
    <>
      <button type="button" className="tbtn" aria-label="Bantuan" title="Bantuan" onClick={() => setOpen(true)}>
        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" /><path d="M9.5 9a2.5 2.5 0 0 1 5 0c0 2-2.5 2-2.5 4m0 3.5v.01" /></svg>
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Bantuan">
        <Panel me={user.displayName.trim().slice(0, 40)} />
      </Modal>
    </>
  );
}
