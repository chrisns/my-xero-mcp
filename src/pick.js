// Whatever the source, end up with one file under binary.data.
const p = $('Prepare').first().json;
const item = $input.first();
const no = message => [{ json: { got: false, message } }];
if (p.source === 'data') {
  const b64 = p.ref.replace(/^[^,]{0,100};base64,/, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return no('The file contents are not valid base64.');
  const types = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', csv: 'text/csv', txt: 'text/plain' };
  const mime = types[p.fileName.split('.').pop().toLowerCase()] || 'application/octet-stream';
  const data = await this.helpers.prepareBinaryData(Buffer.from(b64, 'base64'), p.fileName, mime);
  return [{ json: { got: true, fileName: p.fileName }, binary: { data } }];
}
const where = p.source === 'gmail' ? 'Gmail message' : 'Drive file';
if (item && item.json.error === 'not set up') return no((p.source === 'gmail' ? 'Gmail' : 'Google Drive') + ' is not set up on this server.');
if (!item || item.json.error) return no('Could not fetch that ' + where + '. Check the ID.');
const files = Object.values(item.binary || {});
if (!files.length) return no('That ' + where + ' has no file in it.');
if (p.source === 'drive') {
  const f = files[0];
  return [{ json: { got: true, fileName: p.fileName || f.fileName || 'attachment.pdf' }, binary: { data: f } }];
}
const names = files.map(f => f.fileName || '(unnamed)');
let hits = files;
if (p.fileName) {
  const want = p.fileName.toLowerCase();
  hits = files.filter(f => String(f.fileName).toLowerCase() === want);
  if (!hits.length) hits = files.filter(f => String(f.fileName).toLowerCase().includes(want));
} else if (files.length > 1) {
  hits = files.filter(f => /\.pdf$/i.test(String(f.fileName)));
}
if (hits.length !== 1) return no('Say which file with file_name. The email has: ' + names.join(', '));
return [{ json: { got: true, fileName: hits[0].fileName || 'attachment.pdf' }, binary: { data: hits[0] } }];
