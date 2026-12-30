/** Proxy ke API integrasi ProjectDesk. API key hanya di server; identitas pelapor selalu dari sesi. */
import { Router, type Request } from 'express';
import { z } from 'zod';
import { HttpError } from '../../http/errors.js';
import { parse, userOf } from '../../http/middleware.js';

export interface HelpdeskConfig { url: string; key: string }

const TicketId = z.string().regex(/^[A-Za-z0-9-]{1,30}$/);
const NewTicket = z.object({ title: z.string().trim().min(1).max(120), description: z.string().trim().min(1).max(3500), page: z.string().max(200).optional(), image: z.string().optional() });
const Comment = z.object({ text: z.string().trim().min(1).max(4000) });
const Confirm = z.object({ status: z.enum(['Closed', 'Reopened']) });
const fail = (message: string) => new HttpError(502, 'HELPDESK', message);

export function helpdeskRoutes(config?: HelpdeskConfig): Router {
  const r = Router();
  const call = async (path: string, body?: unknown): Promise<unknown> => {
    if (!config) throw new HttpError(503, 'HELPDESK_OFF', 'Helpdesk belum dikonfigurasi.');
    let res: Response;
    let data: { error?: string };
    try {
      res = await fetch(`${config.url.replace(/\/+$/, '')}/api/integrations${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${config.key}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(8000),
      });
      data = (await res.json()) as { error?: string };
    } catch {
      throw fail('ProjectDesk tidak bisa dihubungi.');
    }
    if (res.ok) return data;
    // 401 upstream = API key salah; jangan diteruskan karena web akan mengira sesi user habis.
    if (res.status === 401 || res.status >= 500) throw fail(`ProjectDesk menolak permintaan (${res.status}).`);
    throw new HttpError(res.status === 422 ? 400 : res.status, 'HELPDESK', data.error ?? 'Permintaan ditolak ProjectDesk.');
  };
  const ticket = (req: Request) => `/tickets/${parse(TicketId, req.params.id)}`;

  r.get('/helpdesk/status', (req, res) => {
    userOf(req);
    res.json({ enabled: Boolean(config) });
  });
  r.get('/helpdesk/tickets', async (req, res) => {
    res.json(await call(`/tickets?userId=${encodeURIComponent(userOf(req).id)}`));
  });
  r.post('/helpdesk/tickets', async (req, res) => {
    const me = userOf(req);
    const b = parse(NewTicket, req.body);
    res.json(await call('/tickets', {
      user: { id: me.id, name: me.displayName.trim().slice(0, 40) },
      title: b.title, description: b.description, image: b.image,
      context: { page: b.page, browser: req.get('user-agent') },
    }));
  });
  r.post('/helpdesk/tickets/:id/comments', async (req, res) => {
    const me = userOf(req);
    res.json(await call(`${ticket(req)}/comments`, { userId: me.id, text: parse(Comment, req.body).text }));
  });
  r.post('/helpdesk/tickets/:id/confirm', async (req, res) => {
    const me = userOf(req);
    res.json(await call(`${ticket(req)}/confirm`, { userId: me.id, status: parse(Confirm, req.body).status }));
  });
  return r;
}
