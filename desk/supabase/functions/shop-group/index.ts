// Edge Function "shop-group": kênh Telegram Go Shop. Chỉ đăng khi DNC bấm ở godnc.com/gi/admin.html › Đăng Telegram. KHÔNG tự đăng khi hàng về hay đổi giá (DNC chốt 27/12/2026).
// - Khuyến mãi: chọn món, giá giảm, ngày hết hạn → đổi giá thật (web + bot) → đăng 1 bài kèm ảnh → hết hạn tự trả giá cũ, ghi "đã hết" vào bài.
// - Tin ghim "Shop có gì?": nút từng món mở bot bán hàng; cron tự đổi nút khi gói hết hàng / ngừng bán.
// Tắt "Verify JWT". Secrets dùng chung: CUS_BOT_TOKEN, TG_BOT_TOKEN, TF_PASS. Đọc hàng từ desk_docs (dv_cache, dv_cfg, gi_cat) do desk-bot cập nhật mỗi 10 phút.
// Gọi: cron {op:"tick"} kèm header x-key (desk_docs grp_key) · admin GI {pass, op}
// desk_docs settings: grp_cfg {chat} · grp_state {pr, drops, menu} (desk-bot đọc drops để báo khách bấm 🔔) · grp_promo {list} · ctv_ch {chat, msg, txt}
// - Kênh CTV (@khohanggoshop): 1 tin ghim bảng giá CTV do bot CTV đăng khi DNC bấm; cron sửa chính tin đó khi giá / tồn đổi, không đăng bài mới.
// - Nhắn qua bot (op bc_*): DNC soạn 1 tin → gửi cho khách lẻ (bot khách) và / hoặc CTV (bot CTV), mỗi nhóm thấy giá của mình. Chỉ gửi khi DNC bấm.
//   desk_docs: bcast_<id> = 1 đợt gửi (đủ danh sách nhận + đang tới đâu) · bc_off {at, off, block} = ai đã tắt tin, ai chặn bot · bcstat_<id> = khách làm gì sau tin (giữ riêng vì cuslog chỉ có 60 dòng)
import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default);
const OWNER_EMAIL = (Deno.env.get("DESK_OWNER_EMAIL") || "dncryptox@gmail.com").toLowerCase();
const CORS = { "Access-Control-Allow-Origin": "https://godnc.com", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const CUS = Deno.env.get("CUS_BOT_TOKEN") || "", DESK = Deno.env.get("TG_BOT_TOKEN") || "", CTV = Deno.env.get("CTV_BOT_TOKEN") || "";

type State = { pr: Record<string, { p: number; a: number; np: boolean }>; drops: { t: number; id: string; old: number }[]; menu?: { id: number; to: string | number; kb: string }; err?: string; at?: number };
type Item = { id: string; name: string; nm: string; g: string; price: number; cost: number | null; ctv: number | null; stock: number | null; gv?: string; pid?: string };
type PItem = { id: string; nm: string; g: string; old: number; price: number; gv?: string; wallet?: number | null; pid?: string; prevM?: number | null; setM?: number; raw?: number | null };   // old = price: món đăng giá thường, không đổi giá
type Promo = { id: string; title: string; at: number; end: number; msg: number; to: string | number; items: PItem[]; done?: number; ctv?: boolean };   // ctv: giảm giá CTV (old, price, prevM, setM là số của CTV), không có bài trên kênh khách; để chung grp_promo thì desk-bot không đổi nguồn các món này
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
async function giPrice(list: unknown[], fn = "promo_price"): Promise<{ gv: string; old: number; wallet: number | null; raw?: number | null }[]> {
  if (!list.length) return [];
  const sec = (await get<{ secret?: string }>("gi_link", {})).secret; if (!sec) throw new Error("chưa nối GI (gi_link)");
  const r = await fetch(`${GI_URL}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: GI_ANON, Authorization: `Bearer ${GI_ANON}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_secret: sec, p_items: list }) });
  const j = await r.json().catch(() => null);
  if (!r.ok) { const m = String(j?.message || r.status); throw /BELOW_COST/.test(m) ? new Say("giá giảm không cao hơn giá vốn: " + m.slice(11)) : /NOT_LOWER/.test(m) ? new Say("giá giảm phải thấp hơn giá đang bán: " + m.slice(10)) : new Error(`GI ${fn}: ` + m); }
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
async function catPrice(ch: Record<string, number | null>, ctv = false) {   // gi_cat là bản nhớ của desk-bot: sửa theo để lượt sau không đọc giá cũ
  const c = await get<any>("gi_cat", null); if (!c?.cat) return;
  for (const p of c.cat) for (const v of p.vars || []) if (v.gv in ch) { const n = ch[v.gv]; if (!ctv) v.price = n; else if (n) v.ctv = n; else delete v.ctv; }
  await put("gi_cat", c);
}
async function applyPromo(l: PItem[], ctv = false) {
  const own = l.filter((i) => i.gv && off(i)), api = l.filter((i) => i.pid && off(i)), k = ctv ? "c" : "m";
  if (ctv) { if (own.length) for (const x of await giPrice(own.map((i) => ({ gv: i.gv, ctv: i.price })), "promo_ctv")) { const i = own.find((y) => y.gv === x.gv); if (i) { i.old = x.old; i.raw = x.raw ?? null; } } }
  else {
    const r = await giPrice([...own.map((i) => ({ gv: i.gv, price: i.price })), ...api.map((i) => ({ pid: i.pid, price: i.price }))]);
    for (const i of own) { const x = r.find((y) => y.gv === i.gv); if (x) { i.old = x.old; i.wallet = x.wallet; } }
  }
  if (own.length) await catPrice(Object.fromEntries(own.map((i) => [i.gv!, i.price])), ctv);
  if (api.length) await dvSet((o) => { for (const i of api) { i.prevM = o[i.pid!]?.[k] ?? null; o[i.pid!] = { ...(o[i.pid!] || {}), [k]: i.setM }; } return true; });
}
/* trả giá cũ; món nào DNC đã tự đổi giá giữa chừng thì giữ nguyên giá DNC đặt */
async function restore(l: PItem[], ctv = false) {
  const own = l.filter((i) => i.gv && off(i)), api = l.filter((i) => i.pid && off(i)), k = ctv ? "c" : "m", back: PItem[] = [];
  if (api.length) await dvSet((o) => {
    for (const i of api) { const e = o[i.pid!]; if (!e || e[k] !== i.setM) continue; if (i.prevM == null) delete e[k]; else e[k] = i.prevM; if (e.m == null && e.c == null) delete o[i.pid!]; back.push(i); }
    return back.length > 0;
  });
  if (!own.length) return;
  if (ctv) await giPrice(own.map((i) => ({ gv: i.gv, ctv: i.raw === undefined ? i.old : i.raw, expect: i.price })), "promo_ctv");
  else await giPrice(own.map((i) => ({ gv: i.gv, price: i.old, ...(i.wallet !== undefined ? { wallet: i.wallet } : {}), expect: i.price })));
  // chỉ sửa bản nhớ khi nó còn đúng giá khuyến mãi (DNC đổi giữa chừng thì thôi)
  const cat = (await get<any>("gi_cat", {})).cat || [], cur = (gv: string) => cat.flatMap((p: any) => p.vars || []).find((v: any) => v.gv === gv)?.[ctv ? "ctv" : "price"], ok = own.filter((i) => cur(i.gv!) === i.price);
  if (ok.length) await catPrice(Object.fromEntries(ok.map((i) => [i.gv!, ctv ? (i.raw === undefined ? i.old : i.raw) : i.old])), ctv);
}
async function promoPost(b: any) {
  const title = String(b.title || "").replace(/\s+/g, " ").trim().slice(0, 60), list = await items(), run = (await promos()).filter((p) => !p.done && !p.ctv);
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
  await restore(p.items, p.ctv); p.done = Date.now(); await put("grp_promo", { list });
  if (p.ctv) later(items().then(ctvTick));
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
const saleOf = (l: Promo[], id: string, price: number, ctv: boolean) => { const p = l.find((x) => !x.done && x.end > Date.now() && !!x.ctv === ctv && x.items.some((z) => z.id === id && off(z) && z.price === price)); return p && { end: p.end, old: p.items.find((z) => z.id === id)!.old }; };
const saleNote = (l: Promo[], id: string, price: number) => { const x = saleOf(l, id, price, true); return x ? `, giảm từ ${kd(x.old)} đến ${dm(x.end)}` : ""; };
type CtvCh = { chat: string; msg?: number; txt?: string; err?: string };
const ctvCh = async (): Promise<CtvCh> => ({ chat: "@khohanggoshop", ...(await get<Partial<CtvCh>>("ctv_ch", {})) });
const kd = (n: number) => n % 1000 ? money(n) : `${(n / 1000).toLocaleString("vi-VN")}k`;
/* đúng món + đúng giá mà CTV thấy trong bot: hàng nguồn chưa đặt lời CTV thì không bán, hàng tự bán chưa có giá CTV thì theo giá lẻ.
   Giá đứng đầu dòng và là link mở món, tên món chữ thường (dễ dò, đỡ rối màu). Hãng chỉ có 1 món gom vào "Phần mềm khác". Tồn chỉ ghi khi còn ít. */
function ctvText(all: Item[], bot: string, min: number, sale: Promo[] = []) {
  const l = all.map((i) => ({ ...i, c: i.ctv || i.price })).filter((i) => i.stock !== 0 && !(i.cost != null && i.c <= i.cost));
  const k = (g: string) => (GROUP.findIndex((x) => x[1] === g) + 100) % 100, cnt = (g: string) => l.filter((i) => i.g === g).length;
  const gs = [...new Set(l.map((i) => i.g))].sort((a, b) => k(a) - k(b)), big = gs.filter((g) => k(g) < 6 || cnt(g) > 1), rest = gs.filter((g) => !big.includes(g));
  const head = `<b>Bảng giá CTV</b>\nBấm vào giá để mua trong bot. Có sẵn thì giao ngay.${min > 0 ? `\nNạp ví từ ${kd(min)} là tự mở giá này.` : ""}`, out = [head]; let len = 220, cut = 0;
  for (const [t, set] of [...big.map((g) => [g, [g]] as [string, string[]]), ["Phần mềm khác", rest] as [string, string[]]]) {
    const rows: string[] = [];
    for (const i of l.filter((x) => set.includes(x.g)).sort((a, b) => k(a.g) - k(b.g) || a.c - b.c)) {
      let nm = i.nm; if (set.length === 1 && set[0] === t && nm.toLowerCase().startsWith(t.toLowerCase() + " ")) { nm = nm.slice(t.length + 1); nm = nm.charAt(0).toUpperCase() + nm.slice(1); }
      const low = (i.stock != null && i.stock <= 3 ? `, còn ${i.stock}` : "") + saleNote(sale, i.id, i.c); len += nm.length + 12 + low.length;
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
  const min = (await get<{ min?: number }>("ctv_cfg", {})).min ?? 200000, bot = me.result.username as string, t = ctvText(all || await items(), bot, min, await promos());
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

/* ---------- nhắn khách qua bot ----------
   Không gửi cho: người đã bấm 🔕, người đã chặn bot, người đang chờ fix lỗi. Ai có ở cả 2 bot thì chỉ nhận 1 tin, bên bot CTV.
   Tiến độ ghi TRƯỚC khi gửi từng mẻ: đứt giữa chừng thì cron gửi tiếp phần còn lại, không ai nhận 2 lần. */
const CTV_BASE = 1e15, OWNER_CHAT = Deno.env.get("TG_CHAT_ID") || "1134598172";
type Who = "le" | "ctv" | "moi";   // moi = vào bot CTV nhưng chưa mở giá CTV
type Bc = { id: string; at: number; text: string; items: { id: string; nm: string }[]; aud: string[]; ph?: Ph; msg: Partial<Record<Who, unknown>>; to: { c: string; w: Who }[]; i: number; ok: number; block: number; fail: number; err?: string; st: "hold" | "run" | "done" | "stop"; lease: number; rev: number };
type Ph = { cus?: string; ctv?: string };   // file_id ảnh kèm tin, mỗi bot một mã riêng
type BcOff = { at: number; off: Record<string, number>; block: Record<string, number> };
const real = (c: string | number) => +c >= CTV_BASE ? String(+c - CTV_BASE) : String(c);
const later = (p: Promise<unknown>) => { const q = p.catch((e) => console.error("bc", e)); (globalThis as any).EdgeRuntime?.waitUntil?.(q); };
/* sửa có điều kiện: chỉ ghi khi bản ghi chưa bị nơi khác sửa (nút Dừng, cron, 2 lượt chạy song song). fn trả null = thôi */
async function bcEdit(id: string, fn: (j: Bc) => Bc | null): Promise<Bc | null> {
  for (let n = 0; n < 8; n++) {
    const j = await get<Bc | null>("bcast_" + id, null); if (!j) return null;
    const old = j.rev, k = fn(j); if (!k) return null; k.rev = old + 1;
    const { data, error } = await db.from("desk_docs").update({ data: k, updated_at: new Date().toISOString() }).eq("user_id", await owner()).eq("kind", "settings").eq("key", "bcast_" + id).eq("data->>rev", String(old)).select("key");
    if (error) throw new Error(error.message); if (data?.length) return k;
  }
  throw new Error("bận, thử lại");
}
async function bcList(n = 8): Promise<Bc[]> {
  const { data, error } = await db.from("desk_docs").select("data").eq("user_id", await owner()).eq("kind", "settings").like("key", "bcast\\_%").order("key", { ascending: false }).limit(n);
  if (error) throw new Error(error.message); return (data || []).map((x) => x.data as Bc);
}
/* ai đã bấm 🔕: đọc từ lịch sử trò chuyện (bot khách ghi mọi lần bấm), nhớ lại vào bc_off vì lịch sử chỉ giữ 60 dòng */
async function bcOff(): Promise<BcOff> {
  const o = await get<BcOff>("bc_off", { at: 0, off: {}, block: {} }), now = Date.now();
  let ch = false;
  for (let from = 0; ; from += 500) {
    const { data, error } = await db.from("desk_docs").select("key,data").eq("user_id", await owner()).eq("kind", "settings").like("key", "cuslog\\_%").gt("updated_at", new Date(Math.max(0, o.at - 12e4)).toISOString()).order("key").range(from, from + 499);
    if (error) throw new Error(error.message);
    for (const r of data || []) for (const l of (Array.isArray(r.data) ? r.data : []) as { t: number; d: string; x: string }[])
      if ((l.d === "in" && l.x.startsWith("[bấm] 🔕")) || (l.d === "out" && l.x.startsWith("🔕 Đã tắt"))) { const k = real(r.key.slice(7)); if (l.t > (o.off[k] || 0)) { o.off[k] = l.t; ch = true; } }
    if ((data || []).length < 500) break;
  }
  if (ch || now - o.at > 6 * 36e5) { o.at = now; await put("bc_off", o); }
  return o;
}
async function bcWho() {
  const [cus, dv, pr, o, cc] = await Promise.all([get<any>("cus_bot", null), get<any>("dv_cfg", {}), get<any>("cus_promo", {}), bcOff(), get<{ min?: number }>("ctv_cfg", {})]);
  if (!cus?.users) throw new Error("không đọc được danh sách khách");
  const isCtv = new Set<string>((dv.ctv || []).map((x: any) => String(x.chat))), wait = new Set<string>(), subs: Record<string, number> = {}, min = cc.min ?? 200000;
  for (const s of Object.values(cus.subs || {}) as any[]) if (s.pending && (s.kind || "report") === "report") wait.add(real(s.chat));
  for (const [k, v] of Object.entries(pr.sub || {}) as [string, any][]) subs[real(k)] = Math.max(subs[real(k)] || 0, v.at || 0);
  const chats = Object.keys(cus.users).filter((c) => +c > 0), inCtv = new Set(chats.filter((c) => +c >= CTV_BASE).map(real)), to: { c: string; w: Who }[] = [], skip = { off: 0, wait: 0, block: 0 };
  for (const c of chats) {
    const r = real(c), viaCtv = +c >= CTV_BASE; if (!viaCtv && inCtv.has(r)) continue;
    if (o.off[r] && !((subs[r] || 0) > o.off[r])) { skip.off++; continue; }   // bấm bật lại sau khi tắt thì nhận lại
    if ((o.block[c] || 0) > (cus.users[c].at || 0)) { skip.block++; continue; }
    if (wait.has(r)) { skip.wait++; continue; }
    to.push({ c, w: isCtv.has(r) ? "ctv" : viaCtv ? (min > 0 ? "moi" : "ctv") : "le" });
  }
  return { to, skip, min };
}
const bcIs = (w: Who, aud: string[]) => aud.includes(w === "le" ? "le" : "ctv");
/* nội dung theo nhóm: khách lẻ thấy giá lẻ (đang khuyến mãi thì gạch giá cũ), CTV thấy giá CTV */
async function bcMsg(b: any, min: number, sl: Promo[] = []) {   // sl: các mức giảm giá sắp áp dụng
  const text = String(b.text || "").trim().slice(0, 1500), aud = (Array.isArray(b.aud) ? b.aud : []).filter((x: string) => x === "le" || x === "ctv") as string[];
  if (!text) throw new Say("chưa viết nội dung"); if (!aud.length) throw new Say("chưa chọn người nhận");
  const [all, run] = await Promise.all([items(), promos()]), ids = [...new Set((Array.isArray(b.items) ? b.items : []).map(String))].slice(0, 8) as string[];
  const l = ids.map((id) => { const i = all.find((y) => y.id === id); if (!i) throw new Say("có món không còn bán, tải lại trang"); if (i.stock === 0) throw new Say(i.nm + ": đang hết hàng"); return i; });
  const mk = async (w: Who) => {
    const tk = w === "le" ? CUS : CTV, me = await tg(tk, "getMe", {}); if (!me.ok) throw new Say(`bot ${w === "le" ? "khách" : "CTV"}: ${me.description}`);
    const bot = me.result.username, rows: string[] = [], kb: unknown[][] = [];
    for (const i of l) {
      // CTV chưa có giá riêng thì ăn theo giá lẻ, kể cả lúc giá lẻ đang giảm
      const cut = (ctv: boolean) => { const q = sl.find((x) => !!x.ctv === ctv), c = q?.items.find((x) => x.id === i.id); return c && { end: q!.end, old: c.old, price: c.price }; };
      const own = w !== "le" && (!!i.ctv || !!cut(true)), c = cut(own), p = c?.price ?? (own ? i.ctv! : i.price); if (i.cost != null && p <= i.cost) throw new Say(`${i.nm}: chưa đặt lời ${w === "le" ? "giá lẻ" : "giá CTV"}, bỏ món này hoặc đặt giá trước`);
      const z = c || saleOf(run, i.id, p, own);
      rows.push(`<b>${esc(i.nm)}</b>\n${z ? `<s>${money(z.old)}</s> ` : ""}<b>${money(p)}</b>${z ? `, đến hết ${dm(z.end)}` : ""}`);
      kb.push([{ text: `🛒 ${i.nm}`.slice(0, 60), url: link(bot, i.id) }]);
    }
    if (!l.length) kb.push([{ text: "🛒 Xem hàng và giá", url: `https://t.me/${bot}?start=shop_f` }]);
    kb.push([{ text: "🔕 Tắt tin khuyến mãi", callback_data: "km:off" }]);
    return { text: [esc(text), ...(rows.length ? [rows.join("\n\n")] : []), ...(w === "moi" && l.length ? [`Đây là giá CTV. Nạp ví từ ${kd(min)} là tự mở giá này.`] : [])].join("\n\n"), parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: kb } };
  };
  const ws: Who[] = [...(aud.includes("le") ? ["le" as Who] : []), ...(aud.includes("ctv") ? ["ctv" as Who, ...(min > 0 ? ["moi" as Who] : [])] : [])], msg: Partial<Record<Who, any>> = {};
  for (const w of ws) msg[w] = await mk(w);
  return { text, aud, msg, items: l.map((i) => ({ id: i.id, nm: i.nm })) };
}
/* ảnh kèm tin: gửi 1 lần vào chat của DNC để lấy file_id rồi xoá ngay, sau đó cả đợt dùng lại mã này */
function bcImg(b: any, msg: Partial<Record<Who, any>>): Blob | null {
  if (!b.img) return null;
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(b.img)); if (!m || m[1].length > 6e6) throw new Say("hình lỗi hoặc quá nặng, dán lại hình khác");
  const n = Math.max(...Object.values(msg).map((x) => String(x.text).replace(/<[^>]+>/g, "").replace(/&(?:amp|lt|gt);/g, "x").length));
  if (n > 1024) throw new Say(`tin kèm hình tối đa 1024 ký tự, đang ${n}, rút bớt chữ hoặc bỏ hình`);
  return new Blob([Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0))], { type: "image/jpeg" });
}
async function bcUp(file: Blob, need: (keyof Ph)[]): Promise<Ph> {
  const ph: Ph = {};
  await Promise.all(need.map(async (k) => {
    const tk = k === "cus" ? CUS : CTV, r = await tgFile(tk, "sendPhoto", "photo", file, { chat_id: OWNER_CHAT, disable_notification: true });
    if (!r.ok) throw new Say(`bot ${k === "cus" ? "khách" : "CTV"} không nhận hình: ${r.description}`);
    ph[k] = r.result.photo.at(-1).file_id; await tg(tk, "deleteMessage", { chat_id: OWNER_CHAT, message_id: r.result.message_id });
  }));
  return ph;
}
const bcPay = (m: any, photo?: string) => photo ? { photo, caption: m.text, parse_mode: m.parse_mode, reply_markup: m.reply_markup } : m;
async function bcSend1(c: string, msg: any, ph?: Ph): Promise<any> {
  const photo = ph?.[+c >= CTV_BASE ? "ctv" : "cus"], body = bcPay(msg, photo);
  for (let n = 0; ; n++) {
    const r = await fetch(`https://api.telegram.org/bot${+c >= CTV_BASE ? CTV : CUS}/${photo ? "sendPhoto" : "sendMessage"}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: +real(c), ...body }), signal: AbortSignal.timeout(15000) }).then((x) => x.json()).catch(() => ({ ok: false, description: "mất kết nối Telegram" }));
    if (r.error_code === 429 && n < 2) { await new Promise((d) => setTimeout(d, Math.min(20, r.parameters?.retry_after || 2) * 1000)); continue; }
    if (r.ok) try { const k = "cuslog_" + c, l = await get<any[]>(k, []); l.push({ t: Date.now(), d: "out", x: (photo ? "[hình] " : "") + String(msg.text).replace(/<[^>]+>/g, "").slice(0, 400) }); await put(k, l.slice(-60)); } catch (e) { console.error("bc log", e); }
    return r;
  }
}
async function bcRun(id: string) {
  for (;;) {
    let part: Bc["to"] = [];
    const j = await bcEdit(id, (x) => { if (x.st !== "run") return null; part = x.to.slice(x.i, x.i + 10); x.i += part.length; x.lease = Date.now(); if (!part.length) x.st = "done"; return x; });
    if (!j || !part.length) return;
    const t0 = Date.now(), res = await Promise.all(part.map((p) => bcSend1(p.c, j.msg[p.w], j.ph))), blk = part.filter((_, n) => !res[n].ok && /blocked|deactivated|chat not found|can't initiate/i.test(res[n].description || "")), good = res.filter((r) => r.ok).length;
    const bad = res.find((r, n) => !r.ok && !blk.includes(part[n]));
    await bcEdit(id, (x) => { x.ok += good; x.block += blk.length; x.fail += part.length - good - blk.length; if (bad) x.err = String(bad.description).slice(0, 150); return x; });
    if (blk.length) { const o = await get<BcOff>("bc_off", { at: 0, off: {}, block: {} }); for (const p of blk) o.block[p.c] = Date.now(); await put("bc_off", o); }
    await new Promise((d) => setTimeout(d, Math.max(0, 600 - (Date.now() - t0))));   // Telegram cho ~30 tin/giây
  }
}
async function bcView() {
  const [w, l] = await Promise.all([bcWho(), bcList()]), bs = await bsGet(l.map((j) => j.id));
  return { ok: true, pic: 1, le: w.to.filter((x) => x.w === "le").length, ctv: w.to.filter((x) => x.w !== "le").length, skip: w.skip, min: w.min, jobs: l.map((j) => ({ id: j.id, at: j.at, text: j.text, img: !!j.ph, items: j.items, aud: j.aud, n: j.to.length, i: j.i, ok: j.ok, block: j.block, fail: j.fail, err: j.err || "", stat: bsSum(bs[j.id]), st: j.st === "hold" ? "stop" : j.st })) };
}
/* ---------- khách làm gì sau tin ----------
   Đọc cuslog_* (khách bấm / nhắn gì) và đơn trong cus_bot, tính 7 ngày sau mỗi đợt. Khách nhận nhiều đợt thì việc họ làm tính cho đợt gần nhất trước đó.
   Chỉ gộp thêm, chạy lại bao nhiêu lần cũng ra cùng số. Người = mã Telegram thật (bot khách và bot CTV gộp một). */
const BS_DAYS = 7 * 864e5;
type BsP = { t: number; buy?: number; off?: number; ask?: number; see?: number; v?: string[] };   // lần đầu: vào bot, bấm nút mua trong tin, tắt tin, hỏi / báo lỗi, xem hàng; v = món đã mở
type BsO = { ma: string; c: string; t: number; nm: string; p: number; paid: boolean; hit: boolean };   // hit = đúng món trong tin
type BsS = { at: number; p: Record<string, BsP>; o: BsO[] };
type BsJ = Pick<Bc, "id" | "at" | "items"> & { to: { c: string }[] };
function bsRow(x: string, items: { id: string }[]): "buy" | "off" | "see" | "" | "ask" {
  if (x.startsWith("[bấm] 🔕")) return "off";
  const st = /^\/start(?:\s+(\S+))?/.exec(x);
  if (st) return !st[1] ? "" : items.some((i) => st[1] === "p_" + i.id.replace(".", "_")) || (!items.length && st[1] === "shop_f") ? "buy" : /^(p_|shop)/.test(st[1]) ? "see" : "";
  if (/^🛒/.test(x) || /^\[bấm\] .*(\(\d+\)|\d{3}đ( · .*)?)$/s.test(x)) return "see";
  return /^\[bấm\] (◀️|🔔|✅|💳|\d+$)|^💰|^📋/.test(x) ? "" : "ask";
}
const bsItem = (x: string) => /^\[bấm\] (.+?) · [\d.]+đ/s.exec(x)?.[1].replace(/^[^\p{L}\d]+/u, "").trim();
function bsCalc(jobs: BsJ[], old: Record<string, BsS>, logs: { c: string; l: { t: number; d: string; x: string }[] }[], orders: Record<string, any>, skip: string, now: number): Record<string, BsS> {
  const js = [...jobs].sort((a, b) => b.at - a.at), who = new Map(js.map((j) => [j.id, new Set(j.to.map((x) => real(x.c)))])), out: Record<string, BsS> = {};
  for (const j of js) out[j.id] = { at: now, p: structuredClone(old[j.id]?.p || {}), o: [] };
  const of = (c: string, t: number) => { const j = c === skip ? undefined : js.find((y) => y.at < t && who.get(y.id)!.has(c)); return j && t < j.at + BS_DAYS ? j : undefined; };
  for (const { c, l } of logs) for (const e of l) {
    if (e.d !== "in") continue; const j = of(c, e.t); if (!j) continue;
    const p = out[j.id].p[c] ||= { t: e.t }, k = bsRow(e.x, j.items); p.t = Math.min(p.t, e.t);
    if (k) p[k] = Math.min(p[k] || Infinity, e.t);
    const m = bsItem(e.x) || (k === "buy" ? (j.items as { id: string; nm?: string }[]).find((i) => e.x.includes("p_" + i.id.replace(".", "_")))?.nm : ""); if (m && !(p.v ||= []).includes(m) && p.v.length < 8) p.v.push(m);
  }
  for (const [ma, o] of Object.entries(orders)) {
    if (o.type === "nap" || o.refunded || o.st === "cancel") continue; const c = real(o.chat), j = of(c, o.at); if (!j) continue;
    out[j.id].o.push({ ma, c, t: o.at, nm: o.pack, p: o.price, paid: !["wait", "check"].includes(o.st), hit: j.items.some((i) => i.id === o.packId) });
  }
  return out;
}
const bsSum = (s?: BsS) => { if (!s) return null; const p = Object.values(s.p), n = (k: keyof BsP) => p.filter((x) => x[k]).length, pd = s.o.filter((x) => x.paid), hit = pd.filter((x) => x.hit), sum = (l: BsO[]) => l.reduce((a, x) => a + x.p, 0); return { at: s.at, act: p.length, buy: n("buy"), see: p.filter((x) => x.see || x.buy).length, ask: n("ask"), off: n("off"), hit: hit.length, hitSum: sum(hit), oth: pd.length - hit.length, othSum: sum(pd.filter((x) => !x.hit)) }; };
async function bsGet(ids: string[]): Promise<Record<string, BsS>> {
  if (!ids.length) return {};
  const { data, error } = await db.from("desk_docs").select("key,data").eq("user_id", await owner()).eq("kind", "settings").in("key", ids.map((i) => "bcstat_" + i));
  if (error) throw new Error(error.message); return Object.fromEntries((data || []).map((x) => [x.key.slice(7), x.data as BsS]));
}
async function bsRun() {
  const now = Date.now(), jobs = (await bcList(30)).filter((j) => j.st !== "hold" && now - j.at < BS_DAYS + 36e5); if (!jobs.length) return;
  const old = await bsGet(jobs.map((j) => j.id)), from = Math.min(...jobs.map((j) => old[j.id] ? old[j.id].at - 18e5 : j.at)), logs: Parameters<typeof bsCalc>[2] = [];   // lùi 30 phút cho chắc
  for (let k = 0; ; k += 300) {
    const { data, error } = await db.from("desk_docs").select("key,data").eq("user_id", await owner()).eq("kind", "settings").like("key", "cuslog\\_%").gt("updated_at", new Date(from).toISOString()).order("key").range(k, k + 299);
    if (error) throw new Error(error.message); for (const r of data || []) if (Array.isArray(r.data)) logs.push({ c: real(r.key.slice(7)), l: r.data }); if ((data || []).length < 300) break;
  }
  const cus = await get<any>("cus_bot", null); if (!cus?.users) throw new Error("không đọc được đơn của bot");
  const res = bsCalc(jobs, old, logs, cus.orders || {}, real(OWNER_CHAT), now);
  await Promise.all(Object.entries(res).map(([id, s]) => put("bcstat_" + id, s)));
}
const bcId = (b: any) => { const id = String(b.id || ""); if (!/^\d{13}$/.test(id)) throw new Say("không thấy đợt này"); return id; };
/* danh sách khách có động tĩnh sau 1 đợt: xem mà chưa mua đứng đầu */
async function bsView(b: any) {
  const id = bcId(b); await bsRun(); const [s, cus, j] = await Promise.all([bsGet([id]).then((x) => x[id]), get<any>("cus_bot", {}), get<Bc | null>("bcast_" + id, null)]); if (!s || !j) throw new Say("đợt này chưa có số liệu");
  const via = new Map(j.to.map((x) => [real(x.c), x.c])), us = cus.users || {};
  const list = [...new Set([...Object.keys(s.p), ...s.o.map((x) => x.c)])].map((c) => {
    const p = s.p[c] || { t: 0 }, o = s.o.filter((x) => x.c === c), u = us[c] || us[String(+c + CTV_BASE)] || {}, u2 = us[String(+c + CTV_BASE)] || {}, paid = o.some((x) => x.paid);
    return { c: via.get(c), id: c, name: String(u.name || "Khách").replace(/\s*@\S+$/, "").trim() || "Khách", user: u.user || u2.user || "", zalo: u.zalo || u2.zalo || "", t: p.t || o[0]?.t, buy: !!p.buy, see: !!(p.see || p.buy), ask: !!p.ask, off: !!p.off, v: p.v || [], o: o.map((x) => ({ ma: x.ma, nm: x.nm, p: x.p, paid: x.paid, hit: x.hit })), warm: !paid && !p.off && !!(p.see || p.buy || o.length) };
  }).sort((a, z) => +z.warm - +a.warm || +z.buy - +a.buy || z.t - a.t);
  return { ok: true, id, sum: bsSum(s), list };
}
/* nhắn riêng 1 khách trong đợt, kèm nút mua của đợt đó. Chỉ gửi khi DNC bấm */
async function bcSay(b: any) {
  const id = bcId(b), text = String(b.text || "").trim().slice(0, 1000), j = await get<Bc | null>("bcast_" + id, null), to = j?.to.find((x) => x.c === String(b.c)); if (!j || !to) throw new Say("khách này không có trong đợt gửi"); if (!text) throw new Say("chưa viết nội dung");
  const kb = ((j.msg[to.w] as any)?.reply_markup?.inline_keyboard || []).filter((r: any[]) => r.every((x) => x.url)), r = await bcSend1(to.c, { text: esc(text), parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: kb } });
  if (!r.ok) throw new Say(/blocked|deactivated|chat not found/i.test(r.description || "") ? "khách đã chặn bot" : "chưa gửi được: " + r.description);
}
/* giảm giá có hạn đặt ngay trong tin: b.sale = {le: {mã món: giá}, ctv: {mã món: giá}}, b.end = ngày hết. Chỉ kiểm tra và dựng, chưa đổi giá */
async function bcSale(b: any): Promise<Promo[]> {
  const pick = (k: string) => (b.aud || []).includes(k) ? Object.entries(b.sale?.[k] || {}).filter(([id, v]) => v != null && (b.items || []).includes(id)) as [string, number][] : [], le = pick("le"), ct = pick("ctv");
  if (!le.length && !ct.length) return [];
  const [all, run] = await Promise.all([items(), promos()]), end = Date.parse(`${b.end}T23:59:59+07:00`);
  if (!(end > Date.now() && end < Date.now() + 92 * 864e5)) throw new Say("ngày hết hạn không hợp lệ");
  const mk = (ent: [string, number][], ctv: boolean): Promo => ({ id: (ctv ? "c" : "l") + Date.now().toString(36), title: ctv ? "Giảm giá CTV" : "Giảm giá khách lẻ", at: Date.now(), end, msg: 0, to: "", ...(ctv ? { ctv } : {}), items: ent.map(([id, v]): PItem => {
    const i = all.find((x) => x.id === id), price = Math.round(+v), who = ctv ? "giá CTV" : "giá lẻ"; if (!i) throw new Say("có món không còn bán, tải lại trang");
    const old = ctv ? i.ctv || i.price : i.price; if (!(price > 0) || price >= old) throw new Say(`${i.nm}: giá giảm phải thấp hơn ${who} ${money(old)}`);
    if (i.cost != null && price <= i.cost) throw new Say(`${i.nm}: giá giảm không cao hơn giá vốn ${money(i.cost)}`);
    if (!ctv) { const c = ct.find((x) => x[0] === id)?.[1] ?? i.ctv; if (c != null && price < c) throw new Say(`${i.nm}: giá lẻ giảm thấp hơn giá CTV ${money(c)}`); }
    if (run.some((p) => !p.done && !!p.ctv === ctv && p.items.some((z) => z.id === id && off(z)))) throw new Say(`${i.nm}: ${who} đang giảm rồi, kết thúc đợt cũ trước`);
    return { id, nm: i.nm, g: i.g, old, price, gv: i.gv, pid: i.pid, ...(i.pid ? { setM: price - i.cost! } : {}) };
  }) });
  return [...(ct.length ? [mk(ct, true)] : []), ...(le.length ? [mk(le, false)] : [])];   // CTV trước: món chưa có giá CTV đang ăn theo giá lẻ
}
async function saleOn(l: Promo[]) {   // ghi lại trước khi đổi giá: lỡ đứt giữa chừng thì cron vẫn biết đường trả giá cũ
  const ids = l.map((p) => p.id), save = async () => put("grp_promo", { list: [...l, ...(await promos()).filter((x) => !ids.includes(x.id))].slice(0, 30) }), did: Promo[] = [];
  await save();
  try { for (const p of l) { did.push(p); await applyPromo(p.items, p.ctv); await save(); } }
  catch (e) { for (const p of did) await restore(p.items, p.ctv); await put("grp_promo", { list: (await promos()).filter((x) => !ids.includes(x.id)) }); throw e; }
}
async function bcStart(b: any) {
  if (!/^\d{13}$/.test(String(b.id || ""))) throw new Say("tải lại trang rồi gửi lại");
  const w = await bcWho(), sl = await bcSale(b), m = await bcMsg(b, w.min, sl), to = w.to.filter((x) => bcIs(x.w, m.aud)); if (!to.length) throw new Say("không có ai để gửi");
  if ((await bcList(3)).some((j) => j.st === "run")) throw new Say("đang gửi một đợt khác, đợi xong đã");
  const file = bcImg(b, m.msg), ph = file ? await bcUp(file, (["cus", "ctv"] as const).filter((k) => to.some((x) => (+x.c >= CTV_BASE) === (k === "ctv")))) : undefined;   // lấy hình xong mới đổi giá, hình lỗi thì chưa ai bị ảnh hưởng
  const j: Bc = { id: String(b.id), at: Date.now(), text: m.text, items: m.items, aud: m.aud, ...(ph ? { ph } : {}), msg: m.msg, to, i: 0, ok: 0, block: 0, fail: 0, st: sl.length ? "hold" : "run", lease: Date.now(), rev: 1 };
  const { error } = await db.from("desk_docs").insert({ user_id: await owner(), kind: "settings", key: "bcast_" + j.id, data: j, updated_at: new Date().toISOString() });   // trùng mã = bấm 2 lần
  if (error) throw error.code === "23505" ? new Say("đợt này đã gửi rồi") : new Error(error.message);
  if (sl.length) {   // đổi giá xong mới bắt đầu gửi; đổi giá lỗi thì không gửi ai
    try { await saleOn(sl); } catch (e) { await db.from("desk_docs").delete().eq("user_id", await owner()).eq("kind", "settings").eq("key", "bcast_" + j.id); throw e; }
    await bcEdit(j.id, (x) => ({ ...x, st: "run", lease: Date.now() })); later(items().then(ctvTick));
  }
  later(bcRun(j.id));
}
async function bcTest(b: any) {   // chỉ gửi cho DNC
  const w = await bcWho(), m = await bcMsg(b, w.min, await bcSale(b)), file = bcImg(b, m.msg), bad: string[] = [];
  for (const k of ["le", "ctv"] as Who[]) if (m.msg[k]) { 
    const tk = k === "le" ? CUS : CTV, x = m.msg[k] as any, r = file ? await tgFile(tk, "sendPhoto", "photo", file, { chat_id: OWNER_CHAT, caption: x.text, parse_mode: "HTML", reply_markup: x.reply_markup }) : await tg(tk, "sendMessage", { chat_id: +OWNER_CHAT, ...x });
    if (!r.ok) bad.push(`bot ${k === "le" ? "khách" : "CTV"}: ${r.description}`); }
  if (bad.length) throw new Say("chưa gửi thử được, " + bad.join(" · "));
}

/* cron 10 phút: hết hạn thì trả giá · giữ đúng giá đã hứa khi nguồn đổi giá · ghi món giảm giá cho desk-bot · đổi nút tin ghim */
async function tick() {
  const errs: string[] = [];
  for (const p of (await promos()).filter((x) => !x.done && x.end && Date.now() > x.end)) try { await promoEnd(p.id); } catch (e) { errs.push(`${p.title}: ${(e as Error).message}`); }
  const run = await promos(), cache = await get<any>("dv_cache", {}); let ch = false;
  const fix: (PItem & { k: "m" | "c" })[] = [];
  for (const p of run) if (!p.done) for (const i of p.items) if (i.pid && off(i)) {
    const c = (cache.list || []).find((x: any) => x.productId === i.pid); if (!c) continue;
    const m = Math.round(i.price - +c.price.amount); if (m <= 0) errs.push(`${i.nm}: giá vốn đã lên ${money(+c.price.amount)}, khuyến mãi không còn lời`);
    if (Math.max(0, m) !== i.setM) fix.push(Object.assign(i, { k: p.ctv ? "c" as const : "m" as const }));
  }
  if (fix.length) await dvSet((o) => { for (const i of fix) { const e = o[i.pid!], k = i.k; if (e?.[k] !== i.setM) continue; const c = cache.list.find((x: any) => x.productId === i.pid); e[k] = i.setM = Math.max(0, Math.round(i.price - +c.price.amount)); ch = true; } return ch; });
  if (ch) await put("grp_promo", { list: run });
  const s = await stateOf(), list = await items();
  for (const i of list) {   // chỉ tính khi giá bán do DNC hạ (giá nguồn tự lên xuống thì bỏ qua)
    const w = s.pr[i.id], a = i.cost != null ? i.price - i.cost : i.price, np = noProfit(i);
    if (w && !np && !w.np && a < w.a && i.price < w.p) s.drops.push({ t: Date.now(), id: i.id, old: w.p });
    s.pr[i.id] = { p: i.price, a, np };
  }
  let bcs: Bc[] = []; try { bcs = await bcList(); } catch (e) { errs.push("nhắn bot: " + (e as Error).message); }
  // món vừa nhắn cho khách lẻ thì bỏ khỏi tin tự báo giảm giá, khỏi nhắn 2 lần
  s.drops = s.drops.filter((x) => Date.now() - x.t < 14 * 864e5 && !bcs.some((j) => j.aud.includes("le") && Math.abs(j.at - x.t) < 864e5 && j.items.some((i) => i.id === x.id))).slice(-200);
  if (s.menu && list.length) {
    const b = await bots(await chatOf()), kb = menuKb(list, b.shop), j = JSON.stringify(kb);
    if (j !== s.menu.kb) { const r = b.token ? await tg(b.token, "editMessageReplyMarkup", { chat_id: s.menu.to, message_id: s.menu.id, reply_markup: kb }) : { ok: false, description: "không có bot" }; if (r.ok || /not modified/.test(r.description)) s.menu.kb = j; else if (/not found|can't be edited/i.test(r.description)) s.menu = undefined; }
  }
  try { await ctvTick(list); } catch (e) { errs.push("kênh CTV: " + (e as Error).message); }
  for (const j of bcs) if (j.st === "run" && Date.now() - j.lease > 12e4) later(bcRun(j.id));   // đợt gửi bị đứt: gửi tiếp
  if (bcs.length) try { await bcOff(); } catch (e) { errs.push("nhắn bot: " + (e as Error).message); }
  if (bcs.length) try { await bsRun(); } catch (e) { errs.push("thống kê tin: " + (e as Error).message); }
  s.err = errs.join(" · "); s.at = Date.now(); await put("grp_state", s);
  return { ok: true, err: s.err };
}
async function view() {
  const [s, list, run, chat] = await Promise.all([stateOf(), items(), promos(), chatOf()]), b = await bots(chat);
  return { ok: true, v: 2, chat, bot: b.name, where: b.where, err: s.err || "", menu: !!s.menu, promos: [...run.filter((x) => !x.done && x.end), ...run.filter((x) => x.done || !x.end).slice(0, 12)], items: list.map((i) => ({ id: i.id, name: i.name, nm: i.nm, g: i.g, price: i.price, cost: i.cost, ctv: i.ctv, stock: i.stock, np: noProfit(i) })) };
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
    if (b.op === "bc_get") return J(await bcView());
    if (b.op === "bc_stat") return J(await bsView(b));
    if (b.op === "bc_say") { await bcSay(b); return J({ ok: true }); }
    if (b.op === "bc_test") { await bcTest(b); return J({ ok: true }); }
    if (b.op === "bc_send") { await bcStart(b); return J(await bcView()); }
    if (b.op === "bc_stop") { await bcEdit(String(b.id || "").replace(/\D/g, ""), (j) => j.st === "run" ? { ...j, st: "stop" } : null); return J(await bcView()); }
    if (b.op === "end") { await promoEnd(String(b.id || "")); return J(await view()); }
    return J({ ok: false, error: "op?" });
  } catch (e) { if (e instanceof Say) return J({ ok: false, error: e.message }); console.error(e); return J({ ok: false, error: (e as Error).message }, 500); }
});
