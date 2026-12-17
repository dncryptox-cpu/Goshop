// Vẽ trang chủ godnc.com từ /home-data.json. Dùng chung cho index.html và bản xem trước trong /viet.
// Nội dung (html của bài) do trình soạn /viet tạo sẵn lúc lưu, ở đây chỉ ghép vào.
export const COLORS = {
  green: ['#13432f', '#e8501f'], navy: ['#1f2b5e', '#7aa7ff'], violet: ['#43255f', '#c49bff'],
  rust: ['#5e2a1a', '#ffb38a'], slate: ['#2b3137', '#9fb3c8'], teal: ['#0f4a4f', '#6fe0d4']
};
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmtDate = d => { const [y, m, dd] = String(d || '').split('-'); return dd ? `${dd}.${m}.${y}` : ''; };
const catOf = (s, id) => s.cats.find(c => c.id === id) || { id, name: id || 'Khác', color: 'slate' };
const vars = (s, id) => { const [a, b] = COLORS[catOf(s, id).color] || COLORS.slate; return `--c:${a};--c2:${b}`; };
const ext = u => /^https?:\/\//.test(u || '') && !/^https?:\/\/(www\.)?godnc\.com(\/|$)/.test(u) ? ' target="_blank" rel="noopener"' : '';

export const published = c => c.posts.filter(p => p.status === 'published').sort((a, b) => (b.date || '').localeCompare(a.date || ''));

function cover(s, p, cls = '') {
  const cat = catOf(s, p.cat);
  if (p.cover) return `<div class="cover img ${cls}" style="${vars(s, p.cat)}"><img src="${esc(p.cover)}" alt="" loading="lazy"><span class="pill">${esc(cat.name)}</span></div>`;
  return `<div class="cover ${cls}" style="${vars(s, p.cat)}"><span class="pill">${esc(cat.name)}</span><b>${esc(p.coverText || p.title)}</b><small>${esc(s.brand)} · godnc.com</small></div>`;
}
const card = (s, p) => `<a class="card" data-c="${esc(p.cat)}" href="#bai/${esc(p.slug)}">${cover(s, p)}<div class="bd"><h3>${esc(p.title)}</h3><p>${esc(p.excerpt)}</p><time>${fmtDate(p.date)} · ${p.readMin || 1} phút đọc</time></div></a>`;

export function header(s) {
  const nav = [`<a href="#" data-f="all" class="on">Trang chủ</a>`].concat(s.cats.map(c => `<a href="#" data-f="${esc(c.id)}">${esc(c.name)}</a>`)).join('');
  return `<div class="wrap"><a class="logo" href="#"><b>${esc(s.brand)}<i>.</i></b><small>${esc(s.tagline)}</small></a><nav>${nav}</nav>
<div class="tools"><button class="ico" id="theme" aria-label="Đổi nền sáng / tối"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg></button>
${s.followUrl ? `<a class="btn" href="${esc(s.followUrl)}"${ext(s.followUrl)}>${esc(s.followLabel || 'Theo dõi')}</a>` : ''}</div></div>`;
}
export function footer(s) {
  return `<div class="wrap"><span>${esc(s.footer)}</span><div class="links">${(s.links || []).map(l => `<a href="${esc(l.url)}"${ext(l.url)}>${esc(l.name)}</a>`).join('')}<a href="#" onclick="scrollTo(0,0);return false">Lên đầu ↑</a></div></div>`;
}

export function home(c) {
  const s = c.site, posts = published(c), h = s.hero;
  const recent = posts.slice(0, 3).map((p, i) => {
    const cat = catOf(s, p.cat);
    const th = p.cover ? `<span class="th" style="${vars(s, p.cat)};background-image:url('${esc(p.cover)}')"></span>` : `<span class="th" style="${vars(s, p.cat)}">${esc(cat.name)}</span>`;
    return `<li><a href="#bai/${esc(p.slug)}"><span class="n">${String(i + 1).padStart(2, '0')}</span>${th}<div><span class="cat">${esc(cat.name)}</span><h3>${esc(p.title)}</h3><time>${fmtDate(p.date)}</time></div></a></li>`;
  }).join('');
  const made = s.made?.items?.length ? `<div class="made"><h2>${esc(s.made.title)}</h2><p>${esc(s.made.sub)}</p>${s.made.items.map(m =>
    `<a href="${esc(m.url)}"${ext(m.url)}><div><b>${esc(m.name)}</b><span>${esc(m.desc)}</span></div><em>→</em></a>`).join('')}</div>` : '';
  const races = (s.races || []).length ? `<div class="races">${s.races.map(r =>
    `<div class="race ${r.done ? 'done' : 'next'}"><small>${esc(r.label)}</small><b>${esc(r.name)}</b><span>${esc(r.sub)}</span></div>`).join('')}</div>` : '';
  const chips = [`<button class="chip on" data-f="all">Tất cả<i>${posts.length}</i></button>`]
    .concat(s.cats.map(ct => `<button class="chip" data-f="${esc(ct.id)}">${esc(ct.name)}<i>${posts.filter(p => p.cat === ct.id).length}</i></button>`)).join('');
  const cards = posts.map(p => card(s, p));
  if (s.quote?.text) cards.splice(Math.min(2, cards.length), 0, `<div class="card quote" data-c="all"><span class="q">“</span><p>${esc(s.quote.text)}</p><span>— ${esc(s.quote.by)}</span></div>`);
  return `<section class="hero"><div class="feat">
${h.image ? `<div class="ph"><img src="${esc(h.image)}" alt="${esc(h.imageAlt)}">${h.pill ? `<span class="pill">${esc(h.pill)}</span>` : ''}${h.tag ? `<span class="tag">${esc(h.tag)}</span>` : ''}</div>` : ''}
${h.kick ? `<div class="kick">${esc(h.kick)}</div>` : ''}<h1>${esc(h.title)}</h1>${h.html || ''}${races}</div>
<aside><div class="sideh"><h2>Mới cập nhật</h2><a href="#bai-viet">Tất cả</a></div><ol class="recent">${recent || '<li class="empty">Chưa có bài.</li>'}</ol>${made}</aside></section>
<div class="bar" id="bai-viet">${chips}</div>
<div class="grid" id="grid">${cards.join('') || '<p class="empty">Chưa có bài nào.</p>'}</div>`;
}

