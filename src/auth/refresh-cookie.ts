import type { CookieOptions, Request, Response } from 'express';

/**
 * BE-02: el refresh token viaja solo en una cookie httpOnly (un script de la
 * página no puede leerla). SameSite=Strict y limitada a /api/auth: el navegador
 * solo la envía a login, refresh y logout, y nunca desde otro sitio.
 *
 * Secure: en el VPS con HTTPS (PUBLIC_URL/FRONTEND_URL https://...) siempre;
 * en local (http://localhost) no hace falta. COOKIE_SECURE=true|false lo fuerza.
 */
export const REFRESH_COOKIE = 'rd_refresh';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // igual que REFRESH_TTL (7d)

function isSecure(): boolean {
  const forced = process.env.COOKIE_SECURE?.trim().toLowerCase();
  if (forced === 'true') return true;
  if (forced === 'false') return false;
  return (process.env.FRONTEND_URL ?? '').trim().toLowerCase().startsWith('https://');
}

function baseOptions(): CookieOptions {
  return { httpOnly: true, secure: isSecure(), sameSite: 'strict', path: '/api/auth' };
}

export function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, { ...baseOptions(), maxAge: MAX_AGE_MS });
}

export function clearRefreshCookie(res: Response) {
  res.clearCookie(REFRESH_COOKIE, baseOptions());
}

/** Lee la cookie sin depender de cookie-parser. */
export function readRefreshCookie(req: Request): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === REFRESH_COOKIE) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim()) || undefined;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

/** Quita el refresh token de una respuesta y lo deja en la cookie. */
export function moveRefreshToCookie<T extends { refreshToken?: string }>(res: Response, data: T): Omit<T, 'refreshToken'> {
  const { refreshToken, ...rest } = data;
  if (refreshToken) setRefreshCookie(res, refreshToken);
  return rest;
}
