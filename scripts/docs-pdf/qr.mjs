// URL の QR コードを SVG にして標準出力に書く（手順書の PDF を作るときに build.py から呼ぶ）
// 使い方: node scripts/docs-pdf/qr.mjs https://example.com/
import QRCode from "qrcode";

const svg = await QRCode.toString(process.argv[2], { type: "svg", margin: 1, errorCorrectionLevel: "M" });
process.stdout.write(svg);
