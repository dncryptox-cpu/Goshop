// godnc.com/2falive (khách lấy pass + mã 2FA bằng mã khách) và godnc.com/2falive/admin (DNC nhập kho, đặt mã khách).
// Tắt "Verify JWT". Secret dùng chung: TF_PASS (mật khẩu admin, giống Thay Fam). Bảng: xem 2falive/schema.sql.
// Secret 2FA KHÔNG trả ra trang khách — chỉ trả mã 6 số tính sẵn cho vài phút tới.
import { createClient } from "jsr:@supabase/supabase-js@2";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}").default, { auth: { persistSession: false } });
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, OPTIONS" };
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "content-type": "application/json", "cache-control": "no-store" } });

const BAD_IP = 6, BAD_ALL = 60, BAD_MIN = 15; // sai 6 lần / 15 phút → chặn IP; cả hệ thống sai 60 lần → tạm khoá mã "lấy tất cả"
const STEPS = 10;                             // trả sẵn mã của 10 nhịp (5 phút)

class Err extends Error {}
const s = (v: unknown, n = 200) => String(v ?? "").trim().slice(0, n);
const normCode = (v: unknown) => s(v, 60).toLowerCase();
const normTwofa = (v: unknown) => s(v, 200).replace(/[\s-]/g, "").replace(/=+$/, "").toLowerCase();
const CODE_RE = /^[a-z0-9._-]{4,40}$/;
const today = () => new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 10);
const ago = (min: number) => new Date(Date.now() - min * 60e3).toISOString();
// deno-lint-ignore no-explicit-any
async function q(p: any) { const { data, error, count } = await p; if (error) throw new Error(error.message); return { data, count: count ?? 0 }; }

// ── TOTP (RFC 6238, SHA1, 6 số, 30 giây)
function b32(t: string) {
  const A = "abcdefghijklmnopqrstuvwxyz234567"; let v = 0, n = 0; const o: number[] = [];
  for (const c of t) { v = (v << 5) | A.indexOf(c); n += 5; if (n >= 8) { n -= 8; o.push((v >> n) & 255); v &= (1 << n) - 1; } }
  return new Uint8Array(o);
}
async function totp(secret: string, step0: number, n: number) {
  if (!/^[a-z2-7]{16,}$/.test(secret)) return [];
  const key = await crypto.subtle.importKey("raw", b32(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]), r: string[] = [];
  for (let i = 0; i < n; i++) {
    const m = new DataView(new ArrayBuffer(8)); m.setBigUint64(0, BigInt(step0 + i));
    const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, m.buffer)), o = h[19] & 15;
    r.push(String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, "0"));
  }
  return r;
}

async function same(a: string, b: string) { // so sánh không lộ thời gian
  const d = async (x: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(x)));
  const [x, y] = [await d(a), await d(b)]; let r = 0; for (let i = 0; i < 32; i++) r |= x[i] ^ y[i]; return r === 0;
}

const ipOf = (req: Request) => s(req.headers.get("cf-connecting-ip") || (req.headers.get("x-forwarded-for") || "").split(",")[0], 60) || "?";
const badCount = async (ip?: string) => {
  let p = db.from("fam2fa_log").select("id", { count: "exact", head: true }).eq("ok", false).in("what", ["sai mã", "sai mật khẩu"]).gte("at", ago(BAD_MIN));
  if (ip) p = p.eq("ip", ip);
  return (await q(p)).count;
};
const log = (code: string, ok: boolean, what: string, device: string, ip: string) => q(db.from("fam2fa_log").insert({ code, ok, what, device, ip }));

// ── Trang khách
// deno-lint-ignore no-explicit-any
async function get(b: any, ip: string) {
  const code = normCode(b.code), device = s(b.device, 60);
  if (!code) throw new Err("Nhập mã khách.");
  if (await badCount(ip) >= BAD_IP) throw new Err(`Nhập sai quá nhiều lần. Đợi ${BAD_MIN} phút rồi thử lại.`);
  const { data: c } = await q(db.from("fam2fa_codes").select("*").eq("code", code).eq("deleted", false).maybeSingle());
  if (!c) { await log(code, false, "sai mã", device, ip); throw new Err("Mã khách không đúng."); }
  if (c.all_fams && await badCount() >= BAD_ALL) throw new Err("Đang có người dò mã nên mã này tạm khoá. Thử lại sau 15 phút.");
  if (!c.active) { await log(code, false, "mã đang khoá", device, ip); throw new Err("Mã này đang tạm khoá. Nhắn shop nhé."); }
  if (c.exp && c.exp < today()) { await log(code, false, "mã hết hạn", device, ip); throw new Err("Mã này đã hết hạn. Nhắn shop để gia hạn nhé."); }

  let p = db.from("fam2fa_fams").select("id,label,email,pass,twofa").eq("deleted", false).order("id", { ascending: false }).limit(1000);
  if (!c.all_fams) p = p.contains("codes", [code]);
  const { data } = await q(p), now = Date.now(), step = Math.floor(now / 30e3);
  const fams = await Promise.all((data as any[]).map(async (f) => ({ id: f.id, label: f.label, email: f.email, pass: f.pass, otp: await totp(f.twofa, step, STEPS) })));
  // trang tự làm mới 5 phút/lần → chỉ ghi nhật ký 1 dòng / 30 phút / máy
  const { count } = await q(db.from("fam2fa_log").select("id", { count: "exact", head: true }).eq("code", code).eq("ok", true).eq("device", device).eq("ip", ip).gte("at", ago(30)));
  if (!count) await log(code, true, `xem ${fams.length} fam`, device, ip);
  return { name: c.name, all: c.all_fams, now, step, fams };
}

