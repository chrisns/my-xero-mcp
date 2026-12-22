// Works out what came back and whether Claude can read it.
const p = $('Prepare').first().json;
const item = $input.first();
const r = item.json;
const bin = (item.binary || {}).data;
if (r.error || !(r.statusCode < 400) || !bin) return [{ json: { statusCode: r.statusCode || 0, error: r.error, kind: 'none', save: false } }];
const h = r.headers || {};
const named = String(h['content-disposition'] || '').match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i);
let fileName = p.fileName || (named ? named[1] : '') || bin.fileName || 'xero-file';
const mime = String(h['content-type'] || bin.mimeType || '').split(';')[0].toLowerCase();
const buf = await this.helpers.getBinaryDataBuffer(0, 'data');
const pdf = buf.subarray(0, 5).toString('latin1') === '%PDF-';
if (pdf && !/\.pdf$/i.test(fileName)) fileName += '.pdf';
const kind = pdf ? 'pdf' : /^text\/|json|xml|csv/.test(mime) || /\.(csv|txt|json|xml|eml)$/i.test(fileName) ? 'text' : 'other';
return [{ json: { statusCode: r.statusCode, kind, save: p.save === true, fileName, mime, bytes: buf.length, ...(kind === 'text' ? { text: buf.toString('utf8') } : {}) },
  binary: { data: { ...bin, fileName } } }];
