import { NextRequest, NextResponse } from 'next/server';
import { apiPost } from '@/lib/orionApi';
import { invalidateCarpetasCache } from '@/lib/carpetasCache';

export const runtime = 'nodejs';

// POST /api/flotas/carpetas/<id>/podar  { matriculas: [...] }
// Deja en SINCO, oferta y datos por matrícula solo los vehículos que siguen en la flota (al aplicar una plantilla nueva).
export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const tok = req.cookies.get('orion_session')?.value ?? '';
    const dot = tok.lastIndexOf('.');
    body.usuario = dot < 0 ? '' : (tok.slice(0, dot).split(':')[0] ?? '');
    const res = await apiPost(`/carpetas/${encodeURIComponent(id)}/podar`, body);
    if (res.ok) invalidateCarpetasCache();
    return NextResponse.json(await res.json(), { status: res.status });
  } catch {
    return NextResponse.json({ ok: false, error: 'El servicio no responde.' }, { status: 503 });
  }
}
