// Prueba de punta a punta del pago con PayPal (servidor local + PayPal simulado).
// Uso: con el sitio local y scripts/pruebas/paypal-simulado.mjs corriendo, y DATABASE_URL, SESSION_SECRET y ADMIN_PASSWORD iguales a los del sitio:
//   node scripts/pruebas/prueba-paypal.mjs
import crypto from 'node:crypto';
import fs from 'node:fs';
import pg from 'pg';

const B = 'http://127.0.0.1:3000';
const PP = 'http://127.0.0.1:4010';
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let fallos = 0;
const ok = (cond, txt, det) => { console.log(`${cond ? 'OK  ' : 'FALLO'} ${txt}${det !== undefined ? ' → ' + (typeof det === 'string' ? det : JSON.stringify(det)) : ''}`); if (!cond) fallos++; };
const titulo = (t) => console.log(`\n${t}`);
const correos = () => JSON.parse(fs.readFileSync(process.env.CORREOS_JSON || '/tmp/correos-prueba.json'));
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// Cliente registrado (cookie firmada igual que el sitio)
await db.query(`INSERT INTO "User"("nombre","email","telefono","updatedAt") VALUES ('Ana Prueba','ana@ejemplo.com','3055550000',NOW()) ON CONFLICT ("email") DO NOTHING`);
const uid = (await db.query(`SELECT id FROM "User" WHERE email='ana@ejemplo.com'`)).rows[0].id;
const exp = String(Date.now() + 86400000);
const firma = crypto.createHmac('sha256', process.env.SESSION_SECRET).update(`cliente.${uid}.${exp}`).digest('base64url');
const CLI = `amx_cliente=${uid}.${exp}.${firma}`;
const login = await fetch(`${B}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: process.env.ADMIN_PASSWORD }) });
const ADM = (login.headers.get('set-cookie') || '').split(';')[0];

const post = async (ruta, body, cookie = CLI) => {
  const r = await fetch(B + ruta, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });
  return { status: r.status, j: await r.json().catch(() => ({})) };
};
const ctl = (c) => fetch(`${PP}/_ctl`, { method: 'POST', body: JSON.stringify(c) });
const aprobar = (id) => fetch(`${PP}/_aprobar/${id}`, { method: 'POST' });
const reserva = async (num) => (await db.query(`SELECT * FROM "ReservaCilindro" WHERE numero=$1`, [num])).rows[0];
const puntos = async () => JSON.parse((await db.query(`SELECT valor FROM "Config" WHERE clave='puntos_recogida'`)).rows[0]?.valor || '[]');
const stockMadera = async () => (await puntos()).find((p) => p.id === 'bar-madera')?.existencia;

const datos = {
  nombreComprador: 'Ana Prueba', emailComprador: 'ana@ejemplo.com', telefonoComprador: '3055550000',
  nombreDestinatario: 'Pedro Pérez', telefonoDestinatario: '53555555', carnetDestinatario: '85010112345',
  direccionDestinatario: 'Calle 1 #2, La Lisa', notas: '',
};
const comprarBalita = async (qty = 1) => post('/api/tienda/zelle', { ...datos, items: [{ id: 117, qty }], puntoRecogida: 'bar-madera' });

titulo('1) PayPal activo con credenciales de sandbox');
const cfg = await (await fetch(`${B}/api/paypal/config`)).json();
ok(cfg.data.activo && cfg.data.modo === 'sandbox', 'Config pública: activo, modo sandbox, sin secreto', cfg.data);
ok(!JSON.stringify(cfg).includes('secreto-prueba'), 'El secreto NO sale al navegador');

titulo('2) Preparar inventario: 10 balitas en Punto de Gas de Madera');
const aj = await fetch(`${B}/api/tienda/admin/puntos`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Cookie: ADM }, body: JSON.stringify({ id: 'bar-madera', sumar: 10 }) });
ok(aj.ok, 'Admin añade 10 balitas', aj.status);
ok((await stockMadera()) === 10, 'Madera tiene 10', await stockMadera());

titulo('3) Compra de 1 balita ($70): se crea la reserva RC- igual que con Zelle');
const c1 = await comprarBalita(1);
const RC1 = c1.j.data?.referencia;
ok(c1.status === 201 && /^RC-\d+$/.test(RC1), 'Compra creada pendiente de pago', RC1);
ok((await reserva(RC1)).estado === 'pendiente_pago', 'Estado pendiente_pago');

titulo('4) Abrir el pago en PayPal: el monto lo pone el servidor');
const o1 = await post('/api/paypal/orden', { referencia: RC1, montoUsd: 1 });
const ORD1 = o1.j.data?.orderId;
ok(o1.status === 200 && ORD1, 'Orden de PayPal creada', ORD1);
const ordMock = (await (await fetch(`${PP}/_ordenes`)).json()).find((o) => o.id === ORD1);
const pu = ordMock.body.purchase_units[0];
ok(pu.amount.value === '70.00' && pu.amount.currency_code === 'USD', 'Monto enviado a PayPal = $70.00 USD (se ignora el monto del navegador)', pu.amount);
ok(pu.custom_id === RC1 && pu.invoice_id === RC1, 'Referencia y factura = número de compra (PayPal no deja cobrar dos veces la misma)', { custom_id: pu.custom_id, invoice_id: pu.invoice_id });
ok(ordMock.body.payment_source.paypal.experience_context.brand_name === 'Leisure Exporting LLC', 'Nombre que ve el cliente en PayPal: Leisure Exporting LLC');

titulo('5) Cobrar sin que el cliente haya aprobado en PayPal: no se confirma nada');
const sinAprobar = await post('/api/paypal/capturar', { orderId: ORD1 });
ok(sinAprobar.status === 402, 'Rechazado', sinAprobar.j.error);
ok((await reserva(RC1)).estado === 'pendiente_pago', 'La compra sigue pendiente, sin PIN');

titulo('6) Cliente aprueba en PayPal → se cobra y la compra queda pagada');
const antes = correos().length;
await aprobar(ORD1);
const cap1 = await post('/api/paypal/capturar', { orderId: ORD1 });
ok(cap1.status === 200 && cap1.j.data?.pin, 'Pagada con PIN', cap1.j.data);
const r1 = await reserva(RC1);
ok(r1.estado === 'pagada' && r1.pin === cap1.j.data.pin, 'En la base: estado pagada, mismo PIN', { estado: r1.estado, pin: r1.pin });
ok((r1.notas || '').startsWith('PayPal: captura CAP'), 'Nota de la compra dice PayPal y el id de la captura', r1.notas);
ok((await stockMadera()) === 9, 'Inventario de Madera baja de 10 a 9', await stockMadera());
await espera(500);
const nuevos = correos().slice(antes);
ok(nuevos.some((m) => m.to.join().includes('ana@ejemplo.com') && /PIN de recogida/.test(m.subject)), 'Correo al comprador con el PIN', nuevos.find((m) => m.to.join().includes('ana@'))?.subject);
const aVentas = nuevos.find((m) => m.to.join().includes('salesleisureexportingllc@gmail.com'));
ok(aVentas && /^PayPal recibido/.test(aVentas.subject), 'Aviso al correo de ventas', aVentas?.subject);
ok(aVentas && /Punto de Gas de Madera/.test(aVentas.raw), 'El aviso incluye el punto de recogida');

titulo('7) La misma captura llega otra vez (doble clic, reintento): no descuenta ni manda correos dos veces');
const antes2 = correos().length;
const cap1b = await post('/api/paypal/capturar', { orderId: ORD1 });
ok(cap1b.status === 200 && cap1b.j.data?.pin === r1.pin, 'Responde el mismo PIN', cap1b.j.data?.pin);
ok((await stockMadera()) === 9, 'Inventario sigue en 9', await stockMadera());
await espera(500);
ok(correos().length === antes2, 'Ningún correo nuevo', correos().length - antes2);

titulo('8) No se puede abrir otro pago de PayPal para una compra ya pagada');
const o1b = await post('/api/paypal/orden', { referencia: RC1 });
ok(o1b.status === 409, 'Rechazado', o1b.j.error);

titulo('9) PayPal cobra un monto distinto: NO se confirma y ventas recibe aviso para revisar');
const c2 = await comprarBalita(1); const RC2 = c2.j.data.referencia;
const o2 = await post('/api/paypal/orden', { referencia: RC2 });
await aprobar(o2.j.data.orderId); await ctl({ montoFalso: '1.00' });
const antes3 = correos().length;
const cap2 = await post('/api/paypal/capturar', { orderId: o2.j.data.orderId });
await ctl({});
ok(cap2.status === 409, 'No confirmada', cap2.j.error);
ok((await reserva(RC2)).estado === 'pendiente_pago' && (await stockMadera()) === 9, 'Sigue pendiente, inventario intacto (9)');
await espera(500);
ok(correos().slice(antes3).some((m) => /^PayPal para REVISAR/.test(m.subject)), 'Aviso "PayPal para REVISAR" a ventas', correos().slice(antes3).map((m) => m.subject));

titulo('10) PayPal deja el pago PENDIENTE (revisión de PayPal): no hay PIN hasta que se libere');
const c3 = await comprarBalita(1); const RC3 = c3.j.data.referencia;
const o3 = await post('/api/paypal/orden', { referencia: RC3 });
await aprobar(o3.j.data.orderId); await ctl({ capturaPendiente: true });
const antes4 = correos().length;
const cap3 = await post('/api/paypal/capturar', { orderId: o3.j.data.orderId });
await ctl({});
ok(cap3.status === 202 && cap3.j.pendiente, 'Respuesta pendiente', cap3.j.error);
ok((await reserva(RC3)).estado === 'pendiente_pago', 'Compra sigue pendiente, sin PIN');
await espera(500);
ok(correos().slice(antes4).some((m) => /^PayPal PENDIENTE/.test(m.subject)), 'Aviso "PayPal PENDIENTE" a ventas');

titulo('11) Tarjeta/cuenta rechazada por PayPal: se puede reintentar, nada confirmado');
const c4 = await comprarBalita(1); const RC4 = c4.j.data.referencia;
const o4 = await post('/api/paypal/orden', { referencia: RC4 });
await aprobar(o4.j.data.orderId); await ctl({ declinar: true });
const cap4 = await post('/api/paypal/capturar', { orderId: o4.j.data.orderId });
await ctl({});
ok(cap4.status === 402 && cap4.j.reintentar, 'Rechazo con opción de reintentar', cap4.j.error);
ok((await reserva(RC4)).estado === 'pendiente_pago', 'Compra sigue pendiente');

titulo('12) Pagó por Zelle (confirmada) y además por PayPal: aviso de pago DOBLE a ventas para devolver');
const r4 = await reserva(RC4);
const conf = await post(`/api/cilindros/${r4.id}/confirmar`, { referenciaZelle: 'Zelle de prueba' }, ADM);
ok(conf.status === 200, 'Confirmada por Zelle (a mano)');
const stockAntes = await stockMadera();
const o4b = await post('/api/paypal/orden', { referencia: RC4 });
ok(o4b.status === 409, 'Ya no deja abrir PayPal para esa compra', o4b.j.error);
// Simula que el cliente tenía PayPal abierto de antes (orden creada antes de pagar por Zelle)
const o4c = (await (await fetch(`${PP}/_ordenes`)).json()).find((o) => o.id === o4.j.data.orderId);
const antes5 = correos().length;
const cap4b = await post('/api/paypal/capturar', { orderId: o4c.id });
await espera(500);
ok(cap4b.status === 200, 'El cliente ve su compra pagada', cap4b.j.data?.referencia);
ok((await stockMadera()) === stockAntes, 'No descuenta inventario otra vez', await stockMadera());
ok(correos().slice(antes5).some((m) => /^PayPal DOBLE/.test(m.subject)), 'Aviso "PayPal DOBLE … devolver" a ventas', correos().slice(antes5).map((m) => m.subject));

titulo('13) Otros productos (triciclo): pedido pendiente → pagado con PayPal');
const c5 = await post('/api/tienda/zelle', { ...datos, items: [{ id: 113, qty: 1 }] });
const PED = c5.j.data?.referencia;
ok(c5.status === 201 && /^Pedido \d+$/.test(PED), 'Pedido creado', PED);
const o5 = await post('/api/paypal/orden', { referencia: PED });
const pu5 = (await (await fetch(`${PP}/_ordenes`)).json()).find((o) => o.id === o5.j.data?.orderId)?.body.purchase_units[0];
ok(pu5?.amount.value === '5350.00', 'Monto a PayPal $5,350.00', pu5?.amount);
await aprobar(o5.j.data.orderId);
const antes6 = correos().length;
const cap5 = await post('/api/paypal/capturar', { orderId: o5.j.data.orderId });
ok(cap5.status === 200 && cap5.j.data.tipo === 'pedido', 'Pagado', cap5.j.data);
const ped = (await db.query(`SELECT estado, notas FROM "Pedido" WHERE id=$1`, [Number(PED.split(' ')[1])])).rows[0];
ok(ped.estado === 'pagado' && /PayPal: captura/.test(ped.notas), 'Pedido en estado pagado con nota de PayPal', ped);
await espera(500);
ok(correos().slice(antes6).some((m) => m.subject.startsWith(`PayPal recibido ${PED}`)), 'Aviso a ventas');

titulo('14) Datos inválidos');
ok((await post('/api/paypal/orden', { referencia: 'RC-999999' })).status === 404, 'Compra que no existe → 404');
ok((await post('/api/paypal/orden', { referencia: 'x' })).status === 400, 'Referencia inválida → 400');
ok((await post('/api/paypal/capturar', { orderId: '../../etc' })).status === 400, 'Orden inválida → 400');

titulo('15) Zelle sigue igual');
ok(c1.j.data.zelle === 'salesleisureexportingllc@gmail.com', 'La compra sigue dando el Zelle de ventas y la referencia RC-', c1.j.data.zelle);

console.log(`\n${fallos ? `${fallos} FALLO(S)` : 'TODO OK'}`);
await db.end();
process.exit(fallos ? 1 : 0);