export function post(c, p, preview) {
  const s = c.site, others = published(c).filter(x => x.id !== p.id).slice(0, 3);
  return `<article class="post">
${preview ? '<div style="background:#fff4cc;color:#6b5200;border-radius:8px;padding:8px 12px;font-size:14px;margin-bottom:14px">Bản xem trước — chưa đăng.</div>' : ''}
<a class="back" href="#">← Trang chủ</a>${cover(s, p, 'pcover')}
<div class="meta"><span>${esc(catOf(s, p.cat).name)}</span>${fmtDate(p.date)} · ${p.readMin || 1} phút đọc</div>
<h1>${esc(p.title)}</h1><div class="body">${p.html || ''}</div>${p.endHtml ? `<div class="endlink">${p.endHtml}</div>` : ''}</article>
${others.length ? `<section class="more"><h2>Đọc tiếp</h2><ol class="recent">${others.map(o => `<li><a href="#bai/${esc(o.slug)}" style="grid-template-columns:minmax(0,1fr)"><div><span class="cat">${esc(catOf(s, o.cat).name)}</span><h3>${esc(o.title)}</h3><time>${fmtDate(o.date)}</time></div></a></li>`).join('')}</ol></section>` : ''}`;
}

export const notFound = () => '<div class="post"><a class="back" href="#">← Trang chủ</a><h1 style="margin-top:20px">Không tìm thấy bài này</h1><p class="empty">Có thể bài đã bị ẩn hoặc đổi đường dẫn.</p></div>';

// Gắn trang: vẽ header/footer, định tuyến #bai/<slug>, lọc chuyên mục, nút sáng/tối.
export function mount(c, opts = {}) {
  const s = c.site, $ = id => document.getElementById(id);
  $('hdr').innerHTML = header(s); $('ftr').innerHTML = footer(s);
  const r = document.documentElement;
  $('theme').onclick = () => { const d = r.dataset.theme ? r.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches; r.dataset.theme = d ? 'light' : 'dark'; try { localStorage.setItem('dnc-theme', r.dataset.theme); } catch (e) {} };
  let filt = 'all';
  function filter(f) {
    filt = f;
    document.querySelectorAll('[data-f]').forEach(x => x.classList.toggle('on', x.dataset.f === f));
    document.querySelectorAll('#grid .card').forEach(x => x.classList.toggle('hide', f !== 'all' && x.dataset.c !== f && x.dataset.c !== 'all'));
  }
  function route() {
    const h = decodeURIComponent(location.hash.slice(1));
    if (opts.previewPost) { $('main').innerHTML = post(c, opts.previewPost, true); return; }
    if (h.startsWith('bai/')) {
      const slug = h.slice(4), p = published(c).find(x => x.slug === slug) || published(c).find(x => (x.oldSlugs || []).includes(slug));
      $('main').innerHTML = p ? post(c, p) : notFound();
      document.title = p ? `${p.title} — ${s.brand}.` : 'Không tìm thấy';
      scrollTo(0, 0); return;
    }
    $('main').innerHTML = home(c); document.title = `${s.brand}. — ${s.tagline}`;
    filter(filt);
    document.querySelectorAll('#main [data-f]').forEach(x => x.onclick = e => { e.preventDefault(); filter(x.dataset.f); });
    const t = h && document.getElementById(h); if (t) t.scrollIntoView(); else if (!h) scrollTo(0, 0);
  }
  document.querySelectorAll('#hdr [data-f]').forEach(x => x.onclick = e => {
    e.preventDefault(); if (location.hash.startsWith('#bai/')) { history.pushState(null, '', location.pathname); route(); }
    filter(x.dataset.f); $('bai-viet')?.scrollIntoView({ behavior: 'smooth' });
  });
  addEventListener('hashchange', route); route();
}
