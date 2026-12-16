import { textoPunto, esBalitaGas, type PuntoRecogida } from '@/lib/puntos-gas';
import { itemsDeMetadata } from '@/lib/existencia';
// ============================================================
// Reservas de cilindros de gas (recogida en el punto de gas que elige el cliente)
// ------------------------------------------------------------
// - Las ventas cierran todos los días a las 8:00 PM hora de Cuba.
//   Una reserva hecha antes de las 8 PM entra en el listado de ese día;
//   una hecha después, en el del día siguiente.
// - Al confirmar el pago se genera un PIN de 6 dígitos para el cliente.
// - Al recoger, el empleado comprueba el PIN y marca la reserva entregada.
// - La tabla se crea sola (sin migraciones), como las de CUPET.
// ============================================================
import { randomInt } from 'crypto';
import { db } from '@/lib/db';

export const ZONA_CUBA = 'America/Havana';
export const HORA_CIERRE = 20; // 8:00 PM
export const PRECIO_CILINDRO = 85;
export const MAX_POR_RESERVA = 4;
// Cuenta de Zelle donde pagan los clientes (combustible y cilindros)
// Fija en el código a propósito: ninguna variable de entorno vieja puede mostrar
// a los clientes otro teléfono o correo de Zelle.
export const ZELLE_DESTINO = 'salesleisureexportingllc@gmail.com';
export const ZELLE_CILINDROS = ZELLE_DESTINO;
// Reservas antiguas, hechas antes de que el cliente eligiera punto
export const PUNTO_SIN_ELEGIR = 'Punto de gas por confirmar (Madera, Arroyo Arena, o Barbosa, Playa)';

export type EstadoReserva = 'pendiente_pago' | 'pagada' | 'entregada' | 'anulada';

export interface Reserva {
  id: number;
  numero: string;
  nombreComprador: string;
  telefonoComprador: string;
  emailComprador: string | null;
  nombreRecoge: string;
  carnetRecoge: string;
  telefonoRecoge: string | null;
  cantidad: number;
  montoUsd: number;
  estado: EstadoReserva;
  pin: string | null;
  lote: string; // YYYY-MM-DD: día del listado de recogida
  pagadaEn: Date | null;
  entregadaEn: Date | null;
  notas: string | null;
  puntoId: string | null; // id del punto de recogida elegido (ver puntos-recogida.ts)
  puntoRecogida: string | null; // texto del punto, tal como lo vio el cliente
  items: string | null; // productos de la tienda: "id:cant,id:cant"
  createdAt: Date;
}

/** Dónde se recoge esta reserva. */
export const lugarDe = (r: Pick<Reserva, 'puntoRecogida'>) => r.puntoRecogida || PUNTO_SIN_ELEGIR;

let tablaLista = false;

