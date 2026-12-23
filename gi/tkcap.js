// Khối "Lấy TK cấp" trên trang /gi/ (dùng chung API với /renewtuanphim/).
// Chỉ nhận email: máy chủ chưa kiểm được mã đơn TF có thật hay không, nên mã TF chỉ dùng ở /renewtuanphim/.
// Để riêng file này: store.js/base.js không bị đụng tới.
(() => {
  const css = document.createElement('style');
  css.textContent = `#tkc{background:var(--card);border:1px solid var(--line);border-radius:var(--rc);padding:16px;margin:18px 0;display:grid;gap:12px}#tkc h2{font-size:20px}
#tkc form{display:flex;gap:10px;flex-wrap:wrap}#tkc form .in{flex:1 1 220px;width:auto;min-width:0}#tkc .out2{display:grid;gap:12px;border-top:1px solid var(--line);padding-top:12px}
#tkc .kv button{background:var(--card);border-color:var(--edge);color:var(--ink);min-height:36px}#tkc .kv b{margin-left:auto}#tkc .cam{color:var(--bad);font-weight:600}#tkc .otp{font-size:26px;letter-spacing:3px;white-space:nowrap}#tkc ol{margin:0;padding-left:20px}`;
  document.head.append(css);
  const box = document.createElement('section'); box.id = 'tkc';
  box.innerHTML = `<h2>Lấy TK cấp</h2><p class="sm mut">YouTube Premium bị lỗi? Nhập email đã đăng ký để lấy tài khoản dùng ngay. Nhập lại sẽ ra đúng tài khoản đã nhận.</p>
  <form novalidate><input class="in" name="v" required maxlength="120" type="email" inputmode="email" placeholder="Email đã đăng ký" aria-label="Email đã đăng ký" autocomplete="email" autocapitalize="off" spellcheck="false"><button class="btn">Lấy TK cấp</button></form><p class="err" role="alert" hidden></p><div class="out2" hidden></div>`;
  const q = s => box.querySelector(s), out = q('.out2'), err = q('.err'), btn = q('form .btn'); let tick = 0;

  async function totp(secret) {
    const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567', k = []; let n = 0, v = 0;
    for (const c of secret.toUpperCase().replace(/[^A-Z2-7]/g, '')) { v = ((v << 5) | A.indexOf(c)) & 0xffff; n += 5; if (n >= 8) { k.push((v >>> (n - 8)) & 255); n -= 8; } }
    const m = new DataView(new ArrayBuffer(8)); m.setUint32(4, Math.floor(Date.now() / 30000));
    const key = await crypto.subtle.importKey('raw', new Uint8Array(k), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
    const h = new DataView(await crypto.subtle.sign('HMAC', key, m.buffer)), o = h.getUint8(19) & 15;
    return String((h.getUint32(o) & 0x7fffffff) % 1000000).padStart(6, '0');
  }
  async function call(action, body) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 60000);
    try { const r = await fetch(GI_CONFIG.RENEW_API + '?action=' + action, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), signal: c.signal }); return await r.json(); }
    catch { return { message: 'Chưa kết nối được máy chủ. Đợi một phút rồi nhập lại, vẫn ra đúng tài khoản của bạn.' }; }
    finally { clearTimeout(t); }
  }
  function show(w) {
    const s = x => String(x ?? '').trim(), mkp = s(w.mkp) === '---' ? '' : s(w.mkp), fa = s(w.secret2fa);
    const all = [`Mail: ${s(w.email)}`, `Pass: ${s(w.pass)}`, mkp && `Mail khôi phục: ${mkp}`, fa && `2FA: ${fa}\nNote: Hướng dẫn lấy mã 2FA\nTruy cập https://2fa.live/\nNhập chuỗi mã ở trên, bấm Submit -> ra code 6 số`, '⚠️ LƯU Ý: TUYỆT ĐỐI KHÔNG ĐỔI PASS hay bất kỳ thông tin nào của tài khoản!'].filter(Boolean).join('\n');
    out.innerHTML = `<p><b>${w.isReassigned ? 'Tài khoản bạn đã nhận trước đó' : w.replacedExpired ? 'TK cũ hết hạn, đã đổi TK mới' : 'Đã lấy tài khoản'}</b></p>
    <p class="cam">Tuyệt đối không đổi mật khẩu, email khôi phục hoặc bất cứ thông tin gì của tài khoản.</p>
    <div>${kv('Email', s(w.email), 1)}${kv('Mật khẩu', s(w.pass), 1)}${mkp ? kv('Mail khôi phục', mkp, 1) : ''}${fa ? `<div class="kv"><span>Mã 2FA<br><i class="num" style="font-style:normal" data-s></i></span><b class="num otp" data-o>------</b><button type="button" data-copy="" hidden>Chép</button></div>${kv('Khoá 2FA', fa, 1)}` : ''}${s(w.ngayRenew) ? kv('Hạn dùng', s(w.ngayRenew)) : ''}</div>
    <div class="acts"><button class="btn" type="button" data-copy="${esc(all)}">Chép toàn bộ</button></div>
    <details><summary>Cách đăng nhập</summary><ol class="sm"><li>Đăng nhập YouTube bằng email và mật khẩu ở trên.</li>${fa ? '<li>Google hỏi mã 2 bước: nhập mã 2FA 6 số đang hiện.</li>' : ''}${mkp ? '<li>Google hỏi thêm: chọn xác minh bằng email khôi phục, dán mail khôi phục ở trên.</li>' : ''}</ol></details>`;
    out.hidden = false; clearInterval(tick); if (!fa) return;
    const o = out.querySelector('[data-o]'), left = out.querySelector('[data-s]'), cp = o.nextElementSibling;
    const run = async () => { try { const c = await totp(fa); o.textContent = c; cp.dataset.copy = c; cp.hidden = false; left.textContent = `đổi sau ${30 - Math.floor(Date.now() / 1000) % 30}s`; } catch { clearInterval(tick); left.textContent = 'dùng khoá 2FA bên dưới'; } };
    run(); tick = setInterval(run, 1000);
  }
  q('form').onsubmit = async e => {
    e.preventDefault(); if (btn.disabled) return;
    const v = q('.in').value.trim(); err.hidden = true; out.hidden = true; clearInterval(tick);
    const fail = t => { err.textContent = t; err.hidden = false; };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return fail('Nhập đúng email đã đăng ký. Nếu chỉ có mã đơn, nhắn shop để được hỗ trợ.');
    btn.disabled = true; btn.textContent = 'Đang lấy…';
    const r = await call('assignWarrantyAccount', { customerEmail: v, ctvName: 'Khách (godnc.com/gi)' });
    btn.disabled = false; btn.textContent = 'Lấy TK cấp';
    r && r.success ? show(r) : fail((r && r.message) || 'Chưa lấy được tài khoản, thử lại.');
  };
  // store.js vẽ #app sau khi tải xong dữ liệu shop → chờ rồi gắn vào đầu trang
  const app = document.querySelector('#app');
  const put = () => { const m = app.querySelector('main'), a = app.querySelector('.auth'); if (box.isConnected) return; if (m) m.prepend(box); else if (a) a.after(box); };
  new MutationObserver(put).observe(app, { childList: true }); put();
})();
