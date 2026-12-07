import type { NextFunction, Request, Response } from 'express';
import { PERMISSIONS, isStatusNotice, type Notice } from '@mpd/contracts';

/** Data-quality notes (duplicates, missing output, calendar...) go only to principals holding "Lihat catatan kualitas data".
 *  Source/freshness notices are never removed here: they explain why numbers are missing or old. Kiosk devices get no notes. */
export function scrubEnvelopeNotices(body: unknown, canSeeQualityNotes: boolean): unknown {
  if (canSeeQualityNotes || !body || typeof body !== 'object') return body;
  const notices = (body as { notices?: unknown }).notices;
  if (!Array.isArray(notices)) return body;
  return { ...body, notices: notices.filter((n: Notice) => isStatusNotice(n)) };
}

/** Wraps res.json for every /v1 route so no individual handler can forget to scrub (the principal is read at send time). */
export function scrubNoticesMiddleware(req: Request, res: Response, next: NextFunction): void {
  const send = res.json.bind(res);
  res.json = (body?: unknown) => send(scrubEnvelopeNotices(body, req.principal?.kind === 'user' && req.principal.permissions.includes(PERMISSIONS.viewDataQualityNotice)));
  next();
}
