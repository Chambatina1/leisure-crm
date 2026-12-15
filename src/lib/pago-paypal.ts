import { db } from '@/lib/db';
import { enviarCorreo } from '@/lib/mailer';
import { asegurarTablaReservas, esc, lugarDe, textoRecogida, ZELLE_DESTINO, type Reserva } from '@/lib/cilindros';
import { confirmarReservaCilindro } from '@/lib/confirmar-reserva';
import { leerCaptura, type OrdenPayPal } from '@/lib/paypal';

// Pagar con PayPal una compra que ya existe (la crea /api/tienda/zelle):
//  - RC-000123: reserva de balitas → se confirma igual que un Zelle (PIN, inventario, aviso a ventas)
//  - Pedido 45: otros productos → pasa a "pagado" y se avisa a ventas
// El monto sale siempre de la base de datos.

/** Cuánto tiempo después de crear la compra se puede pagar con PayPal. */
export const HORAS_PARA_PAGAR_PAYPAL = 24;

export type CompraPagable =
  | { tipo: 'balitas'; referencia: string; centavos: number; descripcion: string; reserva: Reserva }
  | { tipo: 'pedido'; referencia: string; centavos: number; descripcion: string; pedidoId: number; estado: string; notas: string | null; creado: Date };

const usd = (c: number) => `$${(c / 100).toFixed(2)}`;

