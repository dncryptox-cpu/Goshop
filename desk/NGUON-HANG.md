# Nối thêm nguồn hàng (API nhà cung cấp)

Thêm ở `godnc.com/gi/admin.html` › Nguồn hàng › + Thêm nguồn hàng. Không cần sửa code, không cần deploy.

- **Giống Đức Vinh (canboso)**: chỉ cần tên + khoá API.
- **STKBot (Agent API)**: tên + tài khoản + mật khẩu Agent (28/12/2026). Tự đăng nhập, chỉ hàng cấp sẵn. Mua có dò giá trước (giá nguồn cao hơn tiền khách trả thì dừng), mất mạng hoặc bị 429 thì cron hỏi lại đúng Idempotency-Key cũ. Lưu ở `dv.keep/q/rid` của đơn bot và `stk_keep` (đơn GI).
- **API khác**: địa chỉ API (https) + khoá + đoạn cấu hình JSON (Claude viết từ tài liệu API của nguồn).

Khoá lưu ở `desk_docs` key `sup_keys`, không bao giờ trả về trang. Cấu hình ở `dv_cfg.sups`. Mã món = `<nguồn>_<mã>`; Đức Vinh giữ mã gốc.
Hàng của nguồn mới **tắt sẵn**, tick món nào bán món đó.

## Mẫu cấu hình JSON

```json
{
  "headers": { "Authorization": "Bearer {key}" },
  "products": { "path": "/items", "ok": "code", "okIs": 0, "list": "data.items", "id": "sku", "name": "title", "price": "cost", "stock": "left", "desc": "note", "emailWhen": { "path": "need", "in": ["email"] } },
  "buy": { "path": "/buy", "method": "POST", "body": { "sku": "{id}", "qty": "{qty}", "email": "{email}", "ref": "{idem}" }, "ok": "code", "okIs": 0, "msg": "message", "accs": "data.accs", "code": "data.id", "cost": "data.total", "bal": "data.money" },
  "order": { "path": "/order/{code}", "status": "data.st", "accs": "data.accs" },
  "balance": { "path": "/me", "ok": "code", "okIs": 0, "value": "data.money" }
}
```

- Đường dẫn dữ liệu viết kiểu `a.b.0.c`; `"."` = cả phản hồi. `rate`: nhân giá (vd nguồn tính USD).
- Biến: `{key}` `{id}` `{qty}` `{email}` `{idem}` `{code}`. Ô trống thì tự bỏ khỏi body.
- `ok` + `okIs`: trường báo thành công. Không ghi thì chỉ xét mã HTTP 2xx. Nguồn trả 200 cả khi lỗi thì **bắt buộc** ghi.
- `accs`: danh sách chuỗi `user|pass|ghi chú` (đổi dấu bằng `sep`), hoặc object thì thêm `"acc": { "user": "...", "password": "...", "expiry": "...", "note": "..." }`.
- `emailWhen`: món nào cần email khách (nâng chính chủ).
- `order`: cần khi nguồn giao trễ. `status` khớp complete/deliver/success/done/finish = xong; cancel/refund/fail/reject = lỗi.
- Chưa hỗ trợ: API phải ký (HMAC), đăng nhập lấy token tạm, gửi form thay vì JSON → cần thêm code trong desk-bot (`supProducts/supBuy/supStatus/supBalance`).

## Chỉ bán lẻ
Món API có lời CTV <= 0 mà giá lẻ có lời = chỉ bán lẻ: bot và kênh CTV không hiện, CTV vào bot khách lẻ thấy giá lẻ. Web CTV (quayhang) **chưa** theo luật này: giá sàn ở đó là giá lẻ trừ 10%, muốn chặn phải sửa database GI.

## Trùng giữa các nguồn (`dv_cfg.same`)
Mỗi nhóm luôn chỉ bán 1 mã. `samePlan` chạy mỗi lần đọc lại hàng (tối đa 2 phút 1 lần): mode `auto` chọn bên còn hàng, vốn thấp nhất (rẻ hơn từ 1.000đ, đổi tối đa 30 phút 1 lần; hết hàng thì đổi ngay). Giá bán giữ cố định, vốn vượt giá bán thì giữ mức lời cũ và nâng giá.
Web GI và web CTV: cả nhóm dùng chung 1 gói mang mã đầu tiên (`ids[0]`), đổi nguồn không mất giá riêng của CTV. Đơn web đang chờ nhớ nguồn đã đặt ở `gi_src`.

**Tự tìm món trùng chưa ghép** (`twinFind`, chạy sau mỗi lần đọc lại hàng): cùng hãng, loại gói, số lượng, thời hạn xấp xỉ, bảo hành không kém hẳn; bên kia rẻ hơn từ 1.000đ hoặc bên đang bán hết hàng. Nhắn DNC kèm nút Ghép / Bỏ qua, mỗi cặp chỉ 1 lần (`same_seen`), tối đa 3 tin 1 lượt. Không tự ghép.

Khuyến mãi chỉ giữ giá nhóm khi món có `setM` (đổi giá thật). Bài đăng bảng giá không có `setM` thì không khoá (lỗi 02/01/2027: nhóm CapCut bị khoá từ 27/12, vốn 23.900đ lên 45.000đ kéo giá bán 85.000đ lên 106.100đ).

## Giao tay (`handAsk` / `handSend`)
Bấm 📦 Giao tay ở tin báo đơn, hoặc `/giao SP12345`, rồi reply bằng tài khoản; bot gửi khách và đóng đơn. Đơn đã giao vẫn gửi bổ sung được. "Đã gửi qua Zalo" = chỉ đóng đơn + báo khách.
