// PayPal simulado (API + Web SDK v6 falso) y buzón SMTP falso para pruebas locales.
// Uso: node scripts/pruebas/paypal-simulado.mjs (puertos 4010 PayPal y 2525 SMTP) y arrancar el sitio con
// PAYPAL_CLIENT_ID=cliente-prueba PAYPAL_CLIENT_SECRET=secreto-prueba PAYPAL_API_URL=http://127.0.0.1:4010
// PAYPAL_SDK_URL=http://127.0.0.1:4010/sdk.js SMTP_HOST=127.0.0.1 SMTP_PORT=2525 SMTP_USER=x SMTP_PASS=y
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';

const MAILS = process.env.CORREOS_JSON || '/tmp/correos-prueba.json';
fs.writeFileSync(MAILS, '[]');
const ordenes = new Map();
let n = 0;
// Controles para las pruebas: POST /_ctl {montoFalso, capturaPendiente, declinar}
let ctl = {};

const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
const leer = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)); });

const SDK = `
(function(){
  class PB extends HTMLElement { connectedCallback(){ this.innerHTML='<div style="background:#ffc439;border-radius:6px;height:48px;display:flex;align-items:center;justify-content:center;font:bold 18px Arial;color:#003087;cursor:pointer">Pagar con <i style="margin-left:6px">PayPal</i></div>'; } }
  if(!customElements.get('paypal-button')) customElements.define('paypal-button', PB);
  window.paypal = { createInstance: async (o) => { window.__ppInit = o; return {
    findEligibleMethods: async () => ({ isEligible: (m) => m === 'paypal' }),
    createPayPalOneTimePaymentSession: (opts) => ({ start: async (_p, promesa) => {
      let r; try { r = await promesa; } catch(e) { opts.onError && opts.onError(e); return; }
      const modo = window.__ppModo || 'aprobar';
      if (modo === 'cancelar') { opts.onCancel({ orderId: r.orderId }); return; }
      await fetch('http://127.0.0.1:4010/_aprobar/' + r.orderId, { method: 'POST' });
      await opts.onApprove({ orderId: r.orderId });
    } })
  }; } };
})();`;

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': '*' }); return res.end(); }
  if (url.pathname === '/sdk.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(SDK); }
  if (url.pathname === '/_ctl') { ctl = JSON.parse((await leer(req)) || '{}'); return json(res, 200, ctl); }
  if (url.pathname === '/_ordenes') return json(res, 200, [...ordenes.values()]);
  if (url.pathname === '/v1/oauth2/token') {
    const auth = Buffer.from((req.headers.authorization || '').replace('Basic ', ''), 'base64').toString();
    if (auth !== 'cliente-prueba:secreto-prueba') return json(res, 401, { error: 'invalid_client' });
    return json(res, 200, { access_token: 'tok-' + Date.now(), expires_in: 32400 });
  }
  let m;
  if ((m = url.pathname.match(/^\/_aprobar\/(\w+)$/))) { const o = ordenes.get(m[1]); if (o) { o.aprobada = true; o.status = 'APPROVED'; } return json(res, 200, {}); }
  if (!String(req.headers.authorization || '').startsWith('Bearer tok-')) return json(res, 401, { name: 'AUTHENTICATION_FAILURE' });
  if (req.method === 'POST' && url.pathname === '/v2/checkout/orders') {
    const body = JSON.parse(await leer(req));
    const id = 'ORD' + String(++n).padStart(6, '0') + 'TEST';
    const o = { id, status: 'CREATED', body, aprobada: false };
    ordenes.set(id, o);
    return json(res, 201, { id, status: 'CREATED' });
  }
  const vista = (o) => {
    const u = o.body.purchase_units[0];
    const valor = ctl.montoFalso || u.amount.value;
    return {
      id: o.id, status: o.status,
      payer: { name: { given_name: 'Ana', surname: 'Prueba' }, email_address: 'comprador@ejemplo.com' },
      purchase_units: [{ reference_id: u.reference_id, custom_id: u.custom_id, amount: u.amount,
        payments: o.captura ? { captures: [{ id: o.captura, status: o.estadoCaptura, amount: { currency_code: 'USD', value: valor } }] } : undefined }],
    };
  };
  if ((m = url.pathname.match(/^\/v2\/checkout\/orders\/(\w+)\/capture$/)) && req.method === 'POST') {
    const o = ordenes.get(m[1]);
    if (!o) return json(res, 404, { name: 'RESOURCE_NOT_FOUND' });
    if (o.captura) return json(res, 422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'ORDER_ALREADY_CAPTURED' }] });
    if (!o.aprobada) return json(res, 422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'ORDER_NOT_APPROVED' }] });
    if (ctl.declinar) return json(res, 422, { name: 'UNPROCESSABLE_ENTITY', details: [{ issue: 'INSTRUMENT_DECLINED' }] });
    o.captura = 'CAP' + o.id.slice(3);
    o.estadoCaptura = ctl.capturaPendiente ? 'PENDING' : 'COMPLETED';
    o.status = 'COMPLETED';
    return json(res, 201, vista(o));
  }
  if ((m = url.pathname.match(/^\/v2\/checkout\/orders\/(\w+)$/))) {
    const o = ordenes.get(m[1]);
    return o ? json(res, 200, vista(o)) : json(res, 404, { name: 'RESOURCE_NOT_FOUND' });
  }
  json(res, 404, { name: 'NOT_FOUND' });
}).listen(4010, '127.0.0.1');

const dec = (t) => t.replace(/=\?UTF-8\?Q\?(.*?)\?=\s*/gi, (_, q) => Buffer.from(q.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, '%$1').split('%').map((x, i) => i ? x : x).join('%'), 'latin1') && decodeURIComponent(q.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, '%$1').replace(/%(?![0-9A-F]{2})/gi, '%25')));
// Buzón SMTP mínimo (sin TLS)
net.createServer((s) => {
  let datos = false, buf = '', msg = { to: [] };
  s.write('220 mock\r\n');
  s.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\r\n')) >= 0) {
      const l = buf.slice(0, i); buf = buf.slice(i + 2);
      if (datos) {
        if (l === '.') {
          datos = false;
          const raw = msg.raw.join('\n');
          const subj = (raw.match(/^Subject: (.*(?:\n[ \t].*)*)/m) || [])[1] || '';
          const all = JSON.parse(fs.readFileSync(MAILS));
          all.push({ to: msg.to, subject: dec(subj.replace(/\n[ \t]/g, '')), raw });
          fs.writeFileSync(MAILS, JSON.stringify(all, null, 1));
          msg = { to: [] };
          s.write('250 ok\r\n');
        } else msg.raw.push(l);
        continue;
      }
      const c = l.toUpperCase();
      if (c.startsWith('EHLO')) s.write('250-mock\r\n250 AUTH PLAIN LOGIN\r\n');
      else if (c.startsWith('AUTH')) s.write('235 ok\r\n');
      else if (c.startsWith('RCPT')) { msg.to.push(l.slice(8)); s.write('250 ok\r\n'); }
      else if (c === 'DATA') { datos = true; msg.raw = []; s.write('354 go\r\n'); }
      else if (c === 'QUIT') { s.write('221 bye\r\n'); s.end(); }
      else s.write('250 ok\r\n');
    }
  });
}).listen(2525, '127.0.0.1');
console.log('mock listo');
