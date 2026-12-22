// Turns whatever Claude sent into one plan. Never throws: a bad request becomes
// a plain answer Claude can act on. The host always comes from ROUTES.
const ROUTES = /*ROUTES*/{};
const i = $input.first().json;
const fail = message => [{ json: { op: 'fail', ok: false, message } }];
const asObject = v => (v === undefined || v === null || v === '') ? {} : typeof v === 'string' ? JSON.parse(v) : v;
const PAGED = /^(Invoices|Contacts|BankTransactions|Payments|CreditNotes|ManualJournals|Prepayments|Overpayments|PurchaseOrders|Quotes)$/;
const HOST = 'https://api.xero.com/';

// Finds the API and the endpoint, whatever the letter case. The name of the API
// ("payroll/Settings") is only needed where two APIs share a word.
function resolve(text) {
  let raw = String(text || '').trim().replace(/^https:\/\/api\.xero\.com\//i, '').replace(/^\/+/, '');
  let only = '';
  for (const [name, a] of Object.entries(ROUTES)) if (raw.toLowerCase().startsWith(a.base + '/')) { only = name; raw = raw.slice(a.base.length + 1); }
  const at = raw.indexOf('?');
  const qs = at < 0 ? '' : raw.slice(at + 1);
  let segs;
  try { segs = (at < 0 ? raw : raw.slice(0, at)).split('/').filter(Boolean).map(decodeURIComponent); } catch (e) { return { bad: 'The path is not valid.' }; }
  if (!segs.length) return { bad: 'Say what to use, such as Invoices.' };
  if (segs.some(s => /^\.+$|[\/\\\x00-\x1f]/.test(s))) return { bad: 'The path is not valid.' };
  const tries = only ? [[only, segs]] : [
    ...(ROUTES[segs[0].toLowerCase()] && segs.length > 1 ? [[segs[0].toLowerCase(), segs.slice(1)]] : []),
    ...Object.keys(ROUTES).map(n => [n, segs])];
  for (const [name, s] of tries) {
    let best = null;
    for (const [key, methods] of Object.entries(ROUTES[name].r)) {
      const k = key.split('/');
      if (k.length !== s.length || !k.every((x, n) => x === '*' || x.toLowerCase() === s[n].toLowerCase())) continue;
      const stars = k.filter(x => x === '*').length;
      if (!best || stars < best.stars) best = { key, k, stars, methods: methods.split(' ') };
    }
    if (best) {
      const path = best.k.map((x, n) => x === '*' ? encodeURIComponent(s[n]) : x).join('/');
      return { api: name, key: best.key, methods: best.methods, path, segs: s, url: HOST + ROUTES[name].base + '/' + path, qs };
    }
  }
  const near = [...new Set(Object.values(ROUTES).flatMap(a => Object.keys(a.r)).filter(k => k.toLowerCase().startsWith(segs[0].toLowerCase())))].slice(0, 12);
  return { bad: 'Xero has no endpoint called ' + segs.join('/') + '.' + (near.length ? ' Did you mean: ' + near.join(', ').replace(/\*/g, '{ID}') + '?' : '') };
}

if (i.op === 'unreconciled') return [{ json: { op: 'unreconciled', path: 'unreconciled' } }];
const r = resolve(i.path);
if (r.bad) return fail(r.bad);
const plan = { path: r.path, api: r.api, key: r.key, url: r.url };
const top = r.key.split('/')[0];
const isFile = r.api === 'files' && r.key === 'Files/*';

if (i.op === 'open') {
  if (/^(Invoices|CreditNotes|PurchaseOrders|Quotes)\/\*$/.test(r.key)) {
    // The spec's /pdf address is not real: Xero answers the normal address, asked for as a PDF.
    plan.accept = 'application/pdf';
  }
  else if (isFile) plan.url += '/Content';
  else if (!/\/Content$|\/Attachments\/\*$/.test(r.key)) return fail('That is not a file. Use Invoices/{ID} for its PDF, {record}/{ID}/Attachments/{AttachmentID}, or Files/{FileID}.');
  return [{ json: { op: 'open', accept: '*/*', ...plan, save: /^(yes|true)$/i.test(String(i.save_to_drive || '')),
    fileName: /\/Attachments\/\*$/.test(r.key) && /\.\w{2,5}$/.test(r.segs[3]) ? r.segs[3] : isFile || /Content$/.test(r.key) ? '' : r.segs[0] + '-' + r.segs[1] + (plan.accept ? '.pdf' : '') } }];
}

if (i.op === 'attach') {
  const library = r.api === 'files' && (r.key === 'Files' || isFile);
  const route = library ? null : ROUTES[r.api].r[r.key + '/Attachments/*'];
  if (!library && !(route && /POST/.test(route))) return fail('attach_to must be a record and its ID, such as Invoices/{InvoiceID}, or Files for the Xero file library.');
  if (!library && !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(r.segs[1])) return fail('attach_to needs the record ID, not its number. Use xero_read to find it.');
  const m = String(i.file || '').trim().match(/^(gmail|drive|data):([\s\S]+)$/i);
  if (!m) return fail('file must start with gmail:, drive: or data:.');
  const source = m[1].toLowerCase(), ref = m[2].trim();
  const fileName = String(i.file_name || '').trim().replace(/^auto$/i, '');
  if (source === 'data' && !fileName) return fail('file_name is needed when sending file contents.');
  if (source !== 'data' && !/^[A-Za-z0-9_-]+$/.test(ref)) return fail('That ' + source + ' ID does not look right.');
  return [{ json: { op: 'attach', ...plan, library, source, ref, fileName } }];
}

let query, body;
try { query = { ...asObject(i.query) }; body = asObject(i.body); } catch (e) { return fail('query and body must be JSON.'); }
for (const pair of r.qs.split('&').filter(Boolean)) {
  const at = pair.indexOf('=');
  const clean = s => decodeURIComponent(s.replace(/\+/g, ' '));
  try { query[clean(at < 0 ? pair : pair.slice(0, at))] = at < 0 ? '' : clean(pair.slice(at + 1)); } catch (e) { return fail('The query string in the path is not valid.'); }
}
for (const k of Object.keys(query)) if (query[k] === '' || query[k] === null) delete query[k];

if (i.op === 'read') {
  if (!r.methods.includes('GET')) return fail('That can be written to but not read.');
  if (/\/(pdf|Content)$|\/Attachments\/\*$/.test(r.key)) return fail('That is a file. Use xero_open_file.');
  if (r.api === 'accounting' && PAGED.test(r.key)) { query.page = query.page || 1; query.pageSize = query.pageSize || 20; }
  return [{ json: { op: 'read', ...plan, list: r.api === 'accounting' && !r.key.includes('/') ? r.key : '', query: JSON.stringify(query), page: Number(query.page) || 0, pageSize: Number(query.pageSize) || 0 } }];
}

if (i.op === 'delete') {
  if (!r.methods.includes('DELETE')) return fail('Xero cannot delete that directly. For invoices, bills, credit notes, payments, bank transactions and the like, use xero_write to set Status to VOIDED or DELETED. Contacts and accounts can be set to ARCHIVED.');
  return [{ json: { op: 'delete', ...plan } }];
}
if (i.op !== 'write') return fail('Unknown operation.');
if (/\/Attachments\/\*$/.test(r.key) || r.api === 'files' && r.key === 'Files') return fail('Use xero_attach to upload a file.');
const can = r.methods.filter(m => /POST|PUT|PATCH/.test(m));
if (!can.length) return fail(r.methods.includes('DELETE') ? 'That can only be deleted, with xero_delete.' : 'Xero only allows reading that.');
const action = /\/(Email|Approve|RevertToDraft)$/.test(r.key);
if (!action && !Object.keys(body).length) return fail('There is nothing to write: body is empty.');
if (JSON.stringify(body).includes('••••')) return fail('Part of this is a hidden number (••••). Leave that field out, or ask the user for the full value.');

// Accounting: POST makes or changes. Elsewhere: POST makes, PUT changes.
let method = can[0];
if (can.length > 1) {
  const bulkPayments = r.key === 'Payments' && (Array.isArray(body) || body.Payments);
  if (r.api === 'accounting') method = bulkPayments ? 'PUT' : 'POST';
  else if (can.includes('PATCH') && Object.keys(body).join() === 'status') method = 'PATCH';
  else method = r.key.endsWith('*') ? 'PUT' : 'POST';
}

// Bills created without an ID get checked for a twin first. Xero otherwise
// either duplicates the bill or quietly overwrites the old one.
const list = Array.isArray(body) ? body : Array.isArray(body.Invoices) ? body.Invoices : [body];
const newBills = r.api === 'accounting' && r.key === 'Invoices'
  ? list.filter(b => b && b.Type === 'ACCPAY' && !b.InvoiceID && b.InvoiceNumber)
      .map(b => ({ number: String(b.InvoiceNumber), contactId: (b.Contact || {}).ContactID || '', contact: (b.Contact || {}).Name || '' }))
  : [];
const seen = new Set();
for (const b of newBills) {
  if (b.number.includes('"')) return fail('A bill number cannot contain a double quote.');
  const key = [b.number, b.contactId || b.contact].join('|').toLowerCase();
  if (seen.has(key)) return fail('Bill ' + b.number + ' is in this request twice. Nothing was written.');
  seen.add(key);
}
return [{ json: { op: 'write', ...plan, method, query: JSON.stringify(query), body: JSON.stringify(body), newBills, guard: newBills.length > 0,
  where: 'Type=="ACCPAY" AND (' + newBills.map(b => 'InvoiceNumber=="' + b.number + '"').join(' OR ') + ')' } }];