// ── Admin
const FAM = "id,label,email,pass,mkp,twofa,note,codes,created_at";
// deno-lint-ignore no-explicit-any
function cleanFam(x: any) {
  const email = s(x.email).toLowerCase(), pass = s(x.pass), twofa = normTwofa(x.twofa);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Err("Email sai");
  if (!pass) throw new Err("Thiếu pass");
  if (twofa && !/^[a-z2-7]{16,}$/.test(twofa)) throw new Err("2FA sai (chỉ chữ a-z và số 2-7, từ 16 ký tự)");
  return { email, pass, twofa, mkp: s(x.mkp), label: s(x.label, 40), note: s(x.note, 500), codes: [...new Set((Array.isArray(x.codes) ? x.codes : []).map(normCode).filter(Boolean))] };
}
const dup = (e: Error) => /duplicate|unique/i.test(e.message) ? new Err("Email này đã có trong kho") : e;

// deno-lint-ignore no-explicit-any
async function admin(b: any) {
  switch (b.op) {
    case "list": {
      const [f, c, l] = await Promise.all([
        q(db.from("fam2fa_fams").select(FAM).eq("deleted", false).order("id", { ascending: false }).limit(1000)),
        q(db.from("fam2fa_codes").select("code,name,all_fams,exp,active,created_at").eq("deleted", false).order("created_at", { ascending: false })),
        q(db.from("fam2fa_log").select("at,code,ok,what,device,ip").order("id", { ascending: false }).limit(200)),
      ]);
      return { fams: f.data, codes: c.data, log: l.data, now: Date.now() };
    }
    case "fam_add": {
      const results = [];
      for (const x of (Array.isArray(b.items) ? b.items : []).slice(0, 100)) {
        try { results.push({ ok: true, fam: (await q(db.from("fam2fa_fams").insert(cleanFam(x)).select(FAM).single())).data }); }
        catch (e) { results.push({ ok: false, error: dup(e as Error).message }); }
      }
      return { results };
    }
    case "fam_set":
      try { return { fam: (await q(db.from("fam2fa_fams").update({ ...cleanFam(b.fam || {}), updated_at: new Date().toISOString() }).eq("id", Number(b.fam?.id)).select(FAM).single())).data }; }
      catch (e) { throw dup(e as Error); }
    case "fam_del": // on=false → hoàn tác
      try { await q(db.from("fam2fa_fams").update({ deleted: b.on !== false }).eq("id", Number(b.id))); return {}; }
      catch (e) { throw dup(e as Error); }
    case "code_set": {
      const code = normCode(b.code), old = normCode(b.old);
      if (!CODE_RE.test(code)) throw new Err("Mã khách: 4–40 ký tự, chỉ chữ không dấu, số, . _ -");
      if (b.exp && !/^\d{4}-\d\d-\d\d$/.test(b.exp)) throw new Err("Ngày hết hạn sai");
      const row = { name: s(b.name, 80), all_fams: !!b.all_fams, exp: b.exp || null, active: b.active !== false };
      if (code !== old) {
        const { data: ex } = await q(db.from("fam2fa_codes").select("code,deleted").eq("code", code).maybeSingle());
        if (ex && !ex.deleted) throw new Err("Mã này đã có rồi");
        // mã từng xoá mà dùng lại cho người khác: không được thừa hưởng fam cũ
        if (ex) { await swapCode(code, ""); await q(db.from("fam2fa_codes").delete().eq("code", code)); }
      }
      if (old) {
        const { data } = await q(db.from("fam2fa_codes").update({ ...row, code }).eq("code", old).eq("deleted", false).select("code"));
        if (!data.length) throw new Err("Không tìm thấy mã cũ, tải lại trang");
        if (code !== old) await swapCode(old, code);
      } else await q(db.from("fam2fa_codes").insert({ code, ...row }));
      return { code };
    }
    case "code_del":
      await q(db.from("fam2fa_codes").update({ deleted: b.on !== false }).eq("code", normCode(b.code))); return {};
  }
  throw new Err("Lệnh không hợp lệ");
}
async function swapCode(from: string, to: string) {
  const { data } = await q(db.from("fam2fa_fams").select("id,codes").contains("codes", [from]));
  for (const f of data) await q(db.from("fam2fa_fams").update({ codes: [...new Set(f.codes.map((c: string) => c === from ? to : c).filter(Boolean))] }).eq("id", f.id));
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return out({ ok: false, error: "POST only" }, 405);
  try {
    const b = await req.json(), ip = ipOf(req);
    if (b.op === "get") return out({ ok: true, ...await get(b, ip) });
    const pass = Deno.env.get("TF_PASS");
    if (!pass) throw new Err("Chưa đặt TF_PASS trong Supabase Secrets");
    if (await badCount(ip) >= BAD_IP) throw new Err(`Nhập sai quá nhiều lần. Đợi ${BAD_MIN} phút rồi thử lại.`);
    if (!await same(s(b.pass), pass.trim())) { await log("(admin)", false, "sai mật khẩu", s(b.device, 60), ip); return out({ ok: false, auth: true, error: "Sai mật khẩu" }); }
    return out({ ok: true, ...await admin(b) });
  } catch (e) {
    if (e instanceof Err) return out({ ok: false, error: e.message });
    console.error(e); return out({ ok: false, error: "Lỗi hệ thống, thử lại sau ít phút." });
  }
});
