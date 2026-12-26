# Siết dáng · PT

Sổ tay PT – học viên chạy trên điện thoại (cài lên màn hình chính iPhone như app).

- **Tập**: ghi tạ và số lần từng hiệp, hiện số của lần trước, tự hẹn giờ nghỉ giữa hiệp.
- **Giáo án**: 3 buổi A/B/C, hình minh hoạ động tác, PT thêm/bớt bài từ thư viện, sửa hiệp/số lần/thời gian nghỉ.
- **Tiến độ**: số đo (cân nặng, eo, mông, đùi) có biểu đồ, mức tạ hiện tại, lịch sử buổi tập.
- **Hồ sơ**: thông tin học viên, gói buổi tập (tự trừ buổi có PT kèm, cảnh báo sắp hết).

Dữ liệu dùng chung giữa PT và học viên, lưu ở Neon (Postgres + Neon Functions). Mỗi người đăng nhập bằng mã riêng; mã không nằm trong repo này.

## Cài lên iPhone
Mở link GitHub Pages bằng **Safari** → nút Chia sẻ → **Thêm vào MH chính**.

## Cập nhật app
Sửa `index.html`, rồi tăng `VERSION` trong `sw.js` để điện thoại tải bản mới.

## Máy chủ và test
Mã máy chủ ở `server/`, test ở `test/`. Cách chạy, deploy và khôi phục dữ liệu: [server/README.md](server/README.md).
