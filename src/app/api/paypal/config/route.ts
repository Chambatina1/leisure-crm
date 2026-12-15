import { NextResponse } from 'next/server';
import { configPayPal } from '@/lib/paypal';

export const dynamic = 'force-dynamic';

// GET /api/paypal/config — lo que el navegador necesita para mostrar el botón de PayPal.
// El client id es público; el secreto nunca sale del servidor.
export async function GET() {
  const c = configPayPal();
  if (!c.activo) return NextResponse.json({ ok: true, data: { activo: false } });
  return NextResponse.json({ ok: true, data: { activo: true, clientId: c.clientId, sdk: c.sdk, modo: c.modo } });
}
