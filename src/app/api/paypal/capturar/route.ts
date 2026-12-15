import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { capturarOrdenPayPal, configPayPal } from '@/lib/paypal';
import { aplicarPagoPayPal } from '@/lib/pago-paypal';

const schema = z.object({ orderId: z.string().trim().regex(/^[A-Z0-9]{5,40}$/i, 'Orden inválida') });

// POST /api/paypal/capturar { orderId } — el cliente aprobó el pago en PayPal:
// se cobra aquí (servidor) y, si PayPal confirma el cobro completo por el monto
// exacto, la compra queda pagada (PIN de balitas, inventario y aviso a ventas).
export async function POST(request: NextRequest) {
  if (!configPayPal().activo) return NextResponse.json({ ok: false, error: 'PayPal no está disponible' }, { status: 503 });
  const v = schema.safeParse(await request.json().catch(() => null));
  if (!v.success) return NextResponse.json({ ok: false, error: 'Orden inválida' }, { status: 400 });
  try {
    const cap = await capturarOrdenPayPal(v.data.orderId);
    if (!cap.ok) {
      console.error('[paypal/capturar] PayPal rechazó la captura:', cap.status, cap.error);
      const rechazo = cap.error === 'INSTRUMENT_DECLINED';
      return NextResponse.json(
        {
          ok: false,
          reintentar: rechazo,
          error: rechazo ? 'PayPal rechazó ese método de pago. Prueba con otro.' : 'PayPal no completó el pago. No se te cobró.',
        },
        { status: 402 }
      );
    }
    const r = await aplicarPagoPayPal(cap.orden);
    if (!r.ok) return NextResponse.json({ ok: false, pendiente: r.pendiente, error: r.error }, { status: r.status });
    const { ok: _ok, ...data } = r;
    return NextResponse.json({ ok: true, data });
  } catch (e) {
    console.error('[paypal/capturar] Error:', e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: 'No pudimos confirmar el pago. Si PayPal te cobró, escríbenos y lo resolvemos.' }, { status: 500 });
  }
}
