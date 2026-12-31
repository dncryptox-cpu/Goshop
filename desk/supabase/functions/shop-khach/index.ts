// Edge Function "shop-khach": CHỈ ĐỌC khách + ví của bot Telegram cho godnc.com/gi/admin.html › Khách & ví.
// Cộng/trừ ví, sửa Zalo, đặt CTV, xác nhận nạp vẫn gọi desk-bot (?cus_admin=1): chỉ desk-bot được ghi các bản ghi này.
// Tắt "Verify JWT". Secret dùng chung: TF_PASS. Đọc desk_docs settings: cus_bot, cus_walsum, cuswal_<id>, cuslog_<chat>, dv_cfg.
// Đơn quá 90 ngày bot đã xoá thì lấy từ bảng bot_orders (cron bot-orders-save chép mỗi ngày).
// 1 người dùng cả bot khách lẫn bot CTV (chat = 1e15 + id) được gộp thành 1 khách, vì 2 bot chung 1 ví.
import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default);
const OWNER_EMAIL = (Deno.env.get("DESK_OWNER_EMAIL") || "dncryptox@gmail.com").toLowerCase();
const CORS = { "Access-Control-Allow-Origin": "https://godnc.com", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const CTV_BASE = 1e15, isCtv = (c: string) => Number(c) >= CTV_BASE, real = (c: string | number) => isCtv(String(c)) ? String(Number(c) - CTV_BASE) : String(c);
const MAIL = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/;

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
async function read(f: (q: any) => any): Promise<{ key: string; data: any }[]> {
  const { data, error } = await f(db.from("desk_docs").select("key,data").eq("user_id", await owner()).eq("kind", "settings"));
  if (error) throw new Error(error.message);   // lỗi đọc mà coi như trống thì số dư hiện sai
  return data || [];
}

async function old(): Promise<{ ma: string; at: number; data: any }[]> {
  const out: any[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await db.from("bot_orders").select("ma,at,data").lt("at", Date.now() - 89 * 864e5).order("at").order("ma").range(i, i + 999);
    if (error) throw new Error(error.message);
    out.push(...data); if (data.length < 1000) return out;
  }
}

async function list() {
  const [main, wal, arc] = await Promise.all([read((q) => q.in("key", ["cus_bot", "cus_walsum", "dv_cfg"])), read((q) => q.like("key", "cuswal\\_%").limit(1000)), old()]);
  const d = (k: string) => main.find((x) => x.key === k)?.data || {};
  const bot = d("cus_bot"), sum = d("cus_walsum") as Record<string, number>, ctv = new Set((d("dv_cfg").ctv || []).map((c: any) => String(c.chat)));
  if (!bot.users) throw new Error("chưa đọc được dữ liệu bot");
  const P: Record<string, any> = {};
  const per = (chat: string) => P[real(chat)] ||= { id: real(chat), chat: "", chats: [], name: "", user: "", zalo: "", emails: [], ctv: ctv.has(real(chat)), bal: 0, first: 0, last: 0, msgs: 0, text: "", n: 0, spent: 0, orders: [] };
  for (const [chat, u] of Object.entries(bot.users as Record<string, any>)) {
    const p = per(chat); p.chats.push(chat); p.msgs += u.n || 0;
    const f = u.first || u.at || 0; if (f && (!p.first || f < p.first)) p.first = f;
    if (!p.chat || (u.at || 0) >= p.last) { p.chat = chat; p.last = u.at || 0; p.name = u.name || p.name; p.user = u.user || p.user; p.text = u.last || p.text; p.zalo = u.zalo || p.zalo; }
    p.zalo ||= u.zalo || ""; p.user ||= u.user || ""; p.emails.push(...(u.emails || []));
  }
  const live = (bot.orders || {}) as Record<string, any>;
  for (const [ma, o] of [...Object.entries(live), ...arc.filter((x) => live[x.ma]?.at !== +x.at).map((x) => [x.ma, x.data] as [string, any])]) {
    const p = per(String(o.chat)), nap = o.packId === "wallet", paid = (o.st === "paid" || o.st === "done") && !o.refunded;
    if (!p.chat) { p.chat = String(o.chat); p.chats.push(p.chat); p.name = o.name || ""; p.first = p.last = o.at || 0; }
    if (o.email && MAIL.test(o.email)) p.emails.push(o.email);
    if (paid && !nap) { p.n++; p.spent += o.got || o.price || 0; }
    p.orders.push({ ma, pack: o.pack, price: o.got || o.price || 0, st: o.refunded ? "refund" : o.st, at: o.at, email: MAIL.test(o.email || "") ? o.email : "", renew: o.kind === "renew", nap, wal: !!o.wal, err: o.st === "paid" ? o.dv?.err || "" : "", pid: o.packId || "", qty: o.qty || 1, cost: o.dv?.cost || 0, ytb: o.ytb !== false, note: String(o.note || "").slice(0, 1500) });
  }
  const log: { id: string; t: number; a: number; why: string }[] = []; let bad = 0;
  for (const { key, data } of wal) {
    const id = key.slice(7), l = data.log || [], bal = +data.bal || 0, p = per(id);
    p.bal = bal; if (!p.chat) { p.chat = id; p.chats.push(id); }
    for (const x of l) log.push({ id, t: x.t, a: x.a, why: x.why });
    // sổ giữ 100 dòng gần nhất: chưa đầy 100 thì tổng các dòng phải bằng số dư
    if (bal !== (sum[id] || 0) || bal < 0 || (l.length < 100 && l.reduce((s: number, x: any) => s + x.a, 0) !== bal)) bad++;
  }
  const people = Object.values(P);
  for (const p of people) { p.emails = [...new Set(p.emails)]; p.orders.sort((a: any, b: any) => b.at - a.at); }
  log.sort((a, b) => b.t - a.t);
  return { ok: true, me: Deno.env.get("TG_CHAT_ID") || "1134598172", people, log, sum: people.reduce((s, p) => s + p.bal, 0), bad };
}

Deno.serve(async (req) => {
  const J = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return J({ ok: false }, 405);
  try {
    const b = await req.json().catch(() => ({})), pass = Deno.env.get("TF_PASS") || "";
    if (!pass || b.pass !== pass) return J({ ok: false, error: "sai mật khẩu" }, 403);
    if (b.op === "list") return J(await list());
    if (b.op === "chat") {
      const id = String(b.id || "").replace(/\D/g, ""); if (!id) return J({ ok: false, error: "thiếu khách" });
      const r = await read((q) => q.in("key", ["cuslog_" + id, "cuslog_" + (CTV_BASE + Number(id))]));
      return J({ ok: true, log: r.flatMap((x) => (Array.isArray(x.data) ? x.data : []).map((m: any) => ({ ...m, ctv: isCtv(x.key.slice(7)) }))).sort((x, y) => x.t - y.t) });
    }
    return J({ ok: false, error: "op?" });
  } catch (e) { console.error(e); return J({ ok: false, error: (e as Error).message }, 500); }
});