export async function asegurarTablaReservas() {
  if (tablaLista) return;
  await db.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS "ReservaCilindro" (
      "id" SERIAL PRIMARY KEY,
      "numero" TEXT NOT NULL UNIQUE,
      "nombreComprador" TEXT NOT NULL,
      "telefonoComprador" TEXT NOT NULL,
      "emailComprador" TEXT,
      "nombreRecoge" TEXT NOT NULL,
      "carnetRecoge" TEXT NOT NULL,
      "telefonoRecoge" TEXT,
      "cantidad" INTEGER NOT NULL DEFAULT 1,
      "montoUsd" DOUBLE PRECISION NOT NULL,
      "estado" TEXT NOT NULL DEFAULT 'pendiente_pago',
      "pin" TEXT,
      "lote" TEXT NOT NULL,
      "pagadaEn" TIMESTAMP(3),
      "entregadaEn" TIMESTAMP(3),
      "notas" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await db.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "ReservaCilindro_lote_idx" ON "ReservaCilindro" ("lote")`);
  await db.$executeRawUnsafe(`ALTER TABLE "ReservaCilindro" ADD COLUMN IF NOT EXISTS "puntoId" TEXT`);
  await db.$executeRawUnsafe(`ALTER TABLE "ReservaCilindro" ADD COLUMN IF NOT EXISTS "puntoRecogida" TEXT`);
  // Productos comprados ("id:cant,id:cant"): para descontar su existencia al pagar
  await db.$executeRawUnsafe(`ALTER TABLE "ReservaCilindro" ADD COLUMN IF NOT EXISTS "items" TEXT`);
  tablaLista = true;
}

/** Fecha y hora actuales en Cuba. */
export function ahoraEnCuba(fecha = new Date()) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONA_CUBA,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(fecha);
  const v = (t: string) => partes.find((p) => p.type === t)?.value ?? '';
  return { dia: `${v('year')}-${v('month')}-${v('day')}`, hora: parseInt(v('hour'), 10) };
}

function sumarDia(dia: string): string {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** Lote (día de listado) al que va una reserva hecha ahora. */
export function loteActual(fecha = new Date()): string {
  const { dia, hora } = ahoraEnCuba(fecha);
  return hora >= HORA_CIERRE ? sumarDia(dia) : dia;
}

export function nuevoPin(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export async function siguienteNumero(): Promise<string> {
  const filas = await db.$queryRawUnsafe<{ numero: string }[]>(
    `SELECT "numero" FROM "ReservaCilindro" ORDER BY "id" DESC LIMIT 1`
  );
  const n = filas[0] ? parseInt(filas[0].numero.replace('RC-', ''), 10) || 0 : 0;
  return 'RC-' + String(n + 1).padStart(6, '0');
}

export async function reservasDelLote(lote: string, soloPagadas = false): Promise<Reserva[]> {
  await asegurarTablaReservas();
  return db.$queryRawUnsafe<Reserva[]>(
    `SELECT * FROM "ReservaCilindro" WHERE "lote" = $1 ${
      soloPagadas ? `AND "estado" IN ('pagada','entregada')` : ''
    } ORDER BY "puntoRecogida" ASC NULLS LAST, "nombreRecoge" ASC, "id" ASC`,
    lote
  );
}

export const esc = (t: unknown) =>
  String(t ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export function fechaLarga(dia: string): string {
  return new Date(`${dia}T12:00:00Z`).toLocaleDateString('es-ES', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** ¿Ese lote es de viernes, sábado o domingo? Lo del fin de semana se entrega el lunes. */
export const esFinDeSemana = (lote: string) => [5, 6, 0].includes(new Date(`${lote}T12:00:00Z`).getUTCDay());

const AVISO_FIN_DE_SEMANA = 'lo que se compra viernes, sábado o domingo se entrega el lunes';

/** Día desde el que se recoge lo pagado en ese lote: el día siguiente; si es fin de semana, el lunes. */
export function diaRecogida(lote: string): string {
  const d = new Date(`${lote}T12:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1);
  while (esFinDeSemana(lote) && d.getUTCDay() !== 1);
  return d.toISOString().slice(0, 10);
}

/** Texto para el cliente: desde cuándo recoge, con el aviso del fin de semana cuando toca. */
export function textoRecogida(lote: string): string {
  const desde = fechaLarga(diaRecogida(lote));
  return esFinDeSemana(lote)
    ? `el lunes ${desde.replace(/^lunes,?\s*/i, '')} (${AVISO_FIN_DE_SEMANA})`
    : `el ${desde} (día siguiente al pago)`;
}

/** Pedidos de la tienda hechos ese día (hora de Cuba), sin los cancelados. */
export async function pedidosDelDia(dia: string): Promise<PedidoDia[]> {
  return db.$queryRawUnsafe<PedidoDia[]>(
    `SELECT "id","nombreComprador","telefonoComprador","producto","estado" FROM "Pedido"
     WHERE ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE '${ZONA_CUBA}')::date = $1::date AND "estado" <> 'cancelado'
     ORDER BY "id"`,
    dia
  );
}

/** Venta de la tienda (pedido) del día, para el resumen de las 8 PM. */
export interface PedidoDia {
  id: number;
  nombreComprador: string;
  telefonoComprador: string;
  producto: string;
  estado: string;
}

const td = 'padding:8px;border-bottom:1px solid #e5e7eb';
const th = 'padding:8px';

