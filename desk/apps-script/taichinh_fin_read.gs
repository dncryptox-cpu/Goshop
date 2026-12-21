/* Webapp Tài chính Goshop — đọc sheet có khoá, để sheet không phải chia sẻ công khai.
   Dán vào Mã.gs; trong doPost, sau khi parse JSON thêm:  if (data.action === 'fin_read') return finRead_(data);
   Thuộc tính tập lệnh: FIN_KEY = mật khẩu admin Thay Fam (đổi mật khẩu Thay Fam thì đổi cả ở đây). */
function finRead_(data) {
  const out = o => ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
  const key = String(PropertiesService.getScriptProperties().getProperty('FIN_KEY') || '').trim();
  if (!key) return out({ ok: false, code: 'nokey', error: 'chưa cài FIN_KEY' });
  if (String(data.pass || '').trim() !== key) return out({ ok: false, code: 'badkey', error: 'sai mật khẩu' });
  try {
    const ss = SpreadsheetApp.openById('1-EgeNWztGQsY2rmLYp00yKDjgHR5WYoqzzhAkSnvJjc');
    const rows = (tab, cols) => { const sh = ss.getSheetByName(tab); return sh.getRange(1, 1, Math.max(1, sh.getLastRow()), cols).getDisplayValues(); };
    const clean = v => (/^#(ERROR!|VALUE!|REF!|N\/A|NAME\?|NUM!|DIV\/0!|NULL!)$/.test(v) ? '' : v);
    const csv = a => a.map(r => r.map(v => '"' + clean(String(v)).replace(/\r?\n/g, ' ').replace(/"/g, '""') + '"').join(',')).join('\n');
    const body = tab => { const a = rows(tab, 16); return [a[0]].concat(a.slice(1).filter(r => r[0] || r[3])); };
    if (data.what === 'price') return out({ ok: true, csv: csv(rows('PRICE', 5)) });
    if (data.what === 'all') return out({ ok: true, ytb: csv(body('DATA(YTB)')), gcc: csv(body('DATA(GCC)')) });
    if (data.what === 'capcut') {   // ghi chú có mật khẩu khách → chỉ trả lại dấu "ko gh"
      const pick = tab => body(tab).slice(1).filter(r => /capcut/i.test(r[4])).map(r => { const n = /ko gh|không gh/i.test(r.join(' ')); r[15] = n ? 'ko gh' : ''; return r; });
      return out({ ok: true, csv: csv(pick('DATA(GCC)').concat(pick('DATA(YTB)'))) });
    }
    if (data.what === 'find') {
      const code = String(data.code || '');
      if (!/^GS\d{6}-\w{3,10}$/.test(code)) return out({ ok: false, code: 'bad', error: 'mã đơn không hợp lệ' });
      const a = body('DATA(YTB)').slice(1).filter(r => r[15].indexOf(code) > -1);
      return out({ ok: true, csv: csv([['Phân loại', 'Cost', 'Price']].concat(a.map(r => [r[2], r[9], r[11]]))) });
    }
    return out({ ok: false, code: 'bad', error: 'lệnh lạ' });
  } catch (e) { return out({ ok: false, code: 'err', error: String(e.message || e) }); }
}