/** Total de un pedido de la tienda: lo escribe el servidor al final del texto del producto. */
export function totalDePedido(producto: string): number | null {
  const m = producto.match(/Total \$([\d,]+(?:\.\d{1,2})?)\s*$/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : null;
}

export async function buscarCompra(referencia: string): Promise<CompraPagable | null> {
  const ref = referencia.trim();
  const rc = ref.toUpperCase().match(/^RC-\d{4,8}$/);
  if (rc) {
    await asegurarTablaReservas();
    const filas = await db.$queryRawUnsafe<Reserva[]>(`SELECT * FROM "ReservaCilindro" WHERE "numero" = $1`, ref.toUpperCase());
    const r = filas[0];
    if (!r) return null;
    return {
      tipo: 'balitas',
      referencia: r.numero,
      centavos: Math.round(Number(r.montoUsd) * 100),
      descripcion: `${r.numero} · ${r.cantidad} balita(s) de gas · Leisure Exporting LLC`,
      reserva: r,
    };
  }
  const p = ref.match(/^Pedido (\d{1,9})$/i);
  if (p) {
    const pedido = await db.pedido.findUnique({ where: { id: Number(p[1]) } });
    const centavos = pedido ? totalDePedido(pedido.producto) : null;
    if (!pedido || !centavos) return null;
    return {
      tipo: 'pedido',
      referencia: `Pedido ${pedido.id}`,
      centavos,
      descripcion: `Pedido ${pedido.id} · ${pedido.producto.replace(/\s*—\s*Total.*$/, '')}`,
      pedidoId: pedido.id,
      estado: pedido.estado,
      notas: pedido.notas,
      creado: pedido.createdAt,
    };
  }
  return null;
}

/** ¿Se puede abrir un pago de PayPal para esta compra ahora? Devuelve el motivo si no. */
export function motivoNoPagable(c: CompraPagable): string | null {
  const estado = c.tipo === 'balitas' ? c.reserva.estado : c.estado;
  if (estado !== 'pendiente_pago') {
    return estado === 'pagada' || estado === 'pagado' || estado === 'entregada'
      ? `La compra ${c.referencia} ya está pagada.`
      : `La compra ${c.referencia} ya no se puede pagar (${estado}). Haz una compra nueva.`;
  }
  const creado = c.tipo === 'balitas' ? new Date(c.reserva.createdAt) : c.creado;
  if (Date.now() - creado.getTime() > HORAS_PARA_PAGAR_PAYPAL * 3600_000) {
    return `La compra ${c.referencia} tiene más de ${HORAS_PARA_PAGAR_PAYPAL} horas. Haz una compra nueva.`;
  }
  return null;
}

async function avisarVentas(asunto: string, lineas: string[]) {
  await enviarCorreo({
    to: ZELLE_DESTINO,
    subject: asunto,
    text: lineas.join('\n'),
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;color:#111827"><h2 style="color:#071a46">${esc(asunto)}</h2>${lineas
      .map((l) => `<p>${esc(l)}</p>`)
      .join('')}</div>`,
  }).catch((e) => console.error('[paypal] No se pudo avisar a ventas:', e instanceof Error ? e.message : e));
}

export type ResultadoPagoPayPal =
  | {
      ok: true;
      tipo: 'balitas' | 'pedido';
      referencia: string;
      montoUsd: number;
      pin?: string | null;
      correo?: 'enviado' | 'sin_email' | 'fallo';
      puntoRecogida?: string;
      recogida?: string;
    }
  | { ok: false; status: number; error: string; pendiente?: boolean };

/**
 * Aplica una orden de PayPal ya cobrada a su compra. Se puede llamar varias veces
 * con la misma orden: solo la primera confirma (descuenta inventario, PIN, avisos).
 */
export async function aplicarPagoPayPal(orden: OrdenPayPal): Promise<ResultadoPagoPayPal> {
  const cap = leerCaptura(orden);
  const quien = [cap.pagador, cap.emailPagador].filter(Boolean).join(' · ') || 'pagador sin nombre';

  if (!cap.completada) {
    if (cap.pendiente) {
      await avisarVentas(`PayPal PENDIENTE ${cap.referencia} · ${usd(cap.centavos)}`, [
        `PayPal dejó el pago de ${cap.referencia} en estado PENDIENTE (captura ${cap.capturaId}, ${quien}).`,
        'No se confirmó la compra ni se envió PIN. Revisa el pago en PayPal y, cuando se libere, confírmalo a mano en el panel.',
      ]);
      return { ok: false, status: 202, pendiente: true, error: 'PayPal está revisando tu pago. Te avisamos por correo cuando se libere.' };
    }
    return { ok: false, status: 402, error: 'PayPal no completó el pago. No se te cobró.' };
  }

  const compra = cap.referencia ? await buscarCompra(cap.referencia) : null;
  if (!compra || cap.moneda !== 'USD' || cap.centavos !== compra.centavos) {
    await avisarVentas(`PayPal para REVISAR ${cap.referencia || '(sin referencia)'} · ${usd(cap.centavos)} ${cap.moneda}`, [
      `Entró un pago de PayPal de ${usd(cap.centavos)} ${cap.moneda} (captura ${cap.capturaId}, ${quien}) para ${cap.referencia || 'una compra sin referencia'}.`,
      compra ? `Pero esa compra cuesta ${usd(compra.centavos)} USD. No se confirmó nada.` : 'No se encontró esa compra. No se confirmó nada.',
      'Revísalo en PayPal: confirma la compra a mano o devuelve el dinero.',
    ]);
    return { ok: false, status: 409, error: 'Recibimos tu pago pero no coincide con la compra. Ventas lo revisa y te contacta.' };
  }

  const montoUsd = compra.centavos / 100;

  if (compra.tipo === 'balitas') {
    const conf = await confirmarReservaCilindro(compra.reserva.id, `captura ${cap.capturaId} (${quien})`, {
      monto: montoUsd,
      asunto: `PayPal ${cap.capturaId} · ${quien}`,
      paypal: cap.capturaId,
    });
    if (!conf.ok) return { ok: false, status: conf.status, error: conf.error };
    const r = conf.data;
    // Ya estaba pagada: o es este mismo pago repetido (nada que hacer), o pagó dos veces
    if (conf.yaConfirmada && !(r.notas || '').includes(cap.capturaId)) {
      await avisarVentas(`PayPal DOBLE ${r.numero} · ${usd(cap.centavos)} — devolver`, [
        `Entró un pago de PayPal (captura ${cap.capturaId}, ${quien}) para ${r.numero}, pero esa compra ya estaba ${r.estado}.`,
        r.estado === 'anulada'
          ? 'La compra estaba ANULADA: no se envió PIN ni se descontó inventario. Confírmala a mano o devuelve el dinero en PayPal.'
          : 'El cliente pagó dos veces. Devuelve este pago desde PayPal.',
      ]);
      if (r.estado === 'anulada') {
        return { ok: false, status: 409, error: 'Tu compra estaba anulada. Recibimos el pago y ventas te contacta.' };
      }
    }
    return {
      ok: true,
      tipo: 'balitas',
      referencia: r.numero,
      montoUsd,
      pin: r.pin,
      correo: conf.yaConfirmada ? undefined : conf.correo,
      puntoRecogida: lugarDe(r),
      recogida: textoRecogida(r.lote),
    };
  }

  // Pedido de otros productos
  const nota = `Pagado con PayPal: captura ${cap.capturaId} (${quien})`;
  const act = await db.pedido.updateMany({
    where: { id: compra.pedidoId, estado: 'pendiente_pago' },
    data: { estado: 'pagado', notas: [compra.notas, nota].filter(Boolean).join('\n') },
  });
  if (act.count > 0) {
    await avisarVentas(`PayPal recibido ${compra.referencia} · ${usd(compra.centavos)}`, [
      `${compra.referencia} pagado con PayPal: ${usd(compra.centavos)} (captura ${cap.capturaId}, ${quien}).`,
      compra.descripcion,
      'El dinero está en la cuenta PayPal de Leisure Exporting LLC. Coordina la entrega.',
    ]);
  } else if (!(compra.notas || '').includes(cap.capturaId)) {
    await avisarVentas(`PayPal DOBLE ${compra.referencia} · ${usd(cap.centavos)} — revisar`, [
      `Entró un pago de PayPal (captura ${cap.capturaId}, ${quien}) para ${compra.referencia}, pero el pedido ya estaba "${compra.estado}".`,
      'Si ya estaba pagado, devuelve este pago desde PayPal.',
    ]);
  }
  return { ok: true, tipo: 'pedido', referencia: compra.referencia, montoUsd };
}
