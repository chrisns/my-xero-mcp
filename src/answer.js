// The only thing Claude sees: { ok, data } or { ok:false, message }.
const p = $('Prepare').first().json;
const r = ($input.first() || { json: {} }).json;
const out = o => [{ json: o }];
if (p.op === 'fail') return out({ ok: false, message: p.message });
if (r.clear === false) return out({ ok: false, message: r.message, ...(r.existing ? { existing: r.existing } : {}) });
if (r.got === false) return out({ ok: false, message: r.message });

const LIMIT = 60000;
if (p.op === 'open') {
  const f = $('Check the file').first().json;
  if (f.statusCode && f.statusCode < 400 && f.kind !== 'none') {
    const about = { file: f.fileName, type: f.mime, bytes: f.bytes };
    if (f.save) return r.id ? out({ ok: true, data: { ...about, savedToDrive: r.webViewLink || r.id } }) : out({ ok: false, message: 'Read the file from Xero but could not save it to Drive.' + (r.error === 'not set up' ? ' Google Drive is not set up on this server.' : '') });
    const text = String((f.kind === 'pdf' ? r.text : f.text) || '').trim();
    if (!text) return out({ ok: true, data: { ...about, note: 'No readable text: it is an image or a scan. Call again with save_to_drive yes to get a copy.' } });
    return out({ ok: true, data: { ...about, text: text.slice(0, LIMIT), ...(text.length > LIMIT ? { note: 'Cut short.' } : {}) } });
  }
}
const mask = v => '••••' + String(v).slice(-4);
const SECRET = /^(BankAccountNumber|BankAccountDetails|accountNumber|nationalInsuranceNumber)$/;
const isoDate = v => { const m = String(v || '').match(/\/Date\((-?\d+)/); return m ? new Date(Number(m[1])).toISOString().slice(0, 10) : v; };
if (p.op === 'unreconciled') {
  const get = n => { const j = $(n).first().json; return j.statusCode === 200 && j.body && typeof j.body === 'object' ? j.body : null; };
  const [t, pay, mv] = ['Unmatched entries', 'Unmatched payments', 'All transfers'].map(get);
  if (!t || !pay || !mv) return out({ ok: false, message: 'Could not read everything from Xero, so this list would be incomplete. Try again.' });
  const items = [];
  for (const x of t.BankTransactions || []) items.push({ account: (x.BankAccount || {}).Name, date: isoDate(x.Date), kind: /^SPEND/.test(x.Type) ? 'money out' : 'money in', who: (x.Contact || {}).Name, reference: x.Reference, amount: x.Total, currency: x.CurrencyCode, record: 'BankTransactions/' + x.BankTransactionID });
  for (const x of pay.Payments || []) items.push({ account: (x.Account || {}).Name || (x.Account || {}).Code, date: isoDate(x.Date), kind: ({ ACCPAYPAYMENT: 'bill payment', ACCRECPAYMENT: 'invoice payment', APCREDITPAYMENT: 'supplier refund', ARCREDITPAYMENT: 'customer refund', APOVERPAYMENTPAYMENT: 'supplier overpayment refund', AROVERPAYMENTPAYMENT: 'customer overpayment refund', APPREPAYMENTPAYMENT: 'supplier prepayment refund', ARPREPAYMENTPAYMENT: 'customer prepayment refund' })[x.PaymentType] || x.PaymentType, who: ((x.Invoice || {}).Contact || {}).Name, reference: x.Reference || (x.Invoice || {}).InvoiceNumber, amount: x.BankAmount ?? x.Amount, record: 'Payments/' + x.PaymentID });
  for (const x of mv.BankTransfers || []) if (x.FromIsReconciled === false || x.ToIsReconciled === false) items.push({ date: isoDate(x.Date), kind: 'transfer', account: [(x.FromBankAccount || {}).Name, (x.ToBankAccount || {}).Name].join(' to '), amount: x.Amount, record: 'BankTransfers/' + x.BankTransferID });
  items.sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const cut = (t.BankTransactions || []).length >= 500 || (pay.Payments || []).length >= 500;
  return out({ ok: true, data: { count: items.length, items }, note: 'These are records in Xero not yet matched to the bank. Xero does not share the bank lines waiting on its Reconcile screen.' + (cut ? ' Only the oldest 500 of a kind are shown.' : '') });
}

const wrote = !/^(read|open)$/.test(p.op);
if (r.error || !r.statusCode) {
  const why = String((r.error && (r.error.message || r.error.description)) || r.error || 'no answer');
  if (/reconnect|credential|refresh token|invalid_grant/i.test(why)) {
    return out({ ok: false, message: 'The Xero login in n8n needs reconnecting. Ask the user to do that in n8n under Credentials.' });
  }
  return out({ ok: false, message: wrote
    ? 'No clear answer from Xero, so this may or may not have been saved. Read the record back before trying again. (' + why.slice(0, 200) + ')'
    : 'Could not reach Xero: ' + why.slice(0, 200) });
}
let body = r.body;
if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { /* leave as text */ } }

