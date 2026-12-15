// PayPal (Orders API v2). Sin PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET la
// tienda sigue igual (solo Zelle) y el botón de PayPal no aparece.
//   PAYPAL_MODO = 'live' para cobrar de verdad; cualquier otro valor = sandbox (pruebas).
//   PAYPAL_API_URL / PAYPAL_SDK_URL solo para pruebas locales (PayPal simulado).

export type ModoPayPal = 'live' | 'sandbox';

export function configPayPal() {
  const clientId = process.env.PAYPAL_CLIENT_ID?.trim() || '';
  const secret = process.env.PAYPAL_CLIENT_SECRET?.trim() || '';
  const modo: ModoPayPal = process.env.PAYPAL_MODO?.trim().toLowerCase() === 'live' ? 'live' : 'sandbox';
  return {
    activo: !!clientId && !!secret,
    clientId,
    secret,
    modo,
    api: process.env.PAYPAL_API_URL?.trim() || (modo === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com'),
    sdk: process.env.PAYPAL_SDK_URL?.trim() || (modo === 'live' ? 'https://www.paypal.com/web-sdk/v6/core' : 'https://www.sandbox.paypal.com/web-sdk/v6/core'),
  };
}

let token: { valor: string; vence: number; clave: string } | null = null;

async function tokenPayPal(): Promise<string> {
  const c = configPayPal();
  const clave = `${c.api}|${c.clientId}`;
  if (token && token.clave === clave && token.vence > Date.now() + 60_000) return token.valor;
  const r = await fetch(`${c.api}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${c.clientId}:${c.secret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    cache: 'no-store',
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`PayPal no dio token (${r.status} ${j.error || ''})`);
  token = { valor: j.access_token, vence: Date.now() + Number(j.expires_in || 300) * 1000, clave };
  return token.valor;
}

async function llamar(metodo: 'GET' | 'POST', ruta: string, body?: unknown, idempotencia?: string) {
  const c = configPayPal();
  const r = await fetch(`${c.api}${ruta}`, {
    method: metodo,
    headers: {
      Authorization: `Bearer ${await tokenPayPal()}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
      ...(idempotencia ? { 'PayPal-Request-Id': idempotencia } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: 'no-store',
  });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, data: j as OrdenPayPal & { name?: string; details?: { issue?: string }[] } };
}

export interface CapturaPayPal {
  id: string;
  status: string;
  amount?: { currency_code: string; value: string };
}

export interface OrdenPayPal {
  id: string;
  status: string;
  purchase_units?: {
    reference_id?: string;
    custom_id?: string;
    amount?: { currency_code: string; value: string };
    payments?: { captures?: CapturaPayPal[] };
  }[];
  payer?: { name?: { given_name?: string; surname?: string }; email_address?: string };
}

/** Crea la orden en PayPal con el monto que dice la base de datos (nunca el navegador). */
export async function crearOrdenPayPal(referencia: string, centavos: number, descripcion: string): Promise<string> {
  const valor = (centavos / 100).toFixed(2);
  const r = await llamar('POST', '/v2/checkout/orders', {
    intent: 'CAPTURE',
    purchase_units: [
      {
        reference_id: referencia,
        custom_id: referencia,
        // PayPal no deja cobrar dos veces el mismo invoice_id: evita pagar dos veces la misma compra
        invoice_id: referencia,
        description: descripcion.slice(0, 127),
        amount: { currency_code: 'USD', value: valor },
      },
    ],
    payment_source: {
      paypal: {
        experience_context: {
          brand_name: 'Leisure Exporting LLC',
          shipping_preference: 'NO_SHIPPING',
          user_action: 'PAY_NOW',
          locale: 'es-US',
        },
      },
    },
  });
  if (!r.ok || !r.data.id) throw new Error(`PayPal no creó la orden (${r.status} ${r.data.name || ''})`);
  return r.data.id;
}

/** Cobra una orden aprobada. Si ya estaba cobrada, devuelve la orden tal como está. */
export async function capturarOrdenPayPal(orderId: string): Promise<{ ok: true; orden: OrdenPayPal } | { ok: false; status: number; error: string }> {
  const r = await llamar('POST', `/v2/checkout/orders/${encodeURIComponent(orderId)}/capture`, {}, `captura-${orderId}`);
  if (r.ok) return { ok: true, orden: r.data };
  const issue = r.data.details?.[0]?.issue || r.data.name || '';
  if (issue === 'ORDER_ALREADY_CAPTURED') {
    const g = await llamar('GET', `/v2/checkout/orders/${encodeURIComponent(orderId)}`);
    if (g.ok) return { ok: true, orden: g.data };
  }
  return { ok: false, status: r.status, error: issue || `HTTP ${r.status}` };
}

/** Datos útiles de una orden ya capturada. */
export function leerCaptura(orden: OrdenPayPal) {
  const u = orden.purchase_units?.[0];
  const cap = u?.payments?.captures?.[0];
  return {
    referencia: u?.custom_id || u?.reference_id || '',
    capturaId: cap?.id || '',
    completada: orden.status === 'COMPLETED' && cap?.status === 'COMPLETED',
    pendiente: cap?.status === 'PENDING',
    moneda: cap?.amount?.currency_code || '',
    centavos: cap?.amount ? Math.round(Number(cap.amount.value) * 100) : 0,
    pagador: [orden.payer?.name?.given_name, orden.payer?.name?.surname].filter(Boolean).join(' '),
    emailPagador: orden.payer?.email_address || '',
  };
}
