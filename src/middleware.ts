import { NextRequest, NextResponse } from 'next/server';

// Las cuatro rutas de /api/admin que quedan fuera exigen su propia clave (Bearer ADMIN_SECRET); el resto pide sesión.
const PUBLIC = ['/login', '/api/auth/login', '/api/auth/logout', '/api/admin/catalogo', '/api/admin/matriculas', '/api/admin/versiones', '/api/admin/clear-cache', '/api/version'];
const esPublica = (ruta: string) => PUBLIC.some(p => ruta === p || ruta.startsWith(p + '/'));
// Comparación en tiempo constante (no deja adivinar la firma midiendo la respuesta).
function iguales(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const TOKEN_MAX_AGE = 24 * 60 * 60 * 1000; // 24 horas

async function verifyToken(token: string): Promise<boolean> {
  try {
    const secret = process.env.SESSION_SECRET;
    if (!secret) return false; // fail-closed: sin SESSION_SECRET nadie entra

    const dot = token.lastIndexOf('.');
    if (dot < 0) return false;
    const payload = token.slice(0, dot);
    const sigHex  = token.slice(dot + 1);

    // Verificar firma HMAC
    const enc = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw', enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
    );
    const buf = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
    const expected = Array.from(new Uint8Array(buf))
      .map(b => b.toString(16).padStart(2, '0')).join('');

    if (!iguales(expected, sigHex)) return false;

    // Comprobar expiración — formato nuevo (4 partes) o viejo (3 partes)
    const parts = payload.split(':');
    const tsStr = parts.length >= 4 ? parts[2] : parts[1];
    const ts = parseInt(tsStr, 10);
    if (!ts || Date.now() - ts > TOKEN_MAX_AGE) return false;

    return true;
  } catch {
    return false;
  }
}

export async function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (esPublica(pathname)) return NextResponse.next();

  const tok = req.cookies.get('orion_session')?.value;
  if (!tok || !(await verifyToken(tok))) {
    if (pathname.startsWith('/api/')) return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    const url = req.nextUrl.clone();
    url.pathname = '/login';
    url.searchParams.set('from', pathname);
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  // La primera regla cubre TODA la API: antes, una dirección de /api acabada en «.png» se saltaba la comprobación.
  matcher: ['/api/:path*', '/((?!_next/static|_next/image|favicon\\.ico|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp|mjs|pdf)$).*)'],
};
