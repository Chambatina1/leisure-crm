import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { configPayPal, crearOrdenPayPal } from '@/lib/paypal';
import { buscarCompra, motivoNoPagable } from '@/lib/pago-paypal';

const schema = z.object({ referencia: z.string().trim().min(3).max(30) });

// POST /api/paypal/orden { referencia: "RC-000123" | "Pedido 45" }
// Abre el pago en PayPal por el monto guardado de esa compra (nunca el del navegador).
export async function POST(request: NextRequest) {
  if (!configPayPal().activo) return NextResponse.json({ ok: false, error: 'PayPal no está disponible' }, { status: 503 });
  const v = schema.safeParse(await request.json().catch(() => null));
  if (!v.success) return NextResponse.json({ ok: false, error: 'Referencia inválida' }, { status: 400 });
  try {
    const compra = await buscarCompra(v.data.referencia);
    if (!compra) return NextResponse.json({ ok: false, error: 'No encontramos esa compra' }, { status: 404 });
    const motivo = motivoNoPagable(compra);
    if (motivo) return NextResponse.json({ ok: false, error: motivo }, { status: 409 });
    const orderId = await crearOrdenPayPal(compra.referencia, compra.centavos, compra.descripcion);
    return NextResponse.json({ ok: true, data: { orderId } });
  } catch (e) {
    console.error('[paypal/orden] Error:', e instanceof Error ? e.message : e);
    return NextResponse.json({ ok: false, error: 'No se pudo abrir el pago con PayPal. Inténtalo de nuevo o paga por Zelle.' }, { status: 502 });
  }
}
