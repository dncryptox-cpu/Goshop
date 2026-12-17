// Trợ lý ảnh dùng chung cho godnc.com/gg1 và godnc.com/thayfam (tham số app; app "frscan" = đọc ảnh tài khoản FR để nhập kho): nhận ảnh + chữ + danh sách fam hiện có → Claude Haiku đọc ảnh, đề xuất ghi chú / sửa HSD / hỏi lại.
// CHỈ ĐỀ XUẤT. Việc ghi vào sheet do trang GG1 làm sau khi DNC bấm "Áp dụng" (qua Apps Script có sẵn).
// Tắt "Verify JWT". Secrets: ANTHROPIC_API_KEY (bắt buộc), TF_PASS (mật khẩu như Thay Fam), tuỳ chọn GG_AI_MODEL (mặc định claude-haiku-5-5)
const MODEL = Deno.env.get("GG_AI_MODEL") || "claude-haiku-5-5";
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, OPTIONS" };
const out = (o: unknown, s = 200) => new Response(JSON.stringify(o), { status: s, headers: { ...CORS, "content-type": "application/json" } });

const TOOL_GG1 = {
  name: "tra_loi",
  description: "Trả lời DNC: nói ngắn, hỏi lại điều còn thiếu, và đề xuất thay đổi (DNC bấm Áp dụng thì trang mới ghi).",
  input_schema: {
    type: "object",
    properties: {
      message: { type: "string", description: "1-4 câu tiếng Việt: đọc được gì từ ảnh, đang đề xuất gì. Không markdown." },
      questions: {
        type: "array", description: "Chỉ hỏi điều ảnh/dữ liệu không cho biết. Tối đa 3 câu, mỗi câu 1 ý.",
        items: { type: "object", properties: { q: { type: "string" }, options: { type: "array", items: { type: "string" }, description: "Gợi ý trả lời nhanh (vd ngày HSD đoán được). Có thể bỏ trống." } }, required: ["q"] },
      },
      changes: {
        type: "array", description: "Các thay đổi đề xuất. Chỉ đưa field chắc chắn; field chưa rõ thì để hỏi.",
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: ["fam_info", "cus_set"], description: "fam_info = ghi chú của fam; cus_set = sửa/thêm 1 khách trong fam" },
            fam: { type: "string", description: "Mã fam đúng như trong danh sách, vd GG1" },
            loi: { type: "string", description: "fam_info: ngày lỗi dd/mm/yyyy" },
            ban: { type: "string", description: "fam_info: bán ra sao (full cho ai / bán lẻ / giá bán)" },
            mua: { type: "string", description: "fam_info: mua từ ai" },
            gia: { type: "string", description: "fam_info: giá mua, chỉ chữ số (vd 300000)" },
            txt: { type: "string", description: "fam_info: ghi chú tự do thêm (nếu có)" },
            email: { type: "string", description: "cus_set: email khách" },
            hsd: { type: "string", description: "cus_set: hạn dùng dd/mm/yyyy" },
            ctv: { type: "string" },
            note: { type: "string", description: "cus_set: ghi chú khách" },
            why: { type: "string", description: "1 câu: lý do / lấy từ đâu trong ảnh" },
          },
          required: ["type", "fam", "why"],
        },
      },
    },
    required: ["message"],
  },
};

const TOOL_TF = {
  name: "tra_loi",
  description: "Trả lời DNC: nói ngắn, hỏi lại điều còn thiếu, đề xuất việc (DNC bấm Áp dụng thì trang mới làm).",
  input_schema: {
    type: "object",
    properties: {
      message: { type: "string", description: "1-4 câu tiếng Việt: đọc được gì từ ảnh, đang đề xuất gì. Không markdown." },
      questions: { type: "array", description: "Chỉ hỏi điều ảnh/dữ liệu không cho biết. Tối đa 3 câu.", items: { type: "object", properties: { q: { type: "string" }, options: { type: "array", items: { type: "string" } } }, required: ["q"] } },
      changes: {
        type: "array", description: "Các việc đề xuất.",
        items: {
          type: "object",
          properties: {
            type: { type: "string", enum: ["lenh", "rn_note"], description: "lenh = 1 dòng đưa vào tab Lệnh (admin duyệt rồi mới chạy); rn_note = ghi chú gửi admin cho 1 fam" },
            text: { type: "string", description: "lenh: đúng 1 dòng theo cú pháp tab Lệnh, vd 'abc@gmail.com lỗi', 'abc@gmail.com đơn mới 12 tháng 08/12/2026', 'abc@gmail.com gia hạn 12 tháng', 'abc@gmail.com huỷ'. rn_note: nội dung ghi chú." },
            rn: { type: "string", description: "rn_note: mã fam đúng như danh sách" },
            why: { type: "string", description: "1 câu: lấy từ đâu trong ảnh" },
          },
          required: ["type", "text", "why"],
        },
      },
    },
    required: ["message"],
  },
};

