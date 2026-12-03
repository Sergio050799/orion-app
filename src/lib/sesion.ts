import { createHmac, timingSafeEqual } from 'crypto';
import type { NextRequest } from 'next/server';

// Sesión de ORION: cookie `orion_session` = `usuario:rol:momento:azar` + `.` + firma HMAC-SHA256.
// El middleware ya la comprueba antes de llegar a las rutas; esto la vuelve a comprobar dentro de la ruta
// (defensa en profundidad) y devuelve quién es, para no fiarse nunca de un usuario que mande el navegador.

const CADUCA_MS = 24 * 60 * 60 * 1000;

export interface Sesion { usuario: string; rol: string }

export function sesionDe(req: NextRequest): Sesion | null {
  const secreto = process.env.SESSION_SECRET;
  if (!secreto) return null;                         // sin secreto no entra nadie
  const tok = req.cookies.get('orion_session')?.value ?? '';
  const punto = tok.lastIndexOf('.');
  if (punto < 0) return null;
  const carga = tok.slice(0, punto);
  const firma = Buffer.from(tok.slice(punto + 1), 'utf8');
  const buena = Buffer.from(createHmac('sha256', secreto).update(carga).digest('hex'), 'utf8');
  if (firma.length !== buena.length || !timingSafeEqual(firma, buena)) return null;
  const p = carga.split(':');
  const momento = parseInt(p.length >= 4 ? p[2] : p[1], 10);
  if (!momento || Date.now() - momento > CADUCA_MS) return null;
  return { usuario: p[0] ?? '', rol: p.length >= 4 ? (p[1] ?? 'usuario') : 'usuario' };
}
