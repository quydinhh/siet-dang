# Đóng gói index.mjs để deploy lên Neon: npm run -s pack > goi.txt (base64 của file zip, cùng nguồn thì luôn ra cùng một chuỗi).
# Bản rút gọn ghi ở server/goi/index.mjs: chạy bộ thử với SERVER=server/goi/index.mjs trước khi deploy đúng gói đó.
# esbuild ghim đúng phiên bản trong package.json để gói không đổi. Có gói zopfli thì chuỗi ngắn hơn khoảng 3%.
import base64, os, struct, subprocess, sys, zlib
here = os.path.dirname(os.path.abspath(__file__)); out = os.path.join(here, 'goi', 'index.mjs')
subprocess.run([os.environ.get('ESBUILD', 'esbuild'), os.path.join(here, 'index.mjs'), '--platform=node', '--format=esm', '--charset=utf8', '--minify', '--log-level=error', '--allow-overwrite', '--outfile=' + out], check=True)
src = open(out, 'rb').read()
try:
    import zopfli.zlib; data = zopfli.zlib.compress(src, numiterations=60)[2:-4]
except ImportError:
    data = zlib.compress(src, 9)[2:-4]
name = b'index.mjs'; meta = struct.pack('<HHHHHIIIHH', 20, 0, 8, 0, 0x5c21, zlib.crc32(src), len(data), len(src), len(name), 0)
local = b'PK\x03\x04' + meta + name + data
central = b'PK\x01\x02' + struct.pack('<H', 20) + meta + struct.pack('<HHHII', 0, 0, 0, 0, 0) + name
sys.stdout.write(base64.b64encode(local + central + b'PK\x05\x06' + struct.pack('<HHHHIIH', 0, 0, 1, 1, len(central), len(local), 0)).decode())