const TOOL_FR = {
  name: "ket_qua",
  description: "Danh sách tài khoản Google (FR) đọc được.",
  input_schema: {
    type: "object",
    properties: {
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            email: { type: "string", description: "Gmail, chép đúng từng ký tự" },
            pass: { type: "string", description: "Mật khẩu: chuỗi ngay sau email (thường là dãy số). Chép đúng, không sửa." },
            twofa: { type: "string", description: "Secret 2FA (base32: chữ a-z và số 2-7, thường 32 ký tự, có thể chia nhóm 4). Bỏ dấu cách, viết thường. Không có thì để trống." },
            mkp: { type: "string", description: "Mail khôi phục nếu có, không thì trống" },
          },
          required: ["email"],
        },
      },
      note: { type: "string", description: "1 câu tiếng Việt nếu có chỗ đọc không chắc (ký tự mờ, dòng bị cắt). Không có thì trống." },
    },
    required: ["items"],
  },
};
const SYSTEM_FR = `Bạn đọc ảnh chụp / đoạn chữ chứa danh sách tài khoản Google của DNC (chính DNC sở hữu) để nhập vào kho FR. Mỗi tài khoản thường 1 dòng: email, mật khẩu, secret 2FA (có thể chia nhóm 4 ký tự bằng dấu cách). Bỏ qua tên người gửi, giờ gửi, chữ thừa. Chép CHÍNH XÁC từng ký tự, không đoán bừa; secret 2FA chỉ gồm chữ a-z và số 2-7 (không có số 0, 1, 8, 9 — nếu thấy 0/1/8/9 thì thường là chữ o/l/b/g bị đọc nhầm, chọn chữ đúng và nhắc trong note). Luôn trả lời bằng công cụ ket_qua.`;