const problems = [];
const collect = v => {
  if (Array.isArray(v)) return v.forEach(collect);
  if (!v || typeof v !== 'object') return;
  for (const [k, x] of Object.entries(v)) {
    if (k === 'ValidationErrors' && Array.isArray(x)) x.forEach(e => problems.push(e.Message));
    else if (/^(invalidFields|modelState|validationErrors|fieldValidationErrors)$/i.test(k)) problems.push(JSON.stringify(x));
    else collect(x);
  }
};
collect(body);
if (r.statusCode >= 400 || (wrote && problems.length)) {
  const b = body && typeof body === 'object' ? body : {};
  // Attaching to a missing record comes back as 400 "A document with id ... could not be found".
  const missing = r.statusCode === 404 || (p.op === 'attach' && /document with id .* could not be found/i.test(JSON.stringify(b)));
  const text = missing ? '' : [...new Set(problems)].join(' ') || (b.problem || {}).detail || (b.problem || {}).title || b.Detail || b.Message || b.Title || b.detail || b.message || b.title || (typeof body === 'string' ? body.slice(0, 300) : '');
  const lead = r.statusCode === 401 || r.statusCode === 403 ? 'The Xero login in n8n does not have permission for this. '
    : missing ? 'Xero has no record at ' + p.path + '. ' + (p.op === 'attach' ? 'The file was fine but was not attached. ' : '')
    : r.statusCode === 429 ? 'Xero is rate limiting. Wait a minute and try again. '
    : r.statusCode >= 500 && wrote ? 'Xero had a fault. Read the record back before trying again. ' : '';
  return out({ ok: false, message: (lead + (text === 'AuthorizationUnsuccessful' ? '' : text)).trim() || 'Xero refused with status ' + r.statusCode });
}

// Xero dates look like /Date(1764547200000+0000)/. Make them readable, and
// drop the *String twins and empty noise that only cost tokens.
const tidy = v => {
  if (typeof v === 'string') {
    const m = v.match(/^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/);
    if (!m) return v;
    const s = new Date(Number(m[1])).toISOString();
    return s.endsWith('T00:00:00.000Z') ? s.slice(0, 10) : s;
  }
  if (Array.isArray(v)) return v.map(tidy);
  if (!v || typeof v !== 'object') return v;
  const o = {};
  for (const [k, x] of Object.entries(v)) {
    if (/^(Date|DueDate|DateUTC|UpdatedDateUTC)String$/.test(k) && v[k.replace('String', '')]) continue;
    if (k === 'HasErrors' && x === false) continue;
    if (Array.isArray(x) && !x.length) continue;
    o[k] = SECRET.test(k) && x ? mask(x) : tidy(x);
  }
  return o;
};
const rows = (list, section) => (list || []).flatMap(x => x.Rows ? rows(x.Rows, x.Title || section)
  : [{ ...(section ? { section } : {}), cells: (x.Cells || []).map(c => c.Value) }]);
if (body && typeof body === 'object' && Array.isArray(body.Reports)) {
  return out({ ok: true, data: body.Reports.map(x => ({ name: x.ReportName, titles: x.ReportTitles, rows: rows(x.Rows) })) });
}
if (p.op === 'attach') {
  const a = ((body || {}).Attachments || [])[0] || body || {};
  return out({ ok: true, data: { attached: a.FileName || a.Name || a.name, to: p.library ? 'the Xero file library' : p.path, bytes: a.ContentLength || a.Size || a.size, ...(p.library ? { FileId: a.Id || a.id } : {}) } });
}
if (body && typeof body === 'object' && !Array.isArray(body)) {
  body = { ...body };
  for (const k of ['Id', 'Status', 'ProviderName', 'DateTimeUTC']) delete body[k];
}
if (wrote && (!body || typeof body === 'object' && !Object.keys(body).length)) return out({ ok: true, data: 'Done.' });
let data = tidy(body);
// Say "none" clearly instead of leaving the list out.
if (p.list && data && !Array.isArray(data) && !Object.values(data).some(Array.isArray)) data = { ...data, [p.list]: [] };
const answer = { ok: true, data };
// Xero does not always send a pagination object, so a full page also counts.
const count = data && typeof data === 'object' ? Math.max(0, ...Object.values(data).filter(Array.isArray).map(a => a.length)) : 0;
const pg = data && data.pagination;
if (p.pageSize && (pg && pg.pageCount ? pg.page < pg.pageCount : count >= p.pageSize)) answer.more = 'There may be more: page=' + (p.page + 1);
return out(answer);