/** HTML del informe diario (correo de las 8 PM e impresión): una lista por punto de recogida. */
/** Nombre corto de una balita para el informe: "Con entrega de vacío", "Sin entrega de vacío"... */
export function nombreCortoBalita(nombre: string): string {
  const t = nombre.replace(/^\s*(CILINDRO|BALITA)(\s+(LLENO|DE GAS|GLP))*\s*/i, '').replace(/\s+/g, ' ').trim() || nombre.trim();
  const m = t.toLowerCase();
  return m.charAt(0).toUpperCase() + m.slice(1);
}

/** Nombres cortos de todas las balitas (también las desactivadas, para ventas antiguas). */
export async function nombresBalitas(): Promise<Map<number, string>> {
  const prods = await db.tiendaProduct.findMany({ select: { id: true, nombre: true }, orderBy: { orden: 'asc' } });
  return new Map(prods.filter((p) => esBalitaGas(p.nombre)).map((p) => [p.id, nombreCortoBalita(p.nombre)]));
}

export type BalitasDeCompra = { id: number | null; qty: number }[];

/**
 * Qué balitas lleva una compra. Sale de `items` ("id:cant"); si la compra es antigua y no
 * lo guardó, se asume la única balita del punto. Si no se puede saber, id = null.
 */
export function balitasDeCompra(r: Pick<Reserva, 'items' | 'cantidad' | 'puntoId'>, puntos: PuntoRecogida[], nombres?: Map<number, string>): BalitasDeCompra {
  const items = itemsDeMetadata(r.items).filter((i) => !nombres || nombres.has(i.id));
  if (items.length) return items.map((i) => ({ id: i.id, qty: i.qty }));
  const p = puntos.find((x) => x.id === r.puntoId);
  const unica = Array.isArray(p?.productos) && p!.productos!.length === 1 ? p!.productos![0] : null;
  return [{ id: unica, qty: r.cantidad }];
}

const nombreDe = (id: number | null, nombres?: Map<number, string>) =>
  id === null ? 'Balita sin detalle' : nombres?.get(id) ?? `Balita #${id}`;

/** "3 con entrega de vacío + 1 sin entrega de vacío" (o "4 balitas" si solo hay un tipo sin nombre). */
export function textoPorBalita(filas: { balita: string; vendidas: number }[]): string {
  const con = filas.filter((f) => f.vendidas > 0);
  if (!con.length) return '0 balitas';
  return con.map((f) => `${f.vendidas} ${f.balita.toLowerCase()}`).join(' + ');
}

export interface ResumenPunto {
  punto: string;
  vendidas: number;
  quedan: number | null;
  // Cada balita del punto por separado (con vacío, sin vacío...)
  porBalita: { id: number | null; balita: string; vendidas: number; quedan: number | null }[];
}

/**
 * Por punto: balitas vendidas en este cierre (a repartir) y las que quedan ahora en el punto,
 * separadas por tipo de balita (cada una tiene su propia cantidad en el punto).
 */
export function resumenPorPunto(reservas: Reserva[], puntos: PuntoRecogida[], nombres?: Map<number, string>): ResumenPunto[] {
  const confirmadas = reservas.filter((r) => r.estado === 'pagada' || r.estado === 'entregada');
  const filas: ResumenPunto[] = puntos.map((p) => {
    const vendidasPor = new Map<number | null, number>();
    for (const r of confirmadas.filter((r) => r.puntoId === p.id))
      for (const b of balitasDeCompra(r, puntos, nombres)) vendidasPor.set(b.id, (vendidasPor.get(b.id) || 0) + b.qty);
    const ids: (number | null)[] = [...(p.productos ?? [])];
    for (const id of vendidasPor.keys()) if (!ids.includes(id)) ids.push(id);
    const quedanDe = (id: number | null): number | null => {
      if (id === null) return null;
      const v = p.existencias?.[String(id)];
      if (typeof v === 'number') return v;
      // Punto de una sola balita: su número es el de esa balita
      if ((p.productos?.length ?? 0) <= 1 && typeof p.existencia === 'number') return p.existencia;
      return null;
    };
    return {
      punto: textoPunto(p),
      vendidas: [...vendidasPor.values()].reduce((s, n) => s + n, 0),
      quedan: typeof p.existencia === 'number' ? p.existencia : null,
      porBalita: ids.map((id) => ({ id, balita: nombreDe(id, nombres), vendidas: vendidasPor.get(id) || 0, quedan: quedanDe(id) })),
    };
  });
  const otras = confirmadas.filter((r) => !puntos.some((p) => p.id === r.puntoId));
  if (otras.length) {
    const vendidasPor = new Map<number | null, number>();
    for (const r of otras) for (const b of balitasDeCompra(r, puntos, nombres)) vendidasPor.set(b.id, (vendidasPor.get(b.id) || 0) + b.qty);
    filas.push({
      punto: 'Otro / sin punto',
      vendidas: otras.reduce((s, r) => s + r.cantidad, 0),
      quedan: null,
      porBalita: [...vendidasPor].map(([id, n]) => ({ id, balita: nombreDe(id, nombres), vendidas: n, quedan: null })),
    });
  }
  return filas;
}

