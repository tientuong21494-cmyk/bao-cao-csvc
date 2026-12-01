# Báo cáo CSVC

Trang báo cáo Sửa chữa CSVC và Ngân sách CSVC. Dữ liệu lấy từ Lark Base 4 lần/ngày (10h, 15h, 18h, 22h giờ Việt Nam) bằng GitHub Actions.

- Dữ liệu báo cáo (`data.enc.json`) và token Lark (`state.enc`) đều được mã hóa; mở trang cần mật khẩu.
- Cấu hình nằm trong GitHub Secrets: `LARK_APP_ID`, `LARK_APP_SECRET`, `STATE_KEY`, `VIEW_PASSWORD`, `GDKV_MIEN`, `DINH_MUC`.
- Cập nhật ngay: tab **Actions** → **Cập nhật báo cáo CSVC** → **Run workflow**.
