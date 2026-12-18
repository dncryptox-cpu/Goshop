// Trình soạn bài godnc.com — đọc/ghi /home-data.json trong repo Goshop qua GitHub API.
// Mỗi lần lưu = 1 commit lên main, GitHub Pages tự đưa lên godnc.com sau ~1–2 phút.
import { marked } from 'https://cdn.jsdelivr.net/npm/marked@15/lib/marked.esm.js';

const REPO = 'dncryptox-cpu/Goshop', BR = 'main', FILE = 'home-data.json';
const GH = 'https://api.github.com/repos/' + REPO;
const TK = 'dnc-viet-gh', DK = 'dnc-viet-draft:';
const $ = (s, r) => (r || document).querySelector(s), $$ = (s, r) => [...(r || document).querySelectorAll(s)];
let token = localStorage.getItem(TK) || '', C = null, SHA = null, cur = null, curBase = null, dirty = false, stFilter = 'published';
const COLORS = { green: 'Xanh rừng', navy: 'Xanh đêm', violet: 'Tím', rust: 'Nâu đỏ', slate: 'Xám', teal: 'Xanh ngọc' };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const fmtD = d => { const p = String(d || '').split('-'); return p[2] ? p[2] + '.' + p[1] + '.' + p[0] : ''; };
const ago = t => { const s = (Date.now() - t) / 1000; if (s < 60) return 'vừa xong'; if (s < 3600) return Math.floor(s / 60) + ' phút trước'; if (s < 86400) return Math.floor(s / 3600) + ' giờ trước'; const d = new Date(t); return d.toLocaleDateString('vi-VN') + ' ' + d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }); };
const slugify = s => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

