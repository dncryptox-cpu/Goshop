// Edge Function "shop-group": kênh Telegram Go Shop. Chỉ đăng khi DNC bấm ở godnc.com/gi/admin.html › Đăng Telegram. KHÔNG tự đăng khi hàng về hay đổi giá (DNC chốt 27/12/2026).
// - Khuyến mãi: chọn món, giá giảm, ngày hết hạn → đổi giá thật (web + bot) → đăng 1 bài kèm ảnh → hết hạn tự trả giá cũ, ghi "đã hết" vào bài.
// - Tin ghim "Shop có gì?": nút từng món mở bot bán hàng; cron tự đổi nút khi gói hết hàng / ngừng bán.
// Tắt "Verify JWT". Secrets dùng chung: CUS_BOT_TOKEN, TG_BOT_TOKEN, TF_PASS. Đọc hàng từ desk_docs (dv_cache, dv_cfg, gi_cat) do desk-bot cập nhật mỗi 10 phút.
// Gọi: cron {op:"tick"} kèm header x-key (desk_docs grp_key) · admin GI {pass, op}
// desk_docs settings: grp_cfg {chat} · grp_state {pr, drops, menu} (desk-bot đọc drops để báo khách bấm 🔔) · grp_promo {list} · ctv_ch {chat, msg, txt}
// - Kênh CTV (@khohanggoshop): 1 tin ghim bảng giá CTV do bot CTV đăng khi DNC bấm; cron sửa chính tin đó khi giá / tồn đổi, không đăng bài mới.
import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default);
const OWNER_EMAIL = (Deno.env.get("DESK_OWNER_EMAIL") || "dncryptox@gmail.com").toLowerCase();
const CORS = { "Access-Control-Allow-Origin": "https://godnc.com", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const CUS = Deno.env.get("CUS_BOT_TOKEN") || "", DESK = Deno.env.get("TG_BOT_TOKEN") || "", CTV = Deno.env.get("CTV_BOT_TOKEN") || "";

type State = { pr: Record<string, { p: number; a: number; np: boolean }>; drops: { t: number; id: string; old: number }[]; menu?: { id: number; to: string | number; kb: string }; err?: string; at?: number };
type Item = { id: string; name: string; nm: string; g: string; price: number; cost: number | null; ctv: number | null; stock: number | null; gv?: string; pid?: string };
type PItem = { id: string; nm: string; g: string; old: number; price: number; gv?: string; wallet?: number | null; pid?: string; prevM?: number | null; setM?: number };   // old = price: món đăng giá thường, không đổi giá
type Promo = { id: string; title: string; at: number; end: number; msg: number; to: string | number; items: PItem[]; done?: number };
const CHAT_DEF = "@goshopbaohanhfull", SITE = "https://godnc.com/gi/kenh/";
class Say extends Error {}   // lỗi nhập liệu: báo thẳng cho DNC

let OWNER = "";
async function owner() {
  if (OWNER) return OWNER;
  for (let page = 1; page <= 5; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error) throw new Error(error.message);
    const u = data.users.find((x) => (x.email || "").toLowerCase() === OWNER_EMAIL);
    if (u) return (OWNER = u.id);
    if (data.users.length < 200) break;
  }
  throw new Error("không thấy tài khoản Desk");
}
async function get<T>(key: string, def: T): Promise<T> {
  const { data, error } = await db.from("desk_docs").select("data").eq("user_id", await owner()).eq("kind", "settings").eq("key", key).maybeSingle();
  if (error) throw new Error(error.message);   // lỗi đọc mà coi như trống → đăng nhầm hàng loạt
  return (data?.data as T) ?? def;
}
async function put(key: string, data: unknown) {
  const { error } = await db.from("desk_docs").upsert({ user_id: await owner(), kind: "settings", key, data, updated_at: new Date().toISOString() }, { onConflict: "user_id,kind,key" });
  if (error) throw new Error(error.message);
}
async function tg(token: string, method: string, body: Record<string, unknown>) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return await r.json().catch(() => ({ ok: false, description: "HTTP " + r.status }));
}
async function tgFile(token: string, method: string, field: string, file: Blob, body: Record<string, unknown>) {
  const f = new FormData(); for (const [k, v] of Object.entries(body)) f.set(k, typeof v === "string" ? v : JSON.stringify(v));
  f.set(field, file, "anh.png");
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", body: f });
  return await r.json().catch(() => ({ ok: false, description: "HTTP " + r.status }));
}
const GI_URL = "https://zmhvuudpqwvnbwzcegap.supabase.co", GI_ANON = "sb_publishable_2rYunBCifMDQalBLzw3_Tg_uz-WCXVL";
async function giPrice(list: unknown[]): Promise<{ gv: string; old: number; wallet: number | null }[]> {
  if (!list.length) return [];
  const sec = (await get<{ secret?: string }>("gi_link", {})).secret; if (!sec) throw new Error("chưa nối GI (gi_link)");
  const r = await fetch(`${GI_URL}/rest/v1/rpc/promo_price`, { method: "POST", headers: { apikey: GI_ANON, Authorization: `Bearer ${GI_ANON}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_secret: sec, p_items: list }) });
  const j = await r.json().catch(() => null);
  if (!r.ok) { const m = String(j?.message || r.status); throw /BELOW_COST/.test(m) ? new Say("giá giảm không cao hơn giá vốn: " + m.slice(11)) : /NOT_LOWER/.test(m) ? new Say("giá giảm phải thấp hơn giá đang bán: " + m.slice(10)) : new Error("GI promo_price: " + m); }
  return j || [];
}
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const money = (n: number) => n.toLocaleString("vi-VN") + "đ";
const dm = (t: number) => { const d = new Date(t + 7 * 36e5); return `${d.getUTCDate()}/${d.getUTCMonth() + 1}`; };

/* tên nguồn hàng viết hoa hết → tên dễ đọc (DNC sửa lại được trước khi đăng) */
const WORD: Record<string, string> = { chatgpt: "ChatGPT", capcut: "CapCut", youtube: "YouTube", netflix: "Netflix", canva: "Canva", grok: "Grok", zoom: "Zoom", duolingo: "Duolingo", scribd: "Scribd", microsoft: "Microsoft", copilot: "Copilot", office: "Office", window: "Windows", windows: "Windows", surfshark: "Surfshark", express: "Express", hotspot: "Hotspot", shield: "Shield", adguard: "AdGuard", autodesk: "Autodesk", kaspersky: "Kaspersky", discord: "Discord", nito: "Nitro", nitro: "Nitro", notion: "Notion", education: "Education", app: "app", youku: "Youku", claude: "Claude", gemini: "Gemini", google: "Google", apple: "Apple", fpt: "FPT Play", vip: "VIP", "v.vip1": "VIP1", vpn: "VPN", hma: "HMA", ai: "AI", muse: "Muse", otp: "OTP", "4k": "4K", "1pc": "1 máy", "thánh": "tháng", pro: "Pro", plus: "Plus", premium: "Premium", super: "Super", family: "Family", business: "Business", go: "Go" };
function nice(n: string) {
  const s = n.replace(/\[[^\]]*\]/g, " ").replace(/[“”"]/g, "").replace(/(\d)>(\d)/g, "$1–$2").replace(/\bvv\b/gi, "vĩnh viễn").replace(/\bbh\b(?! full)/gi, "bảo hành").replace(/(\d+)d\b/gi, "$1 ngày").replace(/sẳn/gi, "sẵn").replace(/ - /g, ", ").replace(/(?:bảo|bào) hành full|\bbh full/gi, " ").replace(/\s+/g, " ").trim();
  const t = s.split(" ").map((w) => { const k = w.toLowerCase().normalize("NFC"), m = k.match(/^(\(?)(.*?)(\)?)$/)!; return m[1] + (WORD[m[2]] || m[2]) + m[3]; }).join(" ");
  return (t.charAt(0).toUpperCase() + t.slice(1)).slice(0, 60);
}
const GROUP: [RegExp, string][] = [[/chat\s*gpt/i, "ChatGPT"], [/youtube/i, "YouTube"], [/capcut/i, "CapCut"], [/canva/i, "Canva"], [/netflix/i, "Netflix"], [/office|window|microsoft|copilot/i, "Office, Windows"], [/duolingo/i, "Duolingo"], [/zoom/i, "Zoom"], [/grok/i, "Grok"], [/discord/i, "Discord"], [/vpn|\bhma\b/i, "VPN"], [/kaspersky/i, "Kaspersky"], [/notion/i, "Notion"], [/scribd/i, "Scribd"], [/\bfpt\b/i, "FPT Play"], [/autodesk/i, "Autodesk"], [/claude/i, "Claude"], [/gemini/i, "Gemini"]];
const groupOf = (n: string) => (GROUP.find(([re]) => re.test(n)) || [, nice(n).split(" ")[0]])[1]!;

/* hàng đang bán, giá khách lẻ — cùng công thức với desk-bot (dvAdd / giCatalog) */
async function items(): Promise<Item[]> {
  const [cache, dv, gi] = await Promise.all([get<any>("dv_cache", {}), get<any>("dv_cfg", {}), get<any>("gi_cat", {})]);
  const out: Item[] = [];
  for (const p of gi.cat || []) {
    if (p.on === false) continue;
    for (const v of p.vars || []) if (v.price > 0) out.push({ id: `${p.id}.${v.id}`, name: `${p.name} · ${v.label}`, nm: `${p.name} ${v.label}`.replace(" · ", ", "), g: groupOf(p.name), price: v.price, cost: null, ctv: v.ctv ?? null, stock: v.type === "cap" ? v.stock ?? 0 : null, gv: v.gv });
  }
  // nhiều nguồn hàng: mã "s1_…" thuộc nguồn s1 (dv_cfg.sups), còn lại là Đức Vinh
  for (const p of cache.list || []) {
    const sid = /^(s\d+)_/.exec(p.productId)?.[1], sup = sid ? (dv.sups || []).find((x: any) => x.id === sid) : dv;
    if (!sup?.on || (sid ? !(dv.show || []).includes(p.productId) : (dv.hide || []).includes(p.productId))) continue;
    if (/đức vinh|duc vinh|canboso/i.test(p.name)) continue;
    const cost = +p.price.amount, o = dv.over?.[p.productId] || {}, name = String(p.name).replace(/\s+/g, " ").trim();
    out.push({ id: "dv." + p.productId, name, nm: nice(name), g: groupOf(name), price: Math.round(cost + (o.m ?? sup.markup ?? 0)), cost, ctv: Math.round(cost + (o.c ?? sup.ctvMarkup ?? 0)), stock: p.availability?.available ?? null, pid: p.productId });
  }
  return out;
}
const noProfit = (i: Item) => i.cost != null && i.price <= i.cost;

/* tìm chỗ đăng được: kênh trước (bot phải là admin có quyền đăng; bài tự hiện ở nhóm liên kết), không được thì nhóm liên kết với kênh.
   Bot nào cũng được, ưu tiên bot bán hàng. Nút Mua ngay luôn mở bot bán hàng. */
async function bots(chat: string) {
  if (!CUS) throw new Error("thiếu CUS_BOT_TOKEN");
  const all: { t: string; id: number; name: string }[] = [];
  for (const t of [CUS, DESK]) {
    if (!t) continue;
    const me = await tg(t, "getMe", {});
    if (me.ok) all.push({ t, id: me.result.id, name: me.result.username });
    else if (t === CUS) throw new Error("bot bán hàng: " + me.description);
  }
  const shop = all[0].name, seen: Record<string, string> = {};
  const info = await tg(CUS, "getChat", { chat_id: chat }), places = [{ id: chat as string | number, label: info.result?.title || chat }];
  seen.chat = info.ok ? `${info.result.type} · nhóm liên kết: ${info.result.linked_chat_id ? "có" : "không"}` : "lỗi: " + info.description;
  if (info.result?.type === "channel" && info.result.linked_chat_id) places.push({ id: info.result.linked_chat_id, label: "nhóm liên kết" });
  for (const pl of places) for (const a of all) {
    const m = await tg(a.t, "getChatMember", { chat_id: pl.id, user_id: a.id }), st = m.ok ? m.result.status : "lỗi: " + m.description;
    seen[`@${a.name} ở ${pl.label}`] = st;
    const isCh = pl.id === chat && info.result?.type === "channel";
    if (m.ok && (isCh ? st === "administrator" && m.result.can_post_messages : ["member", "administrator"].includes(st) || (st === "restricted" && m.result.can_send_messages)))
      return { token: a.t, name: "@" + a.name, shop, seen, to: pl.id, where: pl.label };
  }
  return { token: "", name: "", shop, seen, to: chat as string | number, where: "" };
}
const chatOf = async () => (await get<{ chat?: string }>("grp_cfg", {})).chat || CHAT_DEF;
async function place() { const b = await bots(await chatOf()); if (!b.token) throw new Say("chưa có bot nào đăng được vào kênh"); return b; }
const stateOf = async (): Promise<State> => { const s = await get<any>("grp_state", {}); return { pr: s.pr || {}, drops: s.drops || [], menu: s.menu, err: s.err || "", at: s.at }; };
const promos = async () => (await get<{ list?: Promo[] }>("grp_promo", {})).list || [];
const link = (shop: string, id: string) => `https://t.me/${shop}?start=p_${id.replace(".", "_")}`;
const rows2 = <T>(l: T[]) => { const r: T[][] = []; for (let i = 0; i < l.length; i += 2) r.push(l.slice(i, i + 2)); return r; };

/* ---------- bài khuyến mãi ---------- */
const off = (i: PItem) => i.price < i.old;
function caption(p: Promo) {   // giá nằm trong ảnh, chữ chỉ 2 dòng cho gọn
  const t = `<b>${esc(p.title)}</b>`;
  if (p.done) return `${t}\nĐã kết thúc ${dm(p.done)}, giá trong ảnh không còn áp dụng. Bấm tên món để xem giá hiện tại.`;
  return p.items.some(off) ? `🔥 ${t}\nGiá giảm đến hết ${dm(p.end)}. Bấm tên món để mua.` : `${t}\nBấm tên món để mua.`;
}
function buyKb(p: Promo, shop: string) {   // mỗi hãng 1 nút, mở gói đầu tiên của hãng (trong bot bấm Quay lại là thấy các gói khác)
  const k = (g: string) => (GROUP.findIndex((x) => x[1] === g) + 100) % 100, l = p.items.filter((x, n) => p.items.findIndex((y) => y.g === x.g) === n).sort((a, b) => k(a.g) - k(b.g));
  return { inline_keyboard: [...rows2(l.map((i) => ({ text: i.g, url: link(shop, i.id) }))), [{ text: "🛒 Xem tất cả", url: `https://t.me/${shop}?start=shop_f`, style: "success" }]] };
}
/* đổi mức cộng thêm của hàng nguồn API trong dv_cfg (bot đọc trực tiếp, web nhận qua dv_sync) */
async function dvSet(f: (over: Record<string, { m?: number; c?: number }>) => boolean) {
  const dv = await get<any>("dv_cfg", null); if (!dv) throw new Error("không đọc được dv_cfg");
  dv.over = dv.over || {}; if (f(dv.over)) await put("dv_cfg", dv);
}
async function catPrice(ch: Record<string, number>) {   // gi_cat là bản nhớ của desk-bot: sửa theo để lượt sau không đọc giá cũ
  const c = await get<any>("gi_cat", null); if (!c?.cat) return;
  for (const p of c.cat) for (const v of p.vars || []) if (ch[v.gv]) v.price = ch[v.gv];
  await put("gi_cat", c);
}
async function applyPromo(l: PItem[]) {
  const own = l.filter((i) => i.gv && off(i)), api = l.filter((i) => i.pid && off(i));
  const r = await giPrice([...own.map((i) => ({ gv: i.gv, price: i.price })), ...api.map((i) => ({ pid: i.pid, price: i.price }))]);
  for (const i of own) { const x = r.find((y) => y.gv === i.gv); if (x) { i.old = x.old; i.wallet = x.wallet; } }
  if (own.length) await catPrice(Object.fromEntries(own.map((i) => [i.gv!, i.price])));
  if (api.length) await dvSet((o) => { for (const i of api) { i.prevM = o[i.pid!]?.m ?? null; o[i.pid!] = { ...(o[i.pid!] || {}), m: i.setM }; } return true; });
}
/* trả giá cũ; món nào DNC đã tự đổi giá giữa chừng thì giữ nguyên giá DNC đặt */
async function restore(l: PItem[]) {
  const own = l.filter((i) => i.gv && off(i)), api = l.filter((i) => i.pid && off(i)), back: PItem[] = [];
  if (api.length) await dvSet((o) => {
    for (const i of api) { const e = o[i.pid!]; if (!e || e.m !== i.setM) continue; if (i.prevM == null) delete e.m; else e.m = i.prevM; if (e.m == null && e.c == null) delete o[i.pid!]; back.push(i); }
    return back.length > 0;
  });
  if (own.length) { await giPrice(own.map((i) => ({ gv: i.gv, price: i.old, ...(i.wallet !== undefined ? { wallet: i.wallet } : {}), expect: i.price }))); await catPrice(Object.fromEntries(own.map((i) => [i.gv!, i.old]))); }
}
async function promoPost(b: any) {
  const title = String(b.title || "").replace(/\s+/g, " ").trim().slice(0, 60), list = await items(), run = (await promos()).filter((p) => !p.done);
  if (!title) throw new Say("thiếu tiêu đề");
  const inp = (Array.isArray(b.items) ? b.items : []).slice(0, 8); if (!inp.length) throw new Say("chưa chọn món nào");
  const l: PItem[] = inp.map((x: any) => {
    const i = list.find((y) => y.id === x.id); if (!i) throw new Say("có món không còn bán, tải lại trang");
    const nm = String(x.nm || i.nm).replace(/\s+/g, " ").trim().slice(0, 70), price = x.price == null ? i.price : Math.round(+x.price);
    if (i.stock === 0) throw new Say(nm + ": đang hết hàng");
    if (!(price > 0) || price > i.price) throw new Say(`${nm}: giá giảm phải thấp hơn giá đang bán ${money(i.price)}`);
    if (price < i.price) {
      if (run.some((p) => p.items.some((z) => z.id === i.id && off(z)))) throw new Say(nm + ": đang có trong khuyến mãi khác");
      if (i.cost != null && price <= i.cost) throw new Say(`${nm}: giá giảm không cao hơn giá vốn ${money(i.cost)}`);
      if (i.ctv != null && price < i.ctv) throw new Say(`${nm}: giá giảm thấp hơn giá CTV ${money(i.ctv)}`);
    }
    return { id: i.id, nm, g: i.g, old: i.price, price, gv: i.gv, pid: i.pid, ...(i.pid && price < i.price ? { setM: price - i.cost! } : {}) };
  });
  const sale = l.some(off), end = sale ? Date.parse(`${b.end}T23:59:59+07:00`) : 0;
  if (sale && !(end > Date.now() && end < Date.now() + 92 * 864e5)) throw new Say("ngày hết hạn không hợp lệ");
  const m = /^data:image\/(?:png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(String(b.img || "")); if (!m || m[1].length > 4e6) throw new Say("ảnh bìa lỗi, tải lại trang rồi thử lại");
  const file = new Blob([Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))]), bt = await place();
  const p: Promo = { id: "k" + Date.now().toString(36), title, at: Date.now(), end, msg: 0, to: bt.to, items: l };
  // ghi lại trước khi đổi giá: lỡ đứt giữa chừng thì cron vẫn biết đường trả giá cũ
  const save = async () => put("grp_promo", { list: [p, ...(await promos()).filter((x) => x.id !== p.id)].slice(0, 30) });
  const drop = async () => put("grp_promo", { list: (await promos()).filter((x) => x.id !== p.id) });
  await save();
  try { await applyPromo(l); await save(); } catch (e) { await restore(l); await drop(); throw e; }
  const r = await tgFile(bt.token, "sendPhoto", "photo", file, { chat_id: String(bt.to), caption: caption(p), parse_mode: "HTML", reply_markup: buyKb(p, bt.shop) });
  if (!r.ok) { await restore(l); await drop(); throw new Say("Telegram không nhận bài, đã trả giá cũ: " + r.description); }
  p.msg = r.result.message_id; await save();
}
async function promoEnd(id: string) {
  const list = await promos(), p = list.find((x) => x.id === id && !x.done); if (!p) throw new Say("khuyến mãi này đã kết thúc");
  await restore(p.items); p.done = Date.now(); await put("grp_promo", { list });
  if (p.msg) { const b = await bots(await chatOf()); if (b.token) await tg(b.token, "editMessageCaption", { chat_id: p.to, message_id: p.msg, caption: caption(p), parse_mode: "HTML", reply_markup: buyKb(p, b.shop) }); }
}

/* thay ảnh + chữ + nút của bài đã đăng, ảnh lấy từ godnc.com/gi/kenh/ */
async function redraw(b: any) {
  const list = await promos(), p = list.find((x) => x.id === b.id); if (!p?.msg || !/^[\w-]+\.png$/.test(String(b.file))) throw new Say("không thấy bài");
  if (b.title) p.title = String(b.title).slice(0, 60);
  const bt = await place(), r = await tg(bt.token, "editMessageMedia", { chat_id: p.to, message_id: p.msg, media: { type: "photo", media: SITE + b.file, caption: caption(p), parse_mode: "HTML" }, reply_markup: buyKb(p, bt.shop) });
  if (!r.ok) throw new Say("Telegram: " + r.description);
  await put("grp_promo", { list });
}

/* ---------- tin ghim ---------- */
function menuKb(list: Item[], shop: string) {
  const pick = (g: string) => list.filter((i) => i.g === g && i.stock !== 0 && !noProfit(i)).sort((a, b) => a.price - b.price)[0];
  const l = GROUP.slice(0, 8).map(([, g]) => ({ g, i: pick(g) })).filter((x) => x.i);
  return { inline_keyboard: [...rows2(l.map((x) => ({ text: x.g, url: link(shop, x.i.id) }))), [{ text: "🛒 Xem tất cả", url: `https://t.me/${shop}?start=shop_f`, style: "success" }]] };
}
async function menuPost() {
  const b = await place(), kb = menuKb(await items(), b.shop), s = await stateOf();
  const r = await tg(b.token, "sendPhoto", { chat_id: b.to, photo: SITE + "menu.png", caption: "<b>Shop có gì?</b> Bấm tên món để xem giá.\nBảo hành ghi rõ ở từng gói. Kênh này chỉ đăng khi có khuyến mãi.", parse_mode: "HTML", reply_markup: kb });
  if (!r.ok) throw new Say("Telegram: " + r.description);
  const pin = await tg(b.token, "pinChatMessage", { chat_id: b.to, message_id: r.result.message_id, disable_notification: true });
  if (s.menu) await tg(b.token, "deleteMessage", { chat_id: s.menu.to, message_id: s.menu.id });   // chỉ xoá tin ghim cũ do chính chỗ này đăng
  s.menu = { id: r.result.message_id, to: b.to, kb: JSON.stringify(kb) }; await put("grp_state", s);
  return pin.ok ? "" : "chưa ghim được: " + pin.description;
}
/* đổi tên, ảnh, mô tả kênh (chạy 1 lần) */
async function brand() {
  const b = await place(), out: Record<string, string> = {}, ok = (r: any) => r.ok ? "ok" : String(r.description);
  const img = await fetch(SITE + "avatar.png"); out.photo = img.ok ? ok(await tgFile(b.token, "setChatPhoto", "photo", await img.blob(), { chat_id: String(b.to) })) : "chưa có ảnh trên web";
  out.title = ok(await tg(b.token, "setChatTitle", { chat_id: b.to, title: "Go Shop | Khuyến mãi" }));
  out.desc = ok(await tg(b.token, "setChatDescription", { chat_id: b.to, description: `ChatGPT, YouTube Premium, CapCut, Canva, Office… Kênh chỉ đăng khi có khuyến mãi.\nXem giá, mua, báo lỗi: @${b.shop}` }));
  return out;
}

/* ---------- kênh CTV: 1 tin bảng giá, tự sửa ---------- */
type CtvCh = { chat: string; msg?: number; txt?: string; err?: string };
const ctvCh = async (): Promise<CtvCh> => ({ chat: "@khohanggoshop", ...(await get<Partial<CtvCh>>("ctv_ch", {})) });
const kd = (n: number) => n % 1000 ? money(n) : `${(n / 1000).toLocaleString("vi-VN")}k`;
/* đúng món + đúng giá mà CTV thấy trong bot: hàng nguồn chưa đặt lời CTV thì không bán, hàng tự bán chưa có giá CTV thì theo giá lẻ.
   Giá đứng đầu dòng và là link mở món, tên món chữ thường (dễ dò, đỡ rối màu). Hãng chỉ có 1 món gom vào "Phần mềm khác". Tồn chỉ ghi khi còn ít. */
function ctvText(all: Item[], bot: string, min: number) {
  const l = all.map((i) => ({ ...i, c: i.ctv || i.price })).filter((i) => i.stock !== 0 && !(i.cost != null && i.c <= i.cost));
  const k = (g: string) => (GROUP.findIndex((x) => x[1] === g) + 100) % 100, cnt = (g: string) => l.filter((i) => i.g === g).length;
  const gs = [...new Set(l.map((i) => i.g))].sort((a, b) => k(a) - k(b)), big = gs.filter((g) => k(g) < 6 || cnt(g) > 1), rest = gs.filter((g) => !big.includes(g));
  const head = `<b>Bảng giá CTV</b>\nBấm vào giá để mua trong bot. Có sẵn thì giao ngay.${min > 0 ? `\nNạp ví từ ${kd(min)} là tự mở giá này.` : ""}`, out = [head]; let len = 220, cut = 0;
  for (const [t, set] of [...big.map((g) => [g, [g]] as [string, string[]]), ["Phần mềm khác", rest] as [string, string[]]]) {
    const rows: string[] = [];
    for (const i of l.filter((x) => set.includes(x.g)).sort((a, b) => k(a.g) - k(b.g) || a.c - b.c)) {
      let nm = i.nm; if (set.length === 1 && set[0] === t && nm.toLowerCase().startsWith(t.toLowerCase() + " ")) { nm = nm.slice(t.length + 1); nm = nm.charAt(0).toUpperCase() + nm.slice(1); }
      const low = i.stock != null && i.stock <= 3 ? `, còn ${i.stock}` : ""; len += nm.length + 12 + low.length;
      if (len > 3700) { cut++; continue; }
      rows.push(`<a href="${link(bot, i.id)}"><b>${kd(i.c)}</b></a>  ${esc(nm)}${low}`);
    }
    if (rows.length) { out.push(`<b>${esc(t)}</b>\n<blockquote>${rows.join("\n")}</blockquote>`); len += t.length + 2; }
  }
  if (cut) out.push(`Còn ${cut} món nữa, xem trong bot.`);
  const top = big.slice(0, 6).map((g) => ({ g, i: l.filter((x) => x.g === g).sort((a, b) => a.c - b.c)[0] }));
  const kb = { inline_keyboard: [...rows2(top.map((x) => ({ text: x.g, url: link(bot, x.i.id) }))), [{ text: "Mở bot, xem tất cả", url: `https://t.me/${bot}?start=shop_f`, style: "success" }]] };
  return { text: out.join("\n\n").replace(/<\/blockquote>\n\n/g, "</blockquote>\n"), n: l.length - cut, kb };
}
async function ctvInfo(all?: Item[]) {
  if (!CTV) throw new Say("thiếu CTV_BOT_TOKEN");
  const ch = await ctvCh(), me = await tg(CTV, "getMe", {}); if (!me.ok) throw new Say("bot CTV: " + me.description);
  const min = (await get<{ min?: number }>("ctv_cfg", {})).min ?? 200000, bot = me.result.username as string, t = ctvText(all || await items(), bot, min);
  return { ch, bot, id: me.result.id as number, ...t, body: { text: t.text, parse_mode: "HTML", link_preview_options: { url: SITE + "kho.png", prefer_large_media: true, show_above_text: true }, reply_markup: t.kb } };
}
async function ctvView() {
  const x = await ctvInfo(), m = await tg(CTV, "getChatMember", { chat_id: x.ch.chat, user_id: x.id });
  const can = m.ok && m.result.status === "administrator" && !!m.result.can_post_messages;
  return { ok: true, chat: x.ch.chat, bot: "@" + x.bot, can, why: can ? "" : m.ok ? "bot chưa là admin có quyền đăng bài" : String(m.description), pin: !!m.result?.can_edit_messages, live: !!x.ch.msg, err: x.ch.err || "", n: x.n, text: x.text };
}
async function ctvPost() {
  const x = await ctvInfo(); if (!x.n) throw new Say("không có món nào để đăng");
  const r = await tg(CTV, "sendMessage", { chat_id: x.ch.chat, ...x.body }); if (!r.ok) throw new Say("Telegram: " + r.description);
  const old = x.ch.msg; await put("ctv_ch", { chat: x.ch.chat, msg: r.result.message_id, txt: x.text });
  const pin = await tg(CTV, "pinChatMessage", { chat_id: x.ch.chat, message_id: r.result.message_id, disable_notification: true });
  if (old) await tg(CTV, "deleteMessage", { chat_id: x.ch.chat, message_id: old });   // chỉ xoá bảng giá cũ do chính chỗ này đăng
  return pin.ok ? "" : "Đã đăng nhưng chưa ghim được, cấp thêm quyền Sửa tin nhắn cho bot hoặc ghim tay";
}
/* ảnh, tên, mô tả cho kênh CTV + bot CTV (DNC bấm ở admin GI) */
async function ctvBrand() {
  const x = await ctvInfo(), chat = x.ch.chat, bad: string[] = [], ck = (t: string, r: any) => { if (!r.ok && !/not modified/i.test(r.description || "")) bad.push(`${t}: ${r.description}`); };
  const img = async (f: string) => { const r = await fetch(SITE + f); if (!r.ok) throw new Say("chưa có ảnh " + f + " trên web, đợi 2 phút rồi bấm lại"); return await r.blob(); };
  const [a, b] = await Promise.all([img("kho-avatar.jpg"), img("bot-avatar.jpg")]);
  ck("ảnh kênh", await tgFile(CTV, "setChatPhoto", "photo", a, { chat_id: chat }));
  ck("tên kênh", await tg(CTV, "setChatTitle", { chat_id: chat, title: "Go Shop | Kho CTV" }));
  ck("mô tả kênh", await tg(CTV, "setChatDescription", { chat_id: chat, description: `Bảng giá sỉ cho CTV, tự cập nhật giá và hàng.\nMua, nạp ví, xem đơn: @${x.bot}` }));
  ck("ảnh bot", await tgFile(CTV, "setMyProfilePhoto", "anh", b, { photo: { type: "static", photo: "attach://anh" } }));
  ck("tên bot", await tg(CTV, "setMyName", { name: "Go Shop | Bot CTV" }));
  ck("giới thiệu bot", await tg(CTV, "setMyDescription", { description: "Mua ChatGPT, YouTube, CapCut, Canva, Office… theo giá CTV.\n\nNạp ví một lần, chọn món, trả bằng ví. Hàng có sẵn giao ngay trong bot." }));
  ck("dòng ngắn bot", await tg(CTV, "setMyShortDescription", { short_description: `Giá sỉ cho CTV, giao tự động. Bảng giá: ${chat}` }));
  return bad.length ? "Chưa đổi được " + bad.join(" · ") : "";
}
async function ctvTick(all: Item[]) {
  if (!CTV || !all.length) return; const ch = await ctvCh(); if (!ch.msg) return;
  const x = await ctvInfo(all); if (!x.n || x.text === ch.txt) return;
  const r = await tg(CTV, "editMessageText", { chat_id: ch.chat, message_id: ch.msg, ...x.body });
  if (r.ok || /not modified/i.test(r.description)) await put("ctv_ch", { chat: ch.chat, msg: ch.msg, txt: x.text });
  else if (/not found|can't be edited/i.test(r.description)) await put("ctv_ch", { chat: ch.chat, err: "bảng giá trên kênh đã bị xoá, bấm Đăng lại" });
}

/* cron 10 phút: hết hạn thì trả giá · giữ đúng giá đã hứa khi nguồn đổi giá · ghi món giảm giá cho desk-bot · đổi nút tin ghim */
async function tick() {
  const errs: string[] = [];
  for (const p of (await promos()).filter((x) => !x.done && x.end && Date.now() > x.end)) try { await promoEnd(p.id); } catch (e) { errs.push(`${p.title}: ${(e as Error).message}`); }
  const run = await promos(), cache = await get<any>("dv_cache", {}); let ch = false;
  const fix: PItem[] = [];
  for (const p of run) if (!p.done) for (const i of p.items) if (i.pid && off(i)) {
    const c = (cache.list || []).find((x: any) => x.productId === i.pid); if (!c) continue;
    const m = Math.round(i.price - +c.price.amount); if (m <= 0) errs.push(`${i.nm}: giá vốn đã lên ${money(+c.price.amount)}, khuyến mãi không còn lời`);
    if (Math.max(0, m) !== i.setM) fix.push(i);
  }
  if (fix.length) await dvSet((o) => { for (const i of fix) { const e = o[i.pid!]; if (e?.m !== i.setM) continue; const c = cache.list.find((x: any) => x.productId === i.pid); e.m = i.setM = Math.max(0, Math.round(i.price - +c.price.amount)); ch = true; } return ch; });
  if (ch) await put("grp_promo", { list: run });
  const s = await stateOf(), list = await items();
  for (const i of list) {   // chỉ tính khi giá bán do DNC hạ (giá nguồn tự lên xuống thì bỏ qua)
    const w = s.pr[i.id], a = i.cost != null ? i.price - i.cost : i.price, np = noProfit(i);
    if (w && !np && !w.np && a < w.a && i.price < w.p) s.drops.push({ t: Date.now(), id: i.id, old: w.p });
    s.pr[i.id] = { p: i.price, a, np };
  }
  s.drops = s.drops.filter((x) => Date.now() - x.t < 14 * 864e5).slice(-200);
  if (s.menu && list.length) {
    const b = await bots(await chatOf()), kb = menuKb(list, b.shop), j = JSON.stringify(kb);
    if (j !== s.menu.kb) { const r = b.token ? await tg(b.token, "editMessageReplyMarkup", { chat_id: s.menu.to, message_id: s.menu.id, reply_markup: kb }) : { ok: false, description: "không có bot" }; if (r.ok || /not modified/.test(r.description)) s.menu.kb = j; else if (/not found|can't be edited/i.test(r.description)) s.menu = undefined; }
  }
  try { await ctvTick(list); } catch (e) { errs.push("kênh CTV: " + (e as Error).message); }
  s.err = errs.join(" · "); s.at = Date.now(); await put("grp_state", s);
  return { ok: true, err: s.err };
}
async function view() {
  const [s, list, run, chat] = await Promise.all([stateOf(), items(), promos(), chatOf()]), b = await bots(chat);
  return { ok: true, v: 2, chat, bot: b.name, where: b.where, err: s.err || "", menu: !!s.menu, promos: run.slice(0, 12), items: list.map((i) => ({ id: i.id, name: i.name, nm: i.nm, g: i.g, price: i.price, cost: i.cost, ctv: i.ctv, stock: i.stock, np: noProfit(i) })) };
}

Deno.serve(async (req) => {
  const J = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return J({ ok: false }, 405);
  try {
    const b = await req.json().catch(() => ({})), pass = Deno.env.get("TF_PASS") || "", hk = req.headers.get("x-key") || "";
    const admin = !!pass && b.pass === pass;
    const cron = !admin && !!hk && hk === (await get<{ k?: string }>("grp_key", {})).k;
    if (!admin && !cron) return J({ ok: false, error: "sai mật khẩu" }, 403);
    if (b.op === "tick") return J(await tick());
    if (b.op === "get") return J(await view());
    if (b.op === "brand") return J({ ok: true, out: await brand() });
    if (b.op === "menu") { const note = await menuPost(); return J({ ...(await view()), note }); }
    if (b.op === "redraw") { await redraw(b); return J({ ok: true }); }
    if (!admin) return J({ ok: false, error: "Chỉ admin" }, 403);
    if (b.op === "promo") { await promoPost(b); return J(await view()); }
    if (b.op === "ctv_get") return J(await ctvView());
    if (b.op === "ctv_post") { const note = await ctvPost(); return J({ ...(await ctvView()), note }); }
    if (b.op === "ctv_brand") { const note = await ctvBrand(); return J({ ...(await ctvView()), note }); }
    if (b.op === "end") { await promoEnd(String(b.id || "")); return J(await view()); }
    return J({ ok: false, error: "op?" });
  } catch (e) { if (e instanceof Say) return J({ ok: false, error: e.message }); console.error(e); return J({ ok: false, error: (e as Error).message }, 500); }
});
