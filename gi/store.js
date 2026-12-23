const slug = decodeURIComponent((/^\/s\/([^/]+)/.exec(location.pathname) || [])[1] || ''); let D = null, timer = 0;
const KEY = 'don:' + (slug || 'nha'), saved = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const keep = o => { try { localStorage.setItem(KEY, JSON.stringify([o, ...saved().filter(x => x.code !== o.code)].slice(0, 30))); } catch {} };
const ST = { waiting: ['Chờ thanh toán', 'w'], processing: ['Đang xử lý', 'w'], done: ['Đã giao', 'g'], rejected: ['Shop từ chối', 'r'], expired: ['Hết hạn', 'r'], cancelled: ['Đã huỷ', 'r'] };
async function load() {
  D = await api('store', { slug });
  if (D.error) { $('#app').innerHTML = `<div class="auth"><h1>${D.error === 'NOT_FOUND' ? 'Shop chưa mở' : 'Đang bận'}</h1><p>${D.error === 'NOT_FOUND' ? 'Kiểm tra lại đường dẫn, hoặc nhắn người gửi link cho bạn.' : msg(D)}</p></div>`; return; }
  const s = D.shop; accent(s.accent); if (!window.API) document.title = s.name;
  const cats = [...new Set(D.products.map(p => p.cat))];
  $('#app').innerHTML = `<header class="top"><div class="wrap"><div><h1>${esc(s.name)}</h1><p>${esc(s.tagline)}</p></div><div class="links">${links(s)}<button type="button" onclick="mine()">Đơn của bạn</button></div></div></header>
  <main class="wrap"><div class="bar"><input class="in" id="q" type="search" placeholder="Tìm sản phẩm" aria-label="Tìm sản phẩm"><select class="in" id="cat" aria-label="Loại sản phẩm"><option value="">Tất cả loại</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></div><div class="cols" id="list"></div>
  <footer>Thanh toán bằng chuyển khoản. Sau khi shop xác nhận tiền, thông tin sản phẩm hiện ngay trong mục Đơn của bạn.</footer></main><dialog id="dlg"></dialog>`;
  $('#q').oninput = $('#cat').onchange = list; $('#dlg').onclose = () => clearTimeout(timer); list();
  const m = /^#don=([A-Z0-9]+)\.([a-f0-9]+)$/.exec(location.hash); if (m) view(m[1], m[2]);
}
const links = s => (s.zalo ? `<a href="https://zalo.me/${esc(s.zalo)}" target="_blank" rel="noopener noreferrer">Zalo</a>` : '') + (s.telegram ? `<a href="https://t.me/${esc(s.telegram)}" target="_blank" rel="noopener noreferrer">Telegram</a>` : '') + (/^https:\/\//.test(s.facebook) ? `<a href="${esc(s.facebook)}" target="_blank" rel="noopener noreferrer">Facebook</a>` : '');
function list() {
  const q = $('#q').value.trim().toLowerCase(), c = $('#cat').value;
  const ps = D.products.filter(p => (!c || p.cat === c) && (!q || (p.name + ' ' + p.items.map(i => i.label).join(' ')).toLowerCase().includes(q)));
  $('#list').innerHTML = ps.map(p => `<section class="prod"><div class="ph">${logo(p)}<h2>${esc(p.name)}</h2></div>${p.items.map(i => { const out = i.stock !== null && i.stock <= 0; return `<div class="row ${out ? 'out' : ''}"><div class="l">${esc(i.label)}<small>${out ? 'Tạm hết hàng' : i.email ? 'Nâng cấp vào email của bạn' : i.instant ? 'Giao ngay khi xác nhận tiền' : 'Shop gửi tài khoản'}</small></div><b class="num">${vnd(i.price)}</b><button class="btn sm" ${out ? 'disabled' : ''} onclick="buy('${i.id}')" aria-label="Mua ${esc(p.name)} ${esc(i.label)}">Mua</button></div>`; }).join('')}</section>`).join('') || '<p class="mut">Không có sản phẩm khớp. Thử từ khác.</p>';
}
const open_ = h => { const d = $('#dlg'); d.innerHTML = `<div class="dlg">${h}</div>`; if (!d.open) d.showModal(); };
function buy(id) {
  const p = D.products.find(p => p.items.some(i => i.id === id)), i = p.items.find(i => i.id === id); let c = ''; try { c = localStorage.getItem('lienhe') || ''; } catch {}
  open_(`<form class="dlg" style="padding:0" id="f"><h2>${esc(p.name)}</h2><p>${esc(i.label)} · <b class="num">${vnd(i.price)}</b></p>${p.desc ? `<p class="sm mut">${esc(p.desc)}</p>` : ''}
  <label>Zalo hoặc Telegram của bạn<input class="in" name="contact" required minlength="5" maxlength="80" value="${esc(c)}" autocomplete="tel"></label>${i.email ? '<label>Email cần nâng cấp<input class="in" name="email" type="email" required maxlength="120" autocomplete="email"></label>' : ''}
  <p class="err" id="e" role="alert" hidden></p><div class="acts"><button class="btn">Đặt đơn và lấy mã QR</button><button class="btn alt" type="button" onclick="$('#dlg').close()">Đóng</button></div></form>`);
  $('#f').onsubmit = async e => { e.preventDefault(); const b = e.submitter || $('#f .btn'); b.disabled = true; const a = Object.fromEntries(new FormData(e.target)); const r = await api('order', { slug, id, ...a }); b.disabled = false; if (r.error) { $('#e').hidden = false; $('#e').textContent = msg(r); return; } try { localStorage.setItem('lienhe', a.contact); } catch {} keep({ code: r.code, key: r.key, t: r.product + ' · ' + r.label }); show(r, r.key); };
}
async function view(code, key) { const r = await api('track', { slug, code, key }); if (r.error) return toast(msg(r)); show(r, key); }
function show(o, key) {
  const s = ST[o.status], tag = `<span class="tag ${s[1]}">${s[0]}</span>`; let h = `<h2>${esc(o.product)}</h2><p>${esc(o.label)} ${tag}</p>`;
  if (o.status === 'waiting') h += `<img class="qr" referrerpolicy="no-referrer" src="${esc(qrUrl(o.bank, o.price, o.code))}" alt="Mã QR chuyển khoản"><div>${kv('Ngân hàng', o.bank.bank)}${kv('Số tài khoản', o.bank.acc, 1)}${kv('Chủ tài khoản', o.bank.holder)}${kv('Số tiền', vnd(o.price))}${kv('Nội dung', o.code, 1)}</div><p class="sm mut">Chuyển đúng số tiền và nội dung. Trang này tự cập nhật khi shop xác nhận.</p>`;
  else if (o.status === 'done') h += `<div>${kv('Tài khoản', o.login, 1)}${kv('Mật khẩu', o.password, 1)}${kv('Hạn dùng', day(o.expires_at))}${kv('Mã đơn', o.code, 1)}</div>`;
  else h += `<p>${{ processing: 'Shop đã nhận tiền và đang xử lý. Trang này tự cập nhật.', rejected: 'Shop không nhận đơn này. Nếu đã chuyển tiền, nhắn shop kèm mã đơn.', expired: 'Đơn quá 24 giờ. Nếu đã chuyển tiền, nhắn shop kèm mã đơn.', cancelled: 'Đơn đã huỷ. Nhắn shop để được hoàn tiền.' }[o.status]}</p>${kv('Mã đơn', o.code, 1)}`;
  open_(h + `<div class="acts"><button class="btn alt" type="button" onclick="$('#dlg').close()">Đóng</button><button class="btn alt" type="button" data-copy="${esc(location.origin + location.pathname + '#don=' + o.code + '.' + key)}">Chép link đơn</button></div>`);
  clearTimeout(timer); if (o.status === 'waiting' || o.status === 'processing') timer = setTimeout(async function f() { if (!$('#dlg').open) return; const r = document.hidden ? o : await api('track', { slug, code: o.code, key }); if (!r.error && r.status !== o.status) return show(r, key); timer = setTimeout(f, 8000); }, 8000);
}
function mine() { const l = saved(); open_(`<h2>Đơn của bạn</h2>${l.map(o => `<div class="kv"><b style="text-align:left">${esc(o.t)}<br><span>${esc(o.code)}</span></b><button type="button" onclick="view('${esc(o.code)}','${esc(o.key)}')">Xem</button></div>`).join('') || '<p>Chưa có đơn nào trên máy này.</p>'}<p class="sm mut">Danh sách lưu trên máy này. Đổi máy thì mở bằng link đơn.</p><div class="acts"><button class="btn alt" type="button" onclick="$('#dlg').close()">Đóng</button></div>`); }
load();
