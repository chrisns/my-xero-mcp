// Is any of these bills already in Xero? If the check itself fails, nothing is written.
const p = $('Prepare').first().json;
const r = $input.first().json;
if (r.statusCode !== 200 || !r.body || !Array.isArray(r.body.Invoices)) {
  return [{ json: { clear: false, message: 'Could not check for an existing bill, so nothing was written. Try again.' } }];
}
const same = (a, b) => String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
const hits = r.body.Invoices.filter(x => !/^(DELETED|VOIDED)$/.test(x.Status) && p.newBills.some(b => {
  if (!same(b.number, x.InvoiceNumber)) return false;
  const c = x.Contact || {};
  if (b.contactId && c.ContactID) return same(b.contactId, c.ContactID);
  if (b.contact && c.Name) return same(b.contact, c.Name);
  return true;
}));
if (!hits.length) return [{ json: { clear: true } }];
return [{ json: { clear: false,
  message: 'Already in Xero, so nothing was written. To change the existing bill, write to Invoices/{InvoiceID}.',
  existing: hits.map(x => ({ InvoiceID: x.InvoiceID, InvoiceNumber: x.InvoiceNumber, Contact: (x.Contact || {}).Name, Status: x.Status, Total: x.Total })) } }];