export interface OpcionesInforme {
  titulo?: string; // p. ej. "Resumen actualizado 9:00 AM"
  disponibles?: { nombre: string; quedan: number | null }[]; // balitas a la venta ahora, por producto
  balitas?: Map<number, string>; // nombres cortos de las balitas (ver nombresBalitas)
}

export function informeHtml(
  lote: string,
  reservas: Reserva[],
  pedidos: PedidoDia[] = [],
  puntos: PuntoRecogida[] = [],
  opciones: OpcionesInforme = {}
): string {
  const confirmadas = reservas.filter((r) => r.estado === 'pagada' || r.estado === 'entregada');
  const totalCil = confirmadas.reduce((s, r) => s + r.cantidad, 0);
  const totalUsd = confirmadas.reduce((s, r) => s + r.montoUsd, 0);

  const grupos = new Map<string, Reserva[]>();
  for (const r of confirmadas) grupos.set(lugarDe(r), [...(grupos.get(lugarDe(r)) || []), r]);

  const nombres = opciones.balitas;
  const balitasTexto = (r: Reserva) =>
    balitasDeCompra(r, puntos, nombres)
      .map((b) => `${b.qty} × ${esc(nombreDe(b.id, nombres))}`)
      .join('<br>');
  const porBalitaDe = (lista: Reserva[]) => {
    const m = new Map<string, number>();
    for (const r of lista) for (const b of balitasDeCompra(r, puntos, nombres)) m.set(nombreDe(b.id, nombres), (m.get(nombreDe(b.id, nombres)) || 0) + b.qty);
    return [...m].map(([balita, vendidas]) => ({ balita, vendidas }));
  };

  const tablaPunto = ([punto, lista]: [string, Reserva[]]) => {
    const n = lista.reduce((s, r) => s + r.cantidad, 0);
    const desglose = porBalitaDe(lista);
    const filas = lista
      .map(
        (r, i) => `<tr>
        <td style="${td}">${i + 1}</td>
        <td style="${td}"><b>${esc(r.nombreRecoge)}</b></td>
        <td style="${td};font-family:monospace">${esc(r.carnetRecoge)}</td>
        <td style="${td};font-family:monospace;font-size:16px"><b>${esc(r.pin || '')}</b></td>
        <td style="${td};text-align:center">${r.cantidad}</td>
        <td style="${td}">${balitasTexto(r)}</td>
        <td style="${td};font-family:monospace">${esc(r.numero)}</td>
        <td style="${td}">${esc(r.telefonoRecoge || r.telefonoComprador)}</td>
        <td style="${td}">${r.estado === 'entregada' ? 'Entregado' : ''}</td>
      </tr>`
      )
      .join('');
    return `
    <h3 style="color:#071a46;margin:24px 0 6px">${esc(punto)} · ${n} balita(s)${desglose.length > 1 || (desglose[0] && desglose[0].balita !== 'Balita sin detalle') ? `: ${esc(textoPorBalita(desglose))}` : ''}</h3>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <thead><tr style="background:#071a46;color:#fff;text-align:left">
        <th style="${th}">#</th><th style="${th}">Nombre y apellidos</th><th style="${th}">Carnet</th><th style="${th}">PIN</th>
        <th style="${th}">Cant.</th><th style="${th}">Balita</th><th style="${th}">Compra</th><th style="${th}">Teléfono</th><th style="${th}">Firma / entregado</th>
      </tr></thead><tbody>${filas}</tbody></table>`;
  };

  const resumen = puntos.length ? resumenPorPunto(reservas, puntos, nombres) : [];
  const cifra = (n: number | null) => (n === null ? 'Sin cantidad asignada' : String(n));
  // Una fila por cada balita de cada punto (con vacío y sin vacío por separado, nunca sumadas)
  const filasResumen = resumen
    .map((f) => {
      const tipos = f.porBalita.length ? f.porBalita : [{ id: null, balita: '—', vendidas: f.vendidas, quedan: f.quedan }];
      return tipos
        .map(
          (b, i) => `<tr>${i === 0 ? `<td style="${td};vertical-align:top" rowspan="${tipos.length}"><b>${esc(f.punto)}</b></td>` : ''}
          <td style="${td}">${esc(b.balita)}</td>
          <td style="${td};text-align:center;font-size:16px"><b>${b.vendidas}</b></td>
          <td style="${td};text-align:center;font-size:16px"><b>${cifra(b.quedan)}</b></td></tr>`
        )
        .join('');
    })
    .join('');
  const tablaResumen = resumen.length
    ? `<h3 style="color:#071a46;margin:20px 0 6px">Balitas vendidas por punto y por tipo</h3>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <thead><tr style="background:#123d83;color:#fff;text-align:left">
        <th style="${th}">Punto</th><th style="${th}">Balita</th><th style="${th}">Vendidas (a repartir)</th><th style="${th}">Disponibles ahora en el punto</th>
      </tr></thead><tbody>${filasResumen}</tbody></table>`
    : '';

  const disp = opciones.disponibles || [];
  const tablaDisponibles = disp.length
    ? `<p style="margin:8px 0 0;font-size:14px"><b>Disponible ahora en la tienda:</b> ${disp
        .map((d) => `${esc(d.nombre)}: <b>${d.quedan === null ? 'sin límite' : d.quedan}</b>`)
        .join(' · ')}</p>`
    : '';

  const ventasTienda = pedidos.length
    ? `<h3 style="color:#071a46;margin:28px 0 6px">Otras ventas de la tienda del día</h3>
    <table style="width:100%;border-collapse:collapse;font-size:14px">
      <thead><tr style="background:#374151;color:#fff;text-align:left">
        <th style="${th}">Pedido</th><th style="${th}">Cliente</th><th style="${th}">Productos</th><th style="${th}">Estado</th>
      </tr></thead><tbody>${pedidos
        .map(
          (p) => `<tr><td style="${td}">${p.id}</td><td style="${td}">${esc(p.nombreComprador)}<br><span style="color:#6b7280">${esc(p.telefonoComprador)}</span></td>
          <td style="${td}">${esc(p.producto)}</td><td style="${td}">${p.estado === 'pagado' ? 'Pagado' : p.estado === 'pendiente_pago' ? 'Esperando pago' : esc(p.estado)}</td></tr>`
        )
        .join('')}</tbody></table>`
    : '';

  return `
  <div style="font-family:Arial,sans-serif;max-width:980px;margin:0 auto;color:#111827">
    <h2 style="color:#071a46;margin:0">${esc(opciones.titulo || 'Resumen de ventas y listado de recogida')}</h2>
    <p style="margin:4px 0 12px;color:#4b5563">Ventas cerradas a las 8:00 PM del ${esc(fechaLarga(lote))}. Se entregan a partir del <b>${esc(fechaLarga(diaRecogida(lote)))}</b>${esFinDeSemana(lote) ? ` (${AVISO_FIN_DE_SEMANA})` : ''}.</p>
    <p style="margin:0 0 12px"><b>${confirmadas.length}</b> compras de balitas pagadas · <b>${totalCil}</b> balitas · <b>$${totalUsd.toFixed(2)}</b> USD</p>
    ${tablaResumen}
    ${tablaDisponibles}
    ${confirmadas.length ? [...grupos].map(tablaPunto).join('') : '<p>No hubo compras de balitas pagadas en este cierre.</p>'}
    ${ventasTienda}
    <p style="margin-top:16px;color:#6b7280;font-size:12px">Para entregar: el cliente presenta el carnet de identidad y dice su PIN. Se marca en el panel (Cilindros → Entregar).</p>
  </div>`;
}