/* ---------- markdown → html ---------- */
function blocks(md) {
  return String(md || '').replace(/\r\n/g, '\n').replace(/^::: ?so[ \t]*\n([\s\S]*?)\n:::[ \t]*$/gm, (_, body) => '\n<div class="num">' + body.split('\n').map(l => l.trim()).filter(Boolean).map(l => {
    const bad = l.startsWith('!'); if (bad) l = l.slice(1); const [a, b = ''] = l.split('|').map(x => x.trim());
    return `<div${bad ? ' class="bad"' : ''}>${esc(a)}<b>${esc(b)}</b></div>`;
  }).join('') + '</div>\n');
}
const md2html = md => marked.parse(blocks(md), { gfm: true }).trim();
const readMin = md => Math.max(1, Math.round(String(md || '').replace(/[#*_>`\[\]\(\)|:!-]/g, ' ').split(/\s+/).filter(Boolean).length / 220));
function finishPost(p) { p.html = md2html(p.md); p.endHtml = p.endnote ? marked.parseInline(p.endnote) : ''; p.readMin = readMin(p.md); return p; }

/* ---------- GitHub ---------- */
const b64enc = str => { const b = new TextEncoder().encode(str); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const b64bytes = buf => { const b = new Uint8Array(buf); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };
const b64dec = b64 => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\n/g, '')), c => c.charCodeAt(0)));

async function gh(path, opt = {}) {
  const r = await fetch(GH + path, { ...opt, headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', ...(opt.body ? { 'content-type': 'application/json' } : {}) }, cache: 'no-store' });
  const d = r.status === 204 ? {} : await r.json().catch(() => ({}));
  if (r.status === 401) { logout(); throw new Error('Token hết hạn hoặc sai. Dán token mới.'); }
  if (!r.ok) {
    let msg = d.message || 'Lỗi GitHub ' + r.status;
    if (r.status === 403 && /personal access token/i.test(msg)) msg = 'Token chưa có quyền ghi. Vào GitHub › Settings › Fine-grained tokens › sửa token: chọn repo Goshop, Contents = Read and write, bấm Update rồi thử lại.';
    const e = new Error(msg); e.status = r.status; throw e;
  }
  return d;
}
async function fetchContent(ref) {
  const d = await gh(`/contents/${FILE}?ref=${ref || BR}`);
  let txt = d.content ? b64dec(d.content) : null;
  if (!txt && d.download_url) txt = await (await fetch(d.download_url, { cache: 'no-store' })).text();
  return { c: JSON.parse(txt), sha: d.sha };
}
async function load() { const r = await fetchContent(); C = r.c; SHA = r.sha; return C; }
// Đọc bản mới nhất → sửa → commit. Nếu vừa có commit khác chen vào thì đọc lại và thử thêm 1 lần.
async function mutate(fn, msg) {
  for (let i = 0; i < 2; i++) {
    const { c, sha } = await fetchContent();
    const out = fn(c);
    c.version = (c.version || 0) + 1; c.updatedAt = new Date().toISOString();
    try {
      const d = await gh(`/contents/${FILE}`, { method: 'PUT', body: JSON.stringify({ message: 'trang chủ: ' + msg, content: b64enc(JSON.stringify(c, null, 1)), sha, branch: BR }) });
      C = c; SHA = d.content.sha; deployHint(); return out;
    } catch (e) { if (i === 0 && (e.status === 409 || e.status === 422)) continue; throw e; }
  }
}
let dt; function deployHint() { const el = $('#deploy'); el.textContent = 'Đang cập nhật godnc.com…'; clearTimeout(dt); dt = setTimeout(() => el.textContent = '', 120000); }

async function api(path, body) {
  if (path === 'post') {
    let saved;
    await mutate(c => {
      const p = finishPost({ ...body.post });
      const idx = c.posts.findIndex(x => x.id === p.id), prev = idx >= 0 ? c.posts[idx] : null;
      if (prev && body.base !== undefined && (prev.updatedAt || null) !== body.base) { const e = new Error('Bài này vừa được sửa ở máy khác. Tải lại để xem bản mới nhất.'); e.status = 409; throw e; }
      if (!c.site.cats.some(x => x.id === p.cat)) p.cat = c.site.cats[0]?.id || '';
      let base = slugify(p.slug || p.title) || 'bai', s = base, n = 2;
      while (c.posts.some(x => x.id !== p.id && (x.slug === s || (x.oldSlugs || []).includes(s)))) s = base + '-' + n++;
      p.slug = s;
      p.oldSlugs = prev ? [...new Set([...(prev.oldSlugs || []), ...(prev.slug !== s && prev.status === 'published' ? [prev.slug] : [])])].filter(x => x !== s) : [];
      p.createdAt = prev?.createdAt || new Date().toISOString(); p.updatedAt = new Date().toISOString();
      delete p.localDraft;
      if (idx >= 0) c.posts[idx] = p; else c.posts.push(p);
      saved = p;
    }, (!body.base ? 'tạo' : { published: 'đăng/sửa', draft: 'nháp', trash: 'xoá' }[body.post.status]) + ' «' + body.post.title + '»');
    return { post: saved };
  }
  if (path === 'post/purge') { await mutate(c => { c.posts = c.posts.filter(x => x.id !== body.id); }, 'xoá hẳn bài'); return {}; }
  if (path === 'site') {
    let site;
    await mutate(c => {
      if (body.base !== undefined && (c.site.updatedAt || null) !== body.base) { const e = new Error('Trang chủ vừa được sửa ở máy khác. Tải lại để xem bản mới nhất.'); e.status = 409; throw e; }
      const s = JSON.parse(JSON.stringify(body.site));
      s.cats = s.cats.filter(x => x.name).map(x => ({ ...x, id: x.id || slugify(x.name) }));
      if (!s.cats.length) throw new Error('Cần ít nhất 1 chuyên mục.');
      s.races = s.races.filter(x => x.name); s.made.items = s.made.items.filter(x => x.name); s.links = s.links.filter(x => x.name);
      s.hero.html = md2html(s.hero.md); s.updatedAt = new Date().toISOString();
      c.site = s; site = s;
    }, 'sửa phần trang chủ');
    return { site };
  }
  if (path === 'history') {
    const list = await gh(`/commits?path=${FILE}&sha=${BR}&per_page=40`);
    return { items: list.map(x => ({ key: x.sha, note: x.commit.message.replace(/^trang chủ: /, ''), at: Date.parse(x.commit.author.date), v: x.sha.slice(0, 7) })) };
  }
  if (path === 'restore') { const { c: old } = await fetchContent(body.key); await mutate(c => { Object.assign(c, { site: old.site, posts: old.posts }); }, 'khôi phục về ' + body.key.slice(0, 7)); return {}; }
}
async function upload(blob) {
  const ext = blob.type === 'image/gif' ? 'gif' : blob.type === 'image/jpeg' ? 'jpg' : 'webp', path = `img/blog/${uid()}.${ext}`;
  await gh(`/contents/${path}`, { method: 'PUT', body: JSON.stringify({ message: 'trang chủ: ảnh ' + path, content: b64bytes(await blob.arrayBuffer()), branch: BR }) });
  return '/' + path;
}

let tt; function toast(msg, undo) { let el = $('.toast'); if (el) el.remove(); clearTimeout(tt); el = document.createElement('div'); el.className = 'toast'; el.innerHTML = '<span>' + esc(msg) + '</span>' + (undo ? '<button>Hoàn tác</button>' : ''); document.body.appendChild(el); if (undo) el.querySelector('button').onclick = () => { el.remove(); undo(); }; tt = setTimeout(() => el.remove(), undo ? 7000 : 4000); }

/* ---------- đăng nhập ---------- */
function logout() { token = ''; localStorage.removeItem(TK); $('#app').classList.add('hide'); $('#vLogin').classList.remove('hide'); }
$('#logout').onclick = logout;
$('#fLogin').onsubmit = async e => {
  e.preventDefault(); $('#loginErr').textContent = ''; token = $('#pw').value.trim();
  try { const r = await gh(''); if (!r.permissions?.push) throw new Error('Token này không có quyền ghi vào repo Goshop.'); localStorage.setItem(TK, token); $('#pw').value = ''; start(); }
  catch (err) { token = ''; $('#loginErr').textContent = err.message; }
};
async function start() {
  try { await load(); $('#vLogin').classList.add('hide'); $('#app').classList.remove('hide'); route(); }
  catch (e) { toast(e.message); if (e.status !== 401) { $('#vLogin').classList.add('hide'); $('#app').classList.remove('hide'); } }
}
const reload = () => load();

/* ---------- điều hướng ---------- */
function show(v) { ['vPosts', 'vEdit', 'vSite', 'vHist'].forEach(id => $('#' + id).classList.toggle('hide', id !== v)); const t = { vPosts: 'posts', vEdit: 'posts', vSite: 'site', vHist: 'hist' }[v]; $$('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.v === t)); scrollTo(0, 0); }
function route() {
  const h = location.hash.slice(1);
  if (h.startsWith('sua/')) { const p = C.posts.find(x => x.id === h.slice(4)); if (p) return openPost(p); }
  if (h === 'moi') return openPost(null);
  if (h === 'trang-chu') { show('vSite'); return renderSite(); }
  if (h === 'lich-su') { show('vHist'); return renderHist(); }
  show('vPosts'); renderList();
}
function go(h) { if (dirty && !confirm('Đang có thay đổi chưa lưu. Vẫn rời đi?')) return false; dirty = false; if (location.hash === '#' + h) route(); else location.hash = h; return true; }
addEventListener('hashchange', () => { if (C) route(); });
addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });
$$('#tabs button').forEach(b => b.onclick = () => go({ posts: '', site: 'trang-chu', hist: 'lich-su' }[b.dataset.v]));

/* ---------- danh sách ---------- */
const catName = id => (C.site.cats.find(x => x.id === id) || {}).name || id || '—';
const ST = { published: 'Đã đăng', draft: 'Nháp', trash: 'Thùng rác' };
function renderList() {
  const cnt = { published: 0, draft: 0, trash: 0 }; C.posts.forEach(p => cnt[p.status]++);
  $('#stChips').innerHTML = ['published', 'draft', 'trash'].map(s => `<button class="chip${s === stFilter ? ' on' : ''}" data-s="${s}">${ST[s]}<i>${cnt[s]}</i></button>`).join('');
  $$('#stChips .chip').forEach(b => b.onclick = () => { stFilter = b.dataset.s; renderList(); });
  const list = C.posts.filter(p => p.status === stFilter).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  $('#postRows').innerHTML = list.length ? list.map(p => {
    const a = p.status === 'trash' ? '<button class="b sm" data-a="restore">Khôi phục</button><button class="b sm dng" data-a="purge">Xoá hẳn</button>'
      : '<button class="b sm" data-a="edit">Sửa</button>' + (p.status === 'published' ? `<a class="b sm" href="/#bai/${esc(p.slug)}" target="_blank">Xem</a><button class="b sm" data-a="hide">Ẩn</button>` : '<button class="b sm" data-a="pub">Đăng</button>') + '<button class="b sm dng" data-a="trash">Xoá</button>';
    const local = localStorage.getItem(DK + p.id) ? ' · có bản viết dở trên máy' : '';
    return `<div class="row" data-id="${esc(p.id)}"><div class="t" data-a="edit"><b>${esc(p.title || '(chưa có tiêu đề)')}</b><span><span class="st ${p.status}">${ST[p.status]}</span>${esc(catName(p.cat))} · ${fmtD(p.date)}${local}</span></div><div class="acts">${a}</div></div>`;
  }).join('') : `<div class="empty">${stFilter === 'published' ? 'Chưa có bài nào được đăng.' : stFilter === 'draft' ? 'Không có bài nháp.' : 'Thùng rác trống.'}</div>`;
  $$('#postRows [data-a]').forEach(b => b.onclick = () => { const id = b.closest('.row').dataset.id; act(b.dataset.a, C.posts.find(x => x.id === id)); });
}
let busy = false;
async function setStatus(p, st, msg, undoSt) {
  if (busy) return; busy = true; toast('Đang lưu…');
  try { const d = await api('post', { post: { ...p, status: st }, base: p.updatedAt || null }); renderList(); toast(msg, undoSt ? () => setStatus(d.post, undoSt, 'Đã hoàn tác') : null); }
  catch (e) { toast(e.message); await reload(); renderList(); }
  finally { busy = false; }
}
function act(a, p) {
  if (a === 'edit') return go('sua/' + p.id);
  if (a === 'pub') return setStatus(p, 'published', 'Đã đăng «' + p.title + '»', 'draft');
  if (a === 'hide') return setStatus(p, 'draft', 'Đã ẩn, bài chuyển về Nháp', 'published');
  if (a === 'trash') return setStatus(p, 'trash', 'Đã chuyển vào thùng rác', p.status);
  if (a === 'restore') return setStatus(p, 'draft', 'Đã khôi phục về Nháp', 'trash');
  if (a === 'purge') {
    if (!confirm('Xoá hẳn «' + p.title + '»? Vẫn lấy lại được ở tab Lịch sử.')) return;
    api('post/purge', { id: p.id }).then(() => { renderList(); toast('Đã xoá hẳn'); }).catch(e => toast(e.message));
  }
}
$('#newPost').onclick = () => go('moi');
$('#backList').onclick = () => go('');

/* ---------- soạn bài ---------- */
const F = $('#fPost'), fld = n => F.querySelector('[name=' + n + ']');
const FIELDS = ['title', 'slug', 'date', 'excerpt', 'md', 'endnote', 'cover', 'coverText'];
function catOptions(sel) { $('#catSel').innerHTML = C.site.cats.map(c => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join(''); $('#catSel').value = sel || C.site.cats[0].id; }
function fill(p) { FIELDS.forEach(n => fld(n).value = p[n] || ''); catOptions(p.cat); coverPv(); }
function read() { const p = { ...cur }; FIELDS.forEach(n => p[n] = fld(n).value.trim()); p.md = fld('md').value; p.cat = $('#catSel').value; return p; }
function coverPv() { const u = fld('cover').value; $('#coverPv').style.backgroundImage = u ? `url("${u}")` : ''; $('#coverPv').textContent = u ? '' : 'thẻ màu'; $('#coverRm').classList.toggle('hide', !u); $('#coverTextFld').classList.toggle('hide', !!u); }
let slugTouched = false, lt;
function openPost(p) {
  cur = p ? JSON.parse(JSON.stringify(p)) : { id: uid(), status: 'draft', date: today(), cat: C.site.cats[0].id };
  curBase = p ? (p.updatedAt || null) : undefined;
  show('vEdit'); fill(cur); dirty = false; slugTouched = !!(p && p.slug);
  $('#editState').innerHTML = `<span class="st ${cur.status}">${p ? ST[cur.status] : 'Bài mới'}</span>`;
  $('#pubBtn').textContent = cur.status === 'published' ? 'Cập nhật' : 'Đăng';
  $('#draftBtn').textContent = cur.status === 'published' ? 'Ẩn về nháp' : 'Lưu nháp';
  $('#saveMsg').textContent = p && p.updatedAt ? 'Lưu lần cuối ' + ago(Date.parse(p.updatedAt)) : '';
  let loc = null; try { loc = JSON.parse(localStorage.getItem(DK + cur.id) || 'null'); } catch (e) {}
  $('#localNote').classList.toggle('hide', !(loc && (!p || loc.at > Date.parse(p.updatedAt || 0))));
  $('#useLocal').onclick = () => { fill({ ...cur, ...loc.p }); dirty = true; $('#localNote').classList.add('hide'); };
  $('#dropLocal').onclick = () => { localStorage.removeItem(DK + cur.id); $('#localNote').classList.add('hide'); };
  if (!p) setTimeout(() => fld('title').focus(), 50);
}
F.addEventListener('input', e => {
  dirty = true;
  if (e.target.name === 'slug') slugTouched = true;
  if (e.target.name === 'title' && !slugTouched && cur.status !== 'published') fld('slug').value = slugify(fld('title').value);
  clearTimeout(lt); lt = setTimeout(() => { try { localStorage.setItem(DK + cur.id, JSON.stringify({ at: Date.now(), p: read() })); } catch (e) {} $('#saveMsg').textContent = 'Đã giữ tạm trên máy'; }, 600);
});
async function savePost(st) {
  const p = read(); p.status = st;
  if (!p.title) { toast('Thiếu tiêu đề'); fld('title').focus(); return; }
  if (st === 'published' && !p.md.trim()) { toast('Bài chưa có nội dung'); return; }
  const btns = $$('#vEdit .bar button'); btns.forEach(b => b.disabled = true); $('#saveMsg').textContent = 'Đang lưu…';
  try {
    const d = await api('post', { post: p, base: curBase });
    localStorage.removeItem(DK + cur.id); dirty = false;
    const was = cur.status; openPost(d.post); history.replaceState(null, '', '#sua/' + d.post.id);
    toast(st === 'published' ? (was === 'published' ? 'Đã cập nhật — godnc.com đổi sau 1–2 phút' : 'Đã đăng — lên godnc.com sau 1–2 phút') : (was === 'published' ? 'Đã ẩn bài về Nháp' : 'Đã lưu nháp'));
  } catch (e) {
    $('#saveMsg').textContent = ''; toast(e.message);
    if (e.status === 409 && confirm(e.message + '\n\nMở bản mới nhất? (Bản bạn đang viết vẫn giữ trên máy này.)')) { await reload(); dirty = false; openPost(C.posts.find(x => x.id === cur.id)); }
  } finally { btns.forEach(b => b.disabled = false); }
}
$('#pubBtn').onclick = () => savePost('published');
$('#draftBtn').onclick = () => savePost('draft');
$('#pvBtn').onclick = () => { const p = finishPost(read()); p.slug ||= slugify(p.title); preview(C, p); };

/* thanh công cụ markdown */
const ta = fld('md');
function wrap(a, b, ph) { const s = ta.selectionStart, e = ta.selectionEnd, t = ta.value.slice(s, e) || ph; ta.setRangeText(a + t + b, s, e, 'end'); if (t === ph) { ta.selectionStart = s + a.length; ta.selectionEnd = s + a.length + t.length; } ta.focus(); ta.dispatchEvent(new Event('input', { bubbles: true })); }
function block(txt) { const s = ta.selectionStart, before = ta.value.slice(0, s), pre = before && !/\n\n$/.test(before) ? (/\n$/.test(before) ? '\n' : '\n\n') : ''; ta.setRangeText(pre + txt + '\n\n', s, ta.selectionEnd, 'end'); ta.focus(); ta.dispatchEvent(new Event('input', { bubbles: true })); }
$$('#tb [data-md]').forEach(b => b.onclick = () => {
  const k = b.dataset.md;
  if (k === 'b') wrap('**', '**', 'chữ đậm'); else if (k === 'i') wrap('*', '*', 'chữ nghiêng');
  else if (k === 'h2') block('## Tiêu đề mục'); else if (k === 'q') block('> Câu trích dẫn'); else if (k === 'ul') block('- Ý thứ nhất\n- Ý thứ hai');
  else if (k === 'so') block('::: so\nlúc vào | 0,57%\n!sau đó | 6,39%\n:::');
  else if (k === 'a') { const u = prompt('Dán link (https://…)'); if (u) wrap('[', '](' + u + ')', 'chữ hiện ra'); }
  else if (k === 'img') pickImage(url => block('![](' + url + ')'));
});
$('#mdHelp').onclick = () => $('#mdHelpTx').classList.toggle('hide');
$('#coverUp').onclick = () => pickImage(url => { fld('cover').value = url; coverPv(); dirty = true; });
$('#coverRm').onclick = () => { fld('cover').value = ''; coverPv(); dirty = true; };

/* ảnh: thu nhỏ về tối đa 1600px, webp, commit vào img/blog/ */
let onPick = null;
function pickImage(cb) { onPick = cb; $('#fileIn').value = ''; $('#fileIn').click(); }
$('#fileIn').onchange = async function () {
  const f = this.files[0]; if (!f || !onPick) return; toast('Đang tải ảnh…');
  try { const url = await upload(await shrink(f)); onPick(url); toast('Đã tải ảnh — ảnh hiện trên trang sau 1–2 phút'); } catch (e) { toast(e.message || 'Không tải được ảnh'); }
};
function shrink(f) {
  return new Promise((ok, no) => {
    if (f.type === 'image/gif') return ok(f);
    const img = new Image(), u = URL.createObjectURL(f);
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height)), w = Math.round(img.width * k), h = Math.round(img.height * k), cv = document.createElement('canvas');
      cv.width = w; cv.height = h; cv.getContext('2d').drawImage(img, 0, 0, w, h); URL.revokeObjectURL(u);
      cv.toBlob(b => { if (b && b.type === 'image/webp') return ok(b); cv.toBlob(j => j ? ok(j) : no(new Error('Không đọc được ảnh')), 'image/jpeg', .85); }, 'image/webp', .82);
    };
    img.onerror = () => no(new Error('Không đọc được ảnh')); img.src = u;
  });
}

/* ---------- xem trước: dựng đúng trang thật trong khung ---------- */
function preview(c, post) {
  const data = JSON.stringify(c).replace(/</g, '\\u003c'), p = JSON.stringify(post || null).replace(/</g, '\\u003c');
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><base href="${location.origin}/" target="_blank">
<link href="https://fonts.googleapis.com/css2?family=Be+Vietnam+Pro:wght@400;500;600;700;800&display=swap" rel="stylesheet"><link rel="stylesheet" href="/blog/style.css"></head>
<body><header id="hdr"></header><main class="wrap" id="main"></main><footer id="ftr"></footer>
<script type="module">import{mount}from'${location.origin}/blog/render.js';const c=${data},p=${p};mount(c,p?{previewPost:p}:{});</` + `script></body></html>`;
  $('#mFrame').srcdoc = html; $('#modal').classList.remove('hide'); document.body.style.overflow = 'hidden';
}
$('#mClose').onclick = () => { $('#modal').classList.add('hide'); document.body.style.overflow = ''; $('#mFrame').srcdoc = ''; };
$$('#modal [data-w]').forEach(b => b.onclick = () => { $$('#modal [data-w]').forEach(x => x.classList.toggle('on', x === b)); $('#mFrame').style.maxWidth = b.dataset.w ? b.dataset.w + 'px' : '100%'; });

/* ---------- trang chủ ---------- */
let S = null, siteBase = null;
const inp = (path, label, val, o = {}) => `<div class="fld"><label>${label}${o.hint ? ' <em>— ' + o.hint + '</em>' : ''}</label>${o.area ? `<textarea class="in" rows="${o.area}" data-p="${path}">${esc(val)}</textarea>` : `<input class="in" data-p="${path}" value="${esc(val)}">`}</div>`;
const ctl = (list, i) => `<div class="ctl"><button data-mv="${list}:${i}:-1">↑</button><button data-mv="${list}:${i}:1">↓</button><button data-rm="${list}:${i}">Xoá</button></div>`;
function renderSite() {
  if (!S) { S = JSON.parse(JSON.stringify(C.site)); siteBase = C.site.updatedAt || null; }
  const s = S, h = s.hero;
  $('#fSite').innerHTML =
    `<div class="sec"><h2>Phần giới thiệu<small>khối lớn đầu trang</small></h2>
<div class="coverbox"><div class="pv" style="background-image:url('${esc(h.image)}')">${h.image ? '' : 'không ảnh'}</div><button type="button" class="b sm" id="heroUp">Đổi ảnh</button>${h.image ? '<button type="button" class="b sm" id="heroRm">Bỏ ảnh</button>' : ''}</div>
<div class="g2">${inp('hero.pill', 'Nhãn trên ảnh', h.pill)}${inp('hero.tag', 'Chú thích góc ảnh', h.tag)}</div>
${inp('hero.kick', 'Dòng nhỏ màu cam', h.kick)}${inp('hero.title', 'Tiêu đề lớn', h.title)}${inp('hero.md', 'Đoạn giới thiệu', h.md, { area: 5, hint: '**đậm**, cách dòng trống để sang đoạn' })}</div>
<div class="sec"><h2>Các giải đã chạy<small>thẻ nhỏ dưới phần giới thiệu</small></h2>${s.races.map((r, i) => `<div class="li">${ctl('races', i)}<div class="g3">${inp(`races.${i}.label`, 'Nhãn', r.label)}${inp(`races.${i}.name`, 'Tên', r.name)}${inp(`races.${i}.sub`, 'Phụ', r.sub)}</div><label class="chk"><input type="checkbox" data-p="races.${i}.done"${r.done ? ' checked' : ''}> Đã hoàn thành</label></div>`).join('')}
<button type="button" class="b sm" data-add="races">+ Thêm giải</button></div>
<div class="sec"><h2>Những thứ mình làm ra<small>khung cam bên phải</small></h2><div class="g2">${inp('made.title', 'Tiêu đề khung', s.made.title)}${inp('made.sub', 'Dòng phụ', s.made.sub)}</div>
${s.made.items.map((m, i) => `<div class="li">${ctl('made.items', i)}<div class="g3">${inp(`made.items.${i}.name`, 'Tên', m.name)}${inp(`made.items.${i}.desc`, 'Mô tả', m.desc)}${inp(`made.items.${i}.url`, 'Link', m.url)}</div></div>`).join('')}
<button type="button" class="b sm" data-add="made.items">+ Thêm</button></div>
<div class="sec"><h2>Câu trích<small>thẻ chữ lớn trong lưới bài</small></h2>${inp('quote.text', 'Câu', s.quote.text, { area: 2, hint: 'để trống thì ẩn' })}${inp('quote.by', 'Ai nói', s.quote.by)}</div>
<div class="sec"><h2>Chuyên mục<small>dùng cho thanh menu và lọc bài</small></h2>${s.cats.map((c, i) => `<div class="li">${ctl('cats', i)}<div class="g2">${inp(`cats.${i}.name`, 'Tên', c.name)}<div class="fld"><label>Màu thẻ</label><select data-p="cats.${i}.color">${Object.keys(COLORS).map(k => `<option value="${k}"${k === c.color ? ' selected' : ''}>${COLORS[k]}</option>`).join('')}</select></div></div>${c.id ? `<div class="hint">Mã: ${esc(c.id)} · ${C.posts.filter(p => p.cat === c.id && p.status !== 'trash').length} bài</div>` : ''}</div>`).join('')}
<button type="button" class="b sm" data-add="cats">+ Thêm chuyên mục</button></div>
<div class="sec"><h2>Đầu trang và chân trang</h2><div class="g2">${inp('brand', 'Tên logo', s.brand)}${inp('tagline', 'Dòng dưới logo', s.tagline)}</div>
<div class="g2">${inp('followLabel', 'Chữ nút góc phải', s.followLabel)}${inp('followUrl', 'Link nút', s.followUrl)}</div>${inp('footer', 'Dòng chân trang', s.footer)}
${s.links.map((l, i) => `<div class="li">${ctl('links', i)}<div class="g2">${inp(`links.${i}.name`, 'Tên link', l.name)}${inp(`links.${i}.url`, 'Link', l.url)}</div></div>`).join('')}
<button type="button" class="b sm" data-add="links">+ Thêm link chân trang</button></div>`;
  $('#siteMsg').textContent = C.site.updatedAt ? 'Lưu lần cuối ' + ago(Date.parse(C.site.updatedAt)) : '';
  $('#heroUp').onclick = () => pickImage(u => { S.hero.image = u; dirty = true; renderSite(); });
  if ($('#heroRm')) $('#heroRm').onclick = () => { S.hero.image = ''; dirty = true; renderSite(); };
}
const getP = (o, p) => p.split('.').reduce((a, k) => a[k], o);
const setP = (o, p, v) => { const ks = p.split('.'), l = ks.pop(); ks.reduce((a, k) => a[k], o)[l] = v; };
const onField = e => { const p = e.target.dataset.p; if (!p) return; setP(S, p, e.target.type === 'checkbox' ? e.target.checked : e.target.value); dirty = true; $('#siteMsg').textContent = 'Chưa lưu'; };
$('#fSite').addEventListener('input', onField); $('#fSite').addEventListener('change', onField);
$('#fSite').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const NEW = { races: { label: '', name: '', sub: '', done: false }, 'made.items': { name: '', desc: '', url: '' }, cats: { id: '', name: '', color: 'slate' }, links: { name: '', url: '' } };
  if (b.dataset.add) { getP(S, b.dataset.add).push(JSON.parse(JSON.stringify(NEW[b.dataset.add]))); dirty = true; renderSite(); }
  if (b.dataset.rm) {
    const [list, i] = b.dataset.rm.split(':'), arr = getP(S, list);
    if (list === 'cats') { const id = arr[+i].id, n = C.posts.filter(p => p.cat === id && p.status !== 'trash').length; if (n && !confirm(`Chuyên mục này đang có ${n} bài. Xoá thì các bài đó sẽ chuyển sang chuyên mục đầu tiên khi sửa lại. Vẫn xoá?`)) return; }
    const gone = arr.splice(+i, 1)[0]; dirty = true; renderSite(); toast('Đã xoá 1 mục (chưa lưu)', () => { arr.splice(+i, 0, gone); renderSite(); });
  }
  if (b.dataset.mv) { const [list, i, d] = b.dataset.mv.split(':'), a = getP(S, list), j = +i + +d; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; dirty = true; renderSite(); }
});
$('#siteSave').onclick = async function () {
  this.disabled = true; $('#siteMsg').textContent = 'Đang lưu…';
  try { await api('site', { site: S, base: siteBase }); S = null; dirty = false; renderSite(); toast('Đã lưu — godnc.com đổi sau 1–2 phút'); }
  catch (e) { $('#siteMsg').textContent = ''; toast(e.message); if (e.status === 409 && confirm(e.message + '\n\nTải bản mới nhất? Thay đổi chưa lưu ở đây sẽ mất.')) { await reload(); S = null; dirty = false; renderSite(); } }
  finally { this.disabled = false; }
};
$('#sitePv').onclick = () => { const s = JSON.parse(JSON.stringify(S)); s.hero.html = md2html(s.hero.md); preview({ ...C, site: s }, null); };

/* ---------- lịch sử ---------- */
async function renderHist() {
  $('#histRows').innerHTML = '<div class="empty">Đang tải…</div>';
  try {
    const d = await api('history');
    $('#histRows').innerHTML = d.items.length ? d.items.map((it, i) => `<div class="row"><div class="t"><b>${esc(it.note)}</b><span>${ago(it.at)} · ${it.v}${i === 0 ? ' · bản hiện tại' : ''}</span></div><div class="acts">${i === 0 ? '' : `<button class="b sm" data-k="${esc(it.key)}">Khôi phục về đây</button>`}</div></div>`).join('') : '<div class="empty">Chưa có lần lưu nào.</div>';
    $$('#histRows [data-k]').forEach(b => b.onclick = async () => {
      if (!confirm('Đưa toàn bộ trang (bài viết + trang chủ) về bản này? Bản hiện tại vẫn nằm trong lịch sử.')) return;
      try { await api('restore', { key: b.dataset.k }); S = null; renderHist(); toast('Đã khôi phục — godnc.com đổi sau 1–2 phút'); } catch (e) { toast(e.message); }
    });
  } catch (e) { $('#histRows').innerHTML = `<div class="empty">${esc(e.message)}</div>`; }
}

if (token) start(); else logout();
