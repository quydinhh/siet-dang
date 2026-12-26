# Máy chủ (Neon Function `sietdang`)

| File | Là gì |
|---|---|
| `index.mjs` | Mã nguồn máy chủ, một file, không dùng thư viện ngoài. Sửa ở đây |
| `schema.sql` | Các bảng, để tạo một database mới |
| `pack.py` | Đóng gói để deploy, ghi bản rút gọn ở `goi/index.mjs` |
| `restore.mjs` | Nạp file "Tải dữ liệu về máy" vào một database trống |

Mã PT, mã học viên, khóa thông báo và chuỗi kết nối nằm trong cài đặt của function trên Neon, không nằm trong repo. Không ghi giá trị thật vào code, test hay commit.

## Chạy test
Cần Node 22 trở lên (Neon và GitHub Actions chạy Node 24) và một Postgres trên máy, database tên kết thúc bằng `_e2e` (mọi bảng trong đó bị xóa rồi tạo lại).

```powershell
npm ci
npx playwright install chromium
$env:LOCAL_DATABASE_URL = "postgresql://postgres:mat-khau@localhost:5432/coach_e2e"
npm test
```

`test/server.test.mjs` gọi thẳng máy chủ. `test/app.test.mjs` mở `index.html` thật trong trình duyệt, nối với máy chủ trên máy. Cả hai chỉ dùng số giả và không gọi tới máy chủ thật. Đặt `SERVER=server/goi/index.mjs` để thử đúng gói sẽ deploy.

GitHub Actions chạy cả hai lượt mỗi lần đẩy code lên `main`. Test đỏ không chặn GitHub Pages: app đã lên rồi, nên phải sửa hoặc quay lại commit trước.

## Deploy
Đẩy code không tự thay máy chủ.

1. Sửa `index.mjs`, thêm test, rồi `npm run -s pack > goi.txt` và chạy test với gói vừa đóng.
2. Deploy lên một nhánh Neon con trước. Nhánh con chép cả dữ liệu thật: xóa dữ liệu và đặt mã thử trước khi dùng.
3. Tạo nhánh sao lưu, rồi deploy lên nhánh chính. Chỉ gửi gói, không gửi `environment`, để các biến cũ giữ nguyên.
4. Muốn quay về bản trước thì deploy lại gói đóng từ commit trước, vì Neon không có nút quay về.

App trên điện thoại chưa mở lại vẫn chạy bản cũ, nên máy chủ mới phải chạy được với app cũ. Một test lo việc này; đổi mã commit trong `OLD_APP` khi máy chủ đổi lần kế tiếp.

## Khôi phục từ file đã tải về
1. Tạo một project Neon mới (database trống) và chép chuỗi kết nối.
2. Trong thư mục repo, đã chạy `npm ci`:

```powershell
$env:DATABASE_URL = "chuoi-ket-noi-cua-database-trong"
node server/restore.mjs "duong-dan-file-da-tai.json"
```

Lệnh tự tạo bảng, in số dòng từng bảng, và từ chối database đã có dữ liệu. File không gồm ảnh vận động và đăng ký thông báo, nên mỗi máy phải bật lại thông báo.
