'use client';

import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';

// Botón de PayPal (Web SDK v6). El monto lo pone el servidor a partir de la
// referencia de la compra; el navegador solo dice qué compra quiere pagar.

export interface PagoPayPalOk {
  tipo: 'balitas' | 'pedido';
  referencia: string;
  montoUsd: number;
  pin?: string | null;
  correo?: 'enviado' | 'sin_email' | 'fallo';
  puntoRecogida?: string;
  recogida?: string;
}

interface ConfigPayPal { activo: boolean; clientId?: string; sdk?: string; modo?: string }

declare global {
  interface Window { paypal?: any }
}

let configCache: Promise<ConfigPayPal> | null = null;
export function leerConfigPayPal(): Promise<ConfigPayPal> {
  if (!configCache) {
    configCache = fetch('/api/paypal/config')
      .then((r) => r.json())
      .then((j) => (j.ok ? j.data : { activo: false }))
      .catch(() => {
        configCache = null;
        return { activo: false };
      });
  }
  return configCache;
}

/** ¿Está PayPal activo en el servidor? (para mostrar u ocultar la opción) */
export function usePayPalActivo(): boolean {
  const [activo, setActivo] = useState(false);
  useEffect(() => {
    let vivo = true;
    leerConfigPayPal().then((c) => vivo && setActivo(!!c.activo));
    return () => { vivo = false; };
  }, []);
  return activo;
}

const scripts = new Map<string, Promise<void>>();
function cargarSdk(src: string): Promise<void> {
  if (window.paypal?.createInstance) return Promise.resolve();
  let p = scripts.get(src);
  if (!p) {
    p = new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { scripts.delete(src); reject(new Error('No cargó PayPal')); };
      document.head.appendChild(s);
    });
    scripts.set(src, p);
  }
  return p;
}

export function PagarConPayPal({
  referencia,
  onPagado,
}: {
  referencia: string;
  onPagado: (d: PagoPayPalOk) => void;
}) {
  const caja = useRef<HTMLDivElement>(null);
  const [estado, setEstado] = useState<'cargando' | 'listo' | 'cobrando' | 'no_disponible'>('cargando');
  const [error, setError] = useState<string | null>(null);
  const onPagadoRef = useRef(onPagado);
  useEffect(() => { onPagadoRef.current = onPagado; }, [onPagado]);

  useEffect(() => {
    let vivo = true;
    let boton: HTMLElement | null = null;

    const crearOrden = async () => {
      setError(null);
      const r = await fetch('/api/paypal/orden', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referencia }),
      });
      const j = await r.json().catch(() => ({}));
      if (!j.ok) {
        const msg = j.error || 'No se pudo abrir PayPal';
        setError(msg);
        throw new Error(msg);
      }
      return { orderId: j.data.orderId as string };
    };

    const capturar = async (orderId: string) => {
      setEstado('cobrando');
      try {
        const r = await fetch('/api/paypal/capturar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ orderId }),
        });
        const j = await r.json().catch(() => ({}));
        if (j.ok) {
          onPagadoRef.current(j.data);
          return;
        }
        setError(j.error || 'PayPal no completó el pago');
      } catch {
        setError('Se perdió la conexión. Si PayPal te cobró, revisa "Ver el estado de mi compra" o escríbenos.');
      }
      if (vivo) setEstado('listo');
    };

    (async () => {
      try {
        const cfg = await leerConfigPayPal();
        if (!cfg.activo || !cfg.clientId || !cfg.sdk) { if (vivo) setEstado('no_disponible'); return; }
        await cargarSdk(cfg.sdk);
        const sdk = await window.paypal.createInstance({
          clientId: cfg.clientId,
          components: ['paypal-payments'],
          pageType: 'checkout',
          locale: 'es-US',
        });
        const metodos = await sdk.findEligibleMethods({ currencyCode: 'USD' });
        if (!vivo) return;
        if (!metodos.isEligible('paypal')) { setEstado('no_disponible'); return; }
        const sesion = sdk.createPayPalOneTimePaymentSession({
          onApprove: (data: { orderId: string }) => capturar(data.orderId),
          onCancel: () => setError('Cancelaste el pago en PayPal. No se te cobró nada.'),
          onError: (e: Error) => {
            console.error('[paypal]', e);
            setError((prev) => prev || 'PayPal tuvo un problema. Inténtalo de nuevo o paga por Zelle.');
          },
        });
        boton = document.createElement('paypal-button');
        boton.setAttribute('type', 'pay');
        boton.style.display = 'block';
        boton.style.width = '100%';
        boton.addEventListener('click', async () => {
          try {
            // No esperar la orden antes de start(): el navegador bloquearía la ventana de PayPal
            await sesion.start({ presentationMode: 'auto' }, crearOrden());
          } catch (e) {
            console.error('[paypal] start', e);
          }
        });
        caja.current?.replaceChildren(boton);
        setEstado('listo');
      } catch (e) {
        console.error('[paypal] No se pudo iniciar PayPal:', e);
        if (vivo) setEstado('no_disponible');
      }
    })();

    return () => {
      vivo = false;
      boton?.remove();
    };
  }, [referencia]);

  if (estado === 'no_disponible') {
    return <p className="text-sm text-zinc-600 rounded-lg bg-zinc-50 border border-zinc-200 px-3 py-2">PayPal no está disponible ahora mismo. Puedes pagar por Zelle.</p>;
  }

  return (
    <div className="space-y-2">
      {estado === 'cargando' && (
        <p className="flex items-center justify-center gap-2 text-sm text-zinc-500 h-12"><Loader2 className="h-4 w-4 animate-spin" /> Cargando PayPal…</p>
      )}
      {estado === 'cobrando' && (
        <p className="flex items-center justify-center gap-2 text-sm font-semibold text-[#123d83] h-12"><Loader2 className="h-4 w-4 animate-spin" /> Confirmando tu pago…</p>
      )}
      <div ref={caja} className={estado === 'listo' ? 'min-h-12' : 'hidden'} data-testid="paypal-caja" />
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
    </div>
  );
}
