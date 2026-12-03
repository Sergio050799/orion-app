import { type NextRequest, NextResponse } from 'next/server';
import { apiPost } from '@/lib/orionApi';
import { sesionDe } from '@/lib/sesion';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const sesion = sesionDe(req);
  if (!sesion) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  if (!body.accion) {
    return NextResponse.json({ error: 'accion requerida' }, { status: 400 });
  }
  try {
    const ip = req.headers.get('x-forwarded-for')?.split(',')[0].trim() || '';
    await apiPost('/admin/audit', { accion: String(body.accion).slice(0, 80), detalle: String(body.detalle ?? '').slice(0, 2000), usuario: sesion.usuario, ip });
    return NextResponse.json({ ok: true });
  } catch {
    // No bloqueamos el flujo principal por un error de auditoría
    return NextResponse.json({ ok: false }, { status: 200 });
  }
}
