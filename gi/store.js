const slug = decodeURIComponent((/^\/s\/([^/]+)/.exec(location.pathname) || [])[1] || ''), PV = new URLSearchParams(location.search).has('xem') && parent !== window; let D = null, timer = 0;
const KEY = 'don:' + (slug || 'nha'), saved = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const keep = o => { try { localStorage.setItem(KEY, JSON.stringify([o, ...saved().filter(x => x.code !== o.code)].slice(0, 30))); } catch {} };
const ST = { waiting: ['Chờ thanh toán', 'w'], processing: ['Đang xử lý', 'w'], done: ['Đã giao', 'g'], rejected: ['Shop từ chối', 'r'], expired: ['Hết hạn', 'r'], cancelled: ['Đã huỷ', 'r'] };
const DEF = { bg: '#F4F7F5', layout: 'list', head: 'mau', font: 'Be Vietnam Pro', round: '8', btn: 'day', align: 'trai', icons: true, blocks: ['pin', 'list', 'steps', 'policy', 'faq'] };
async function load() {
  if (PV) { addEventListener('message', e => { if (e.origin === location.origin && e.source === parent && e.data && e.data.shop) { D = e.data; const y = scrollY; draw(); scrollTo(0, y); } }); parent.postMessage('san-sang', location.origin); return; }
  D = await api('store', { slug });
  if (D.error) { $('#app').innerHTML = `<div class="auth"><h1>${D.error === 'NOT_FOUND' ? 'Shop chưa mở' : 'Đang bận'}</h1><p>${D.error === 'NOT_FOUND' ? 'Kiểm tra lại đường dẫn, hoặc nhắn người gửi link cho bạn.' : msg(D)}</p></div>`; return; }
  if (!window.API) document.title = D.shop.name; draw();
  const m = /^#don=([A-Z0-9]+)\.([a-f0-9]+)$/.exec(location.hash); if (m) view(m[1], m[2]);
  try { const k = 'xem:' + KEY, t = new Date().toDateString(); if (localStorage.getItem(k) !== t) { localStorage.setItem(k, t); api('hit', { slug }); } } catch {}
}
const G = () => ({ ...DEF, ...(D.shop.design || {}) }), img = k => { const v = (D.shop.img || {})[k]; return !v ? '' : /^data:image\//.test(v) ? v : `/img/${encodeURIComponent(slug || D.shop.slug)}/${k}?v=${encodeURIComponent(v)}`; };
function draw() {
  const s = D.shop, g = G(), c = s.content || {}, de = document.documentElement; theme(de, s.accent, g.bg); de.style.setProperty('--r', g.round === '18' ? '99px' : g.round + 'px'); de.style.setProperty('--rc', g.round === '0' ? '0px' : g.round === '8' ? '12px' : '22px');
  if (g.font !== 'Be Vietnam Pro') { let l = $('#fnt'); if (!l) { l = document.createElement('link'); l.id = 'fnt'; l.rel = 'stylesheet'; document.head.append(l); } const h = 'https://fonts.googleapis.com/css2?family=' + g.font.replace(/ /g, '+') + ':wght@400;600;700&display=swap'; if (l.href !== h) l.href = h; }
  document.body.style.fontFamily = `'${g.font}',${/Lora|Playfair/.test(g.font) ? 'serif' : 'system-ui,sans-serif'}`; document.body.className = g.btn === 'vien' ? 'vien' : '';
  const ban = img('banner'), lg = img('logo'), cats = [...new Set(D.products.map(p => p.cat))], pins = D.products.flatMap(p => p.items.filter(i => i.pin).map(i => ({ p, i })));
  const B = { pin: () => pins.length ? `<section class="sec"><h2>Nổi bật</h2><div class="pins">${pins.map(({ p, i }) => `<div class="pin"><div class="ph" style="padding:0">${ic(p)}<h3>${esc(p.name)}</h3></div><p>${esc(i.label)}</p>${i.note ? `<p class="sm mut">${esc(i.note)}</p>` : ''}<div class="h" style="display:flex;justify-content:space-between;align-items:center;gap:8px"><b class="num">${vnd(i.price)}</b>${buyBtn(p, i)}</div></div>`).join('')}</div></section>` : '',
    list: () => `<section><div class="bar"><input class="in" id="q" type="search" placeholder="Tìm sản phẩm" aria-label="Tìm sản phẩm"><select class="in" id="cat" aria-label="Loại sản phẩm"><option value="">Tất cả loại</option>${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></div><div id="list"></div></section>`,
    steps: () => txt('Cách mua', c.steps), policy: () => txt('Bảo hành và chính sách', c.policy), faq: () => (c.faq || []).length ? `<section class="sec"><h2>Câu hỏi thường gặp</h2>${c.faq.map(f => `<details><summary>${esc(f.q)}</summary><p class="pre">${esc(f.a)}</p></details>`).join('')}</section>` : '' };
  const head = g.head === 'anh' && !ban ? 'mau' : g.head;
  $('#app').innerHTML = `${c.notice ? `<div class="note">${esc(c.notice)}</div>` : ''}<header class="top ${head} ${g.align}"><div class="wrap"><div class="brand">${lg ? `<img src="${esc(lg)}" alt="">` : ''}<div><h1>${esc(s.name)}</h1><p>${esc(s.tagline)}</p></div></div><div class="links">${links(s)}<button type="button" onclick="mine()">Đơn của bạn</button></div></div></header>
  <main class="wrap">${g.blocks.map(b => B[b] ? B[b]() : '').join('')}<footer class="pre">${esc(c.footer || 'Thanh toán bằng chuyển khoản. Sau khi shop xác nhận tiền, thông tin sản phẩm hiện ngay trong mục Đơn của bạn.')}</footer></main>${s.zalo && !window.API ? `<a class="fab" href="https://zalo.me/${esc(s.zalo)}" target="_blank" rel="noopener noreferrer">Nhắn shop</a>` : ''}<dialog id="dlg"></dialog>`;
  if (head === 'anh') $('.top').style.setProperty('--ban', `url("${ban}")`);
  $('#q').oninput = $('#cat').onchange = list; $('#dlg').onclose = () => clearTimeout(timer); list();
}
const txt = (h, t) => t ? `<section class="sec"><h2>${h}</h2><p class="pre">${esc(t)}</p></section>` : '', ic = p => G().icons ? logo(p) : '';
const links = s => (s.zalo ? `<a href="https://zalo.me/${esc(s.zalo)}" target="_blank" rel="noopener noreferrer">Zalo</a>` : '') + (s.telegram ? `<a href="https://t.me/${esc(s.telegram)}" target="_blank" rel="noopener noreferrer">Telegram</a>` : '') + (/^https:\/\//.test(s.facebook) ? `<a href="${esc(s.facebook)}" target="_blank" rel="noopener noreferrer">Facebook</a>` : '');
const isOut = i => i.stock !== null && i.stock <= 0, sub = i => isOut(i) ? 'Tạm hết hàng' : i.note ? esc(i.note) : i.email ? 'Nâng cấp vào email của bạn' : i.instant ? 'Giao ngay khi xác nhận tiền' : 'Shop gửi tài khoản';
const buyBtn = (p, i) => `<button class="btn sm" ${isOut(i) ? 'disabled' : ''} onclick="buy('${i.id}')" aria-label="Mua ${esc(p.name)} ${esc(i.label)}">Mua</button>`;
const row = (p, i) => `<div class="row ${isOut(i) ? 'out' : ''}"><div class="l">${esc(i.label)}<small>${sub(i)}</small></div><b class="num">${vnd(i.price)}</b>${buyBtn(p, i)}</div>`;
function list() {
  const q = $('#q').value.trim().toLowerCase(), c = $('#cat').value, L = G().layout;
  const ps = D.products.filter(p => (!c || p.cat === c) && (!q || (p.name + ' ' + p.items.map(i => i.label).join(' ')).toLowerCase().includes(q)));
  $('#list').innerHTML = !ps.length ? '<p class="mut">Không có sản phẩm khớp. Thử từ khác.</p>'
    : L === 'cards' ? `<div class="grid">${ps.map(p => { const lo = Math.min(...p.items.map(i => i.price)); return `<button type="button" class="tile" onclick="pick(${D.products.indexOf(p)})"><div style="display:grid;gap:10px">${ic(p)}<h3>${esc(p.name)}</h3><span class="sm mut">${p.items.length} gói${p.items.every(isOut) ? ', tạm hết hàng' : ''}</span></div><b class="num">${p.items.length > 1 ? 'Từ ' : ''}${vnd(lo)}</b></button>`; }).join('')}</div>`
    : L === 'menu' ? `<div class="menu">${ps.map(p => `<h3>${ic(p)}${esc(p.name)}</h3>${p.items.map(i => row(p, i)).join('')}`).join('')}</div>`
    : `<div class="cols">${ps.map(p => `<section class="prod"><div class="ph">${ic(p)}<h2>${esc(p.name)}</h2></div>${p.items.map(i => row(p, i)).join('')}</section>`).join('')}</div>`;
}
const open_ = h => { const d = $('#dlg'); d.innerHTML = `<div class="dlg">${h}</div>`; if (!d.open) d.showModal(); };
function pick(n) { const p = D.products[n]; open_(`<h2>${esc(p.name)}</h2><div>${p.items.map(i => row(p, i)).join('')}</div><div class="acts"><button class="btn alt" type="button" onclick="$('#dlg').close()">Đóng</button></div>`); }
function buy(id) {
  const p = D.products.find(p => p.items.some(i => i.id === id)), i = p.items.find(i => i.id === id); let c = ''; try { c = localStorage.getItem('lienhe') || ''; } catch {}
  open_(`<form class="dlg" style="padding:0" id="f"><h2>${esc(p.name)}</h2><p>${esc(i.label)} · <b class="num" id="gia">${vnd(i.price)}</b></p>${i.note || p.desc ? `<p class="sm mut">${esc(i.note || p.desc)}</p>` : ''}
  <label>Zalo hoặc Telegram của bạn<input class="in" name="contact" required minlength="5" maxlength="80" value="${esc(c)}" autocomplete="tel"></label>${i.email ? '<label>Email cần nâng cấp<input class="in" name="email" type="email" required maxlength="120" autocomplete="email"></label>' : ''}
  ${D.shop.coupons ? '<label>Mã giảm giá, nếu có<span style="display:flex;gap:8px"><input class="in" name="coupon" maxlength="16" autocapitalize="characters" autocomplete="off"><button class="btn alt" type="button" id="cp">Dùng</button></span></label>' : ''}
  <p class="err" id="e" role="alert" hidden></p><div class="acts"><button class="btn">Đặt đơn và lấy mã QR</button><button class="btn alt" type="button" onclick="$('#dlg').close()">Đóng</button></div></form>`);
  const err = r => { $('#e').hidden = false; $('#e').textContent = msg(r); };
  if ($('#cp')) $('#cp').onclick = async () => { if (PV) return toast('Đây là bản xem trước'); const r = await api('coupon', { slug, id, code: $('[name=coupon]').value }); if (r.error) { $('#gia').textContent = vnd(i.price); return err(r); } $('#e').hidden = true; $('#gia').textContent = vnd(r.price); toast('Đã áp dụng mã'); };
  $('#f').onsubmit = async e => { e.preventDefault(); if (PV) return toast('Đây là bản xem trước'); const b = $('#f .acts .btn'); b.disabled = true; const a = Object.fromEntries(new FormData(e.target)); const r = await api('order', { slug, id, ...a }); b.disabled = false; if (r.error) return err(r); try { localStorage.setItem('lienhe', a.contact); } catch {} keep({ code: r.code, key: r.key, t: r.product + ' · ' + r.label }); show(r, r.key); };
}
async function view(code, key) { const r = await api('track', { slug, code, key }); if (r.error) return toast(msg(r)); show(r, key); }
function show(o, key) {
  const s = ST[o.status], x = o.issue; let h = `<h2>${esc(o.product)}</h2><p>${esc(o.label)} <span class="tag ${s[1]}">${s[0]}</span></p>`;
  if (o.status === 'waiting') h += `<img class="qr" referrerpolicy="no-referrer" src="${esc(qrUrl(o.bank, o.price, o.code))}" alt="Mã QR chuyển khoản"><div>${kv('Ngân hàng', o.bank.bank)}${kv('Số tài khoản', o.bank.acc, 1)}${kv('Chủ tài khoản', o.bank.holder)}${o.off ? kv('Đã giảm', vnd(o.off)) : ''}${kv('Số tiền', vnd(o.price))}${kv('Nội dung', o.code, 1)}</div><p class="sm mut">Chuyển đúng số tiền và nội dung. Trang này tự cập nhật khi shop xác nhận.</p>`;
  else if (o.status === 'done') h += `<div>${kv('Tài khoản', o.login, 1)}${kv('Mật khẩu', o.password, 1)}${kv('Hạn dùng', day(o.expires_at))}${kv('Mã đơn', o.code, 1)}</div>${x && x.status !== 'done' ? '<p>Shop đã nhận báo lỗi và đang xử lý.</p>' : (x && x.reply ? `<p>Shop trả lời: <b>${esc(x.reply)}</b></p>` : '') + `<form id="bl" style="display:grid;gap:8px"><label>Gặp lỗi? Mô tả cho shop<textarea class="in" name="text" maxlength="500" required minlength="5" style="min-height:64px"></textarea></label><button class="btn alt">Gửi báo lỗi</button></form>`}`;
  else h += `<p>${{ processing: 'Shop đã nhận tiền và đang xử lý. Trang này tự cập nhật.', rejected: 'Shop không nhận đơn này. Nếu đã chuyển tiền, nhắn shop kèm mã đơn.', expired: 'Đơn quá 24 giờ. Nếu đã chuyển tiền, nhắn shop kèm mã đơn.', cancelled: 'Đơn đã huỷ. Nhắn shop để được hoàn tiền.' }[o.status]}</p>${kv('Mã đơn', o.code, 1)}`;
  open_(h + `<div class="acts"><button class="btn alt" type="button" onclick="$('#dlg').close()">Đóng</button><button class="btn alt" type="button" data-copy="${esc(location.origin + location.pathname + '#don=' + o.code + '.' + key)}">Chép link đơn</button></div>`);
  if ($('#bl')) $('#bl').onsubmit = async e => { e.preventDefault(); const r = await api('report', { slug, code: o.code, key, text: e.target.text.value }); if (r.error) return toast(msg(r)); toast('Đã gửi cho shop'); view(o.code, key); };
  clearTimeout(timer); if (o.status === 'waiting' || o.status === 'processing') timer = setTimeout(async function f() { if (!$('#dlg').open) return; const r = document.hidden ? o : await api('track', { slug, code: o.code, key }); if (!r.error && r.status !== o.status) return show(r, key); timer = setTimeout(f, 8000); }, 8000);
}
function mine() { const l = PV ? [] : saved(); open_(`<h2>Đơn của bạn</h2>${l.map(o => `<div class="kv"><b style="text-align:left">${esc(o.t)}<br><span>${esc(o.code)}</span></b><button type="button" onclick="view('${esc(o.code)}','${esc(o.key)}')">Xem</button></div>`).join('') || '<p>Chưa có đơn nào trên máy này.</p>'}<p class="sm mut">Danh sách lưu trên máy này. Đổi máy thì mở bằng link đơn.</p><div class="acts"><button class="btn alt" type="button" onclick="$('#dlg').close()">Đóng</button></div>`); }
load();
