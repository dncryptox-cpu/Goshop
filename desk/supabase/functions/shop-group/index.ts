// Edge Function "shop-group": tự đăng sản phẩm vào kênh Telegram @gostore9 / nhóm Go Shop khi có hàng thêm hoặc DNC hạ giá (giá phải cao hơn giá ĐV).
// Tách khỏi desk-bot. KHÔNG gọi nhà cung cấp: chỉ đọc danh mục desk-bot đã cập nhật mỗi 10 phút (desk_docs dv_cache, dv_cfg, gi_cat).
// Tắt "Verify JWT". Dùng chung secrets của project: CUS_BOT_TOKEN, TG_BOT_TOKEN, TF_PASS.
// Gọi: cron {op:"tick"} kèm header x-key (desk_docs grp_key) · trang godnc.com/gi/admin.html {pass, op}
// desk_docs settings: grp_cfg = cài đặt, grp_state = tồn kho lần trước + nhật ký đăng.
import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default);
const OWNER_EMAIL = (Deno.env.get("DESK_OWNER_EMAIL") || "dncryptox@gmail.com").toLowerCase();
const CORS = { "Access-Control-Allow-Origin": "https://godnc.com", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const CUS = Deno.env.get("CUS_BOT_TOKEN") || "", DESK = Deno.env.get("TG_BOT_TOKEN") || "";

type Cfg = { on: boolean; chat: string; gap: number; from: number; to: number };
type State = { snap: Record<string, number>; pend: Record<string, number>; last: Record<string, number>; log: { t: number; n: string; add: number }[]; pr: Record<string, { p: number; a: number; np: boolean }>; promo: Record<string, number>; drops: { t: number; id: string; old: number }[]; err?: string; at?: number };
type Item = { id: string; name: string; price: number; cost: number | null; stock: number | null };
const CFG: Cfg = { on: false, chat: "@gostore9", gap: 120, from: 7, to: 23 };   // gap: phút tối thiểu giữa 2 lần đăng cùng 1 món; from–to: giờ VN được đăng
// pr: giá lần trước (p = giá bán, a = phần DNC tự đặt: tiền cộng thêm với hàng ĐV, giá bán với hàng tự bán). promo: chờ đăng giảm giá, giá trị = giá cũ (0 = vừa đặt giá có lời, không gạch giá)
const MAX_TICK = 3;   // tối đa số bài mỗi lượt 10 phút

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
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const money = (n: number) => n.toLocaleString("vi-VN") + "đ";

/* hàng đang bán, giá khách lẻ — cùng công thức với desk-bot (dvAdd / giCatalog) */
async function items(): Promise<Item[]> {
  const [cache, dv, gi] = await Promise.all([get<any>("dv_cache", {}), get<any>("dv_cfg", {}), get<any>("gi_cat", {})]);
  const out: Item[] = [];
  for (const p of gi.cat || []) {
    if (p.on === false) continue;
    for (const v of p.vars || []) if (v.price > 0) out.push({ id: `${p.id}.${v.id}`, name: `${p.name} · ${v.label}`, price: v.price, cost: null, stock: v.type === "cap" ? v.stock ?? 0 : null });
  }
  // nhiều nguồn hàng: mã "s1_…" thuộc nguồn s1 (dv_cfg.sups), còn lại là Đức Vinh
  for (const p of cache.list || []) {
    const sid = /^(s\d+)_/.exec(p.productId)?.[1], sup = sid ? (dv.sups || []).find((x: any) => x.id === sid) : dv;
    if (!sup?.on || (sid ? !(dv.show || []).includes(p.productId) : (dv.hide || []).includes(p.productId))) continue;
    if (/đức vinh|duc vinh|canboso/i.test(p.name)) continue;
    const cost = +p.price.amount;
    out.push({ id: "dv." + p.productId, name: String(p.name).replace(/\s+/g, " ").trim(), price: Math.round(cost + (dv.over?.[p.productId]?.m ?? sup.markup ?? 0)), cost, stock: p.availability?.available ?? null });
  }
  return out;
}
const noProfit = (i: Item) => i.cost != null && i.price <= i.cost;

const ICON: [RegExp, string][] = [[/youtube/i, "▶️"], [/gemini|google/i, "✨"], [/canva/i, "🎨"], [/netflix/i, "🎬"], [/chat\s*gpt|openai/i, "🤖"], [/grok/i, "⚡"], [/claude/i, "🧠"], [/capcut/i, "✂️"], [/autodesk/i, "📐"], [/discord/i, "💬"],
  [/duolingo/i, "🦉"], [/fpt|youku/i, "📺"], [/vpn|kaspersky|\bhma\b/i, "🛡️"], [/microsoft|office|copilot|window/i, "🪟"], [/notion/i, "📝"], [/scribd/i, "📚"], [/zoom/i, "📹"], [/mail|otp/i, "📧"]];
/* logo hãng = emoji tuỳ chỉnh của Telegram: desk_docs grp_emoji { "🤖": "<custom_emoji_id>", … }, khoá là emoji thường ở ICON hoặc ở các dòng dưới.
   Chủ bot phải có Telegram Premium; không được phép thì Telegram tự hiện emoji thường. */
type Emo = Record<string, string>;
const DESK_CHAT = Deno.env.get("TG_CHAT_ID") || "1134598172";
const em = (e: string, m: Emo) => (/^\d+$/.test(m[e] || "") ? `<tg-emoji emoji-id="${m[e]}">${e}</tg-emoji>` : e);
function post(i: Item, add: number, old = 0, m: Emo = {}) {
  const l = [...(old > i.price ? [`${em("🔥", m)} <b>GIẢM GIÁ</b>`] : []), `${em((ICON.find(([re]) => re.test(i.name)) || [, "🔹"])[1]!, m)} <b>${esc(i.name)}</b>`];
  if (add > 0) l.push(`${em("➕", m)} Thêm: ${add}`);
  if (i.stock != null) l.push(`${em("📦", m)} Tồn kho hiện tại: ${i.stock}`);
  l.push(`${em("💵", m)} Giá: ${old > i.price ? `<s>${money(old)}</s> → ` : ""}<b>${money(i.price)}</b>`);
  return l.join("\n");
}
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
async function send(b: { token: string; shop: string; to: string | number }, i: Item, add: number, old = 0) {
  const url = `https://t.me/${b.shop}?start=p_${i.id.replace(".", "_")}`;
  const go = (m: Emo) => tg(b.token, "sendMessage", { chat_id: b.to, text: post(i, add, old, m), parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: { inline_keyboard: [[{ text: "🛒 Mua ngay", url, style: "success" }]] } });
  const m = await get<Emo>("grp_emoji", {}), r = await go(m);
  return !r.ok && r.error_code === 400 && Object.keys(m).length ? await go({}) : r;   // mã logo hỏng → đăng lại bằng emoji thường
}
const stateOf = async (): Promise<State> => ({ snap: {}, pend: {}, last: {}, log: [], pr: {}, promo: {}, drops: [], ...(await get<Partial<State>>("grp_state", {})) });
const noted = (s: State, i: Item, add: number) => { s.last[i.id] = Date.now(); delete s.pend[i.id]; delete s.promo[i.id]; s.log = [{ t: Date.now(), n: i.name, add }, ...s.log].slice(0, 20); };

/* cron: so tồn kho với lần trước → phần tăng cộng dồn vào pend → tới lượt thì đăng */
async function tick() {
  const cfg = { ...CFG, ...(await get<Partial<Cfg>>("grp_cfg", {})) }, s = await stateOf(), list = await items();
  for (const i of list) {
    // giá: chỉ tính khi DNC tự đổi (giá ĐV tự lên xuống thì không đăng)
    const w = s.pr[i.id], a = i.cost != null ? i.price - i.cost : i.price, np = noProfit(i);
    if (cfg.on && w && a !== w.a) {
      if (w.np && !np) s.promo[i.id] = 0;
      else if (a < w.a && i.price < w.p) { if (!(i.id in s.promo)) s.promo[i.id] = w.p; s.drops.push({ t: Date.now(), id: i.id, old: w.p }); }   // drops: desk-bot đọc để báo khách đã bấm 🔔
    }
    if (np || (s.promo[i.id] > 0 && i.price >= s.promo[i.id])) delete s.promo[i.id];
    s.pr[i.id] = { p: i.price, a, np };
    if (i.stock == null) continue;
    const old = s.snap[i.id];
    if (cfg.on && old != null && i.stock > old) s.pend[i.id] = (s.pend[i.id] || 0) + i.stock - old;   // món mới thấy lần đầu chỉ ghi mốc
    if (i.stock <= 0 || noProfit(i)) delete s.pend[i.id];
    s.snap[i.id] = i.stock;
  }
  for (const id of Object.keys(s.pend)) if (!list.some((i) => i.id === id)) delete s.pend[id];
  for (const id of Object.keys(s.promo)) if (!list.some((i) => i.id === id)) delete s.promo[id];
  if (!cfg.on) { s.pend = {}; s.promo = {}; }
  s.drops = s.drops.filter((x) => Date.now() - x.t < 14 * 864e5).slice(-200);
  s.at = Date.now();
  const h = new Date(Date.now() + 7 * 36e5).getUTCHours();
  const due = cfg.on && h >= cfg.from && h < cfg.to ? list.filter((i) => i.stock !== 0 && (i.id in s.promo || (s.pend[i.id] > 0 && Date.now() - (s.last[i.id] || 0) >= cfg.gap * 60e3)))
    .sort((a, b) => +(b.id in s.promo) - +(a.id in s.promo) || (s.last[a.id] || 0) - (s.last[b.id] || 0)).slice(0, MAX_TICK) : [];
  let n = 0;
  if (due.length) {
    const b = await bots(cfg.chat);
    if (!b.token) s.err = "Chưa có bot nào đăng được vào kênh / nhóm";
    else for (const i of due) {
      const r = await send(b, i, Math.min(s.pend[i.id] || 0, i.stock ?? 0), s.promo[i.id] || 0);
      if (!r.ok) { s.err = String(r.description); break; }
      s.err = ""; noted(s, i, s.pend[i.id] || 0); n++;
    }
  }
  await put("grp_state", s);
  return { ok: true, posted: n, waiting: new Set([...Object.keys(s.pend), ...Object.keys(s.promo)]).size, err: s.err || "" };
}
async function view(check = true) {
  const cfg = { ...CFG, ...(await get<Partial<Cfg>>("grp_cfg", {})) }, s = await stateOf(), list = await items();
  let bot: unknown = null;
  if (check) { const b = await bots(cfg.chat); bot = { name: b.name, where: b.where, shop: "@" + b.shop, seen: b.seen }; }
  return { ok: true, cfg, bot, err: s.err || "", log: s.log, items: list.map((i) => ({ id: i.id, name: i.name, price: i.price, stock: i.stock, np: noProfit(i), last: s.last[i.id] || 0 })) };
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
    if (b.op === "pack") {   // liệt kê mã emoji trong một bộ: t.me/addemoji/<tên>
      const r = await tg(CUS, "getStickerSet", { name: String(b.name || "").split("/").pop() });
      return J(r.ok ? { ok: true, title: r.result.title, list: r.result.stickers.map((x: any) => [x.emoji, x.custom_emoji_id]) } : { ok: false, error: r.description });
    }
    if (b.op === "probe") {   // gửi thử emoji tuỳ chỉnh vào chat riêng của DNC, xem Telegram có giữ lại không
      const out: Record<string, unknown> = {};
      for (const [n, t] of [["ban_hang", CUS], ["desk", DESK]]) if (t) {
        const r = await tg(t, "sendMessage", { chat_id: DESK_CHAT, text: `Thử logo trên bot: <tg-emoji emoji-id="5368324170671202286">👍</tg-emoji>`, parse_mode: "HTML", disable_notification: true });
        out[n] = r.ok ? { logo: (r.result.entities || []).some((e: any) => e.type === "custom_emoji") } : r.description;
      }
      return J({ ok: true, out });
    }
    if (!admin) return J({ ok: false, error: "Chỉ admin" }, 403);
    if (b.op === "set") {
      const c = { ...CFG, ...(await get<Partial<Cfg>>("grp_cfg", {})) };
      if (typeof b.on === "boolean") c.on = b.on;
      if (b.gap != null) c.gap = Math.max(10, Math.min(1440, Math.round(+b.gap) || CFG.gap));
      await put("grp_cfg", c);
      return J(await view());
    }
    if (b.op === "post") {   // đăng tay 1 món
      const cfg = { ...CFG, ...(await get<Partial<Cfg>>("grp_cfg", {})) }, i = (await items()).find((x) => x.id === b.id);
      if (!i) return J({ ok: false, error: "không thấy sản phẩm" });
      if (i.stock === 0) return J({ ok: false, error: "món này đang hết hàng" });
      const bt = await bots(cfg.chat);
      if (!bt.token) return J({ ok: false, error: "chưa có bot nào đăng được vào kênh / nhóm" });
      const s = await stateOf(), r = await send(bt, i, 0, s.promo[i.id] || 0);
      if (!r.ok) return J({ ok: false, error: r.description });
      noted(s, i, 0); await put("grp_state", s);
      return J(await view());
    }
    return J({ ok: false, error: "op?" });
  } catch (e) { console.error(e); return J({ ok: false, error: (e as Error).message }, 500); }
});