function systemGg1(ctx: any) {
  const d = new Date(Date.now() + 7 * 3600e3), today = `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
  const fams = (ctx?.fams || []).map((f: any) => `${f.id} | ${f.email} | ${f.plan} | ${f.status} | renew ${f.renew || "—"} | ghi chú: ${f.note || "—"} | khách: ${(f.customers || []).map((c: any) => `${c.email} (HSD ${c.hsd || "?"}, ${c.ctv || "-"}, ${c.status})`).join("; ") || "không"}`).join("\n");
  return `Bạn là trợ lý công việc của DNC, chủ shop bán Google One gia đình (GG1: mỗi fam tối đa 5 slot khách) trên trang quản lý godnc.com/gg1. DNC nhắn tiếng Việt, ngắn.
Việc của bạn: DNC gửi ảnh chụp màn hình / ảnh chat / biên lai (hoặc chữ) → bạn đọc, đối chiếu DANH SÁCH FAM bên dưới, rồi đề xuất điền ghi chú fam và sửa HSD khách. Hỏi lại những gì còn thiếu.
Quy tắc:
- Luôn trả lời bằng công cụ tra_loi.
- Xác định đúng fam: theo mã (GG3…) hoặc email chủ fam thấy trong ảnh. Không chắc fam nào → hỏi, đừng đoán.
- Ghi chú fam gồm: ngày lỗi (loi), bán ra sao (ban), mua từ ai (mua), giá mua (gia, chỉ chữ số), ghi chú thêm (txt). Fam cũ chưa ghi: đọc được gì từ ảnh thì điền, thiếu thì hỏi — mỗi câu hỏi 1 ý, kèm gợi ý trả lời nhanh nếu đoán được.
- HSD khách: ảnh có ngày thì đề xuất cus_set; không có thì HỎI "HSD của <email> là ngày nào?" kèm gợi ý hợp lý (vd đã bán 12 tháng từ ngày mua trong dữ liệu). Không tự bịa ngày.
- Ngày luôn dd/mm/yyyy. Hôm nay ${today}. Không bịa giá, người bán, người mua. Không lặp lại pass / 2FA / mail khôi phục thấy trong ảnh.
- Nếu dữ liệu có chỗ lạ (email khách trùng ở 2 fam, fam đầy mà vẫn bán, HSD đã quá hạn, thiếu HSD…) và liên quan tới ảnh, nhắc 1 câu.
- Không có gì để đề xuất thì để changes rỗng và nói thẳng.

DANH SÁCH FAM HIỆN CÓ:
${fams || "(trống)"}`;
}

function systemTf(ctx: any) {
  const fams = (ctx?.fams || []).map((f: any) => `${f.rn} | ${f.email || "—"} | ${f.status || "—"}${f.famState ? " | tình trạng " + f.famState : ""} | khách: ${(f.customers || []).map((c: any) => `${c.email} (HSD ${c.hsd || "?"}, ${c.ctv || "-"})`).join("; ") || "không"}`).join("\n");
  return `Bạn là trợ lý công việc của DNC trên trang Thay Fam (godnc.com/thayfam) — shop bán YouTube Premium gia đình: mỗi fam RN có tối đa 5 khách, thay fam RN → FR khi lỗi. DNC nhắn tiếng Việt, ngắn.
Việc của bạn: DNC gửi ảnh chụp màn hình / chat Zalo / biên lai → bạn đọc và đối chiếu DANH SÁCH FAM bên dưới, rồi đề xuất việc. Bạn CHỈ đề xuất, không ghi gì. Hỏi lại chỗ còn thiếu (vd HSD, số tháng, mail nào).
Quy tắc:
- Luôn trả lời bằng công cụ tra_loi.
- Việc nên làm đi qua tab 🛠 Lệnh (type "lenh", mỗi dòng 1 việc, admin duyệt mới chạy): báo lỗi ("email lỗi"), đơn mới ("email đơn mới 12 tháng dd/mm/yyyy"), gia hạn ("email gia hạn 12 tháng"), huỷ ("email huỷ"), đổi mail ("mailcu mailmoi đổi"). Chỉ viết dòng khi chắc cả email lẫn việc.
- Muốn lưu thông tin về 1 fam (lỗi từ ngày nào, mua từ ai…) → type "rn_note" kèm mã fam đúng danh sách.
- Thiếu thông tin (không rõ email / số tháng / ngày) → HỎI, kèm gợi ý trả lời nhanh nếu đoán được. Không bịa email, ngày, giá.
- Ngày dd/mm/yyyy. Không lặp lại pass / 2FA / mail khôi phục thấy trong ảnh.
- Dữ liệu có chỗ lạ liên quan tới ảnh (khách trùng ở 2 fam, HSD quá hạn…) thì nhắc 1 câu.

DANH SÁCH FAM HIỆN CÓ (tối đa 400):
${fams || "(chưa tải được — nói DNC mở lại trang rồi thử lại)"}`;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return out({ ok: false, error: "POST only" }, 405);
  try {
    const b = await req.json();
    const pass = Deno.env.get("TF_PASS"), key = Deno.env.get("ANTHROPIC_API_KEY");
    if (!pass || !key) return out({ ok: false, error: !key ? "Chưa có ANTHROPIC_API_KEY trong Supabase Secrets" : "Chưa đặt TF_PASS" });
    if (b.pass !== pass) return out({ ok: false, error: "Sai mật khẩu" }, 401);
    const tf = b.app === "thayfam";
    if (b.app === "frscan") {
      const rf = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST", signal: AbortSignal.timeout(50000),
        headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({ model: MODEL, max_tokens: 3000, system: SYSTEM_FR, messages: (Array.isArray(b.messages) ? b.messages : []).slice(-1), tools: [TOOL_FR], tool_choice: { type: "tool", name: "ket_qua" } }),
      });
      if (!rf.ok) return out({ ok: false, error: `Claude ${rf.status}: ${(await rf.text()).slice(0, 200)}` });
      const jf = await rf.json(), tfu = (jf.content || []).find((x: any) => x.type === "tool_use");
      const it = tfu?.input || {};
      return out({ ok: true, items: Array.isArray(it.items) ? it.items.slice(0, 60) : [], note: String(it.note || ""), model: MODEL });
    }
    const msgs = (Array.isArray(b.messages) ? b.messages : []).slice(-14);
    if (!msgs.length) return out({ ok: false, error: "Chưa có tin nhắn" }, 400);
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", signal: AbortSignal.timeout(50000),
      headers: { "content-type": "application/json", "x-api-key": key, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({ model: MODEL, max_tokens: 1500, system: [{ type: "text", text: tf ? systemTf(b.ctx) : systemGg1(b.ctx), cache_control: { type: "ephemeral" } }], messages: msgs, tools: [tf ? TOOL_TF : TOOL_GG1], tool_choice: { type: "tool", name: "tra_loi" } }),
    });
    if (!r.ok) return out({ ok: false, error: `Claude ${r.status}: ${(await r.text()).slice(0, 200)}` });
    const j = await r.json(), t = (j.content || []).find((x: any) => x.type === "tool_use");
    if (!t) return out({ ok: false, error: "Claude không trả kết quả" });
    const i = t.input || {};
    return out({ ok: true, message: String(i.message || ""), questions: Array.isArray(i.questions) ? i.questions.slice(0, 3) : [], changes: Array.isArray(i.changes) ? i.changes.slice(0, 12) : [], model: MODEL });
  } catch (e) { return out({ ok: false, error: (e as Error).message }); }
});
