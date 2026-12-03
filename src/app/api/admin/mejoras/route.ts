import { type NextRequest, NextResponse } from 'next/server';
import { apiPost } from '@/lib/orionApi';
import { sesionDe } from '@/lib/sesion';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const sesion = sesionDe(req);
  if (!sesion) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
  const body = await req.json().catch(() => ({}));
  if (!body.titulo || !body.descripcion) {
    return NextResponse.json({ error: 'Faltan campos' }, { status: 400 });
  }
  try {
    const res = await apiPost('/admin/mejoras', { titulo: String(body.titulo).slice(0, 200), descripcion: String(body.descripcion).slice(0, 5000), usuario: sesion.usuario });
    const data = await res.json();
    return NextResponse.json(data, { status: res.status });
  } catch {
    return NextResponse.json({ error: 'Error al registrar mejora' }, { status: 500 });
  }
}
