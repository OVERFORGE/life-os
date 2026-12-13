import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const srcIconPng = path.join(rootDir, "apps", "web", "public", "icon.png");
const buildDir = path.join(rootDir, "apps", "desktop", "build");

if (!fs.existsSync(srcIconPng)) {
  throw new Error(`Missing source icon at ${srcIconPng}`);
}

fs.mkdirSync(buildDir, { recursive: true });
const destIconPng = path.join(buildDir, "icon.png");
fs.copyFileSync(srcIconPng, destIconPng);

const tmpPng256 = path.join(os.tmpdir(), `lifeos-icon-256-${Date.now()}.png`);
const psScript = `
  Add-Type -AssemblyName System.Drawing
  $src = [System.Drawing.Image]::FromFile('${srcIconPng.replace(/'/g, "''")}')
  $bmp = New-Object System.Drawing.Bitmap 256, 256
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.DrawImage($src, 0, 0, 256, 256)
  $bmp.Save('${tmpPng256.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose()
  $bmp.Dispose()
  $src.Dispose()
`;

execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psScript], {
  windowsHide: true,
});

const pngBytes = fs.readFileSync(tmpPng256);
fs.unlinkSync(tmpPng256);

const header = Buffer.alloc(22);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.writeUInt8(0, 6);
header.writeUInt8(0, 7);
header.writeUInt8(0, 8);
header.writeUInt8(0, 9);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(pngBytes.length, 14);
header.writeUInt32LE(22, 18);

const icoPath = path.join(buildDir, "icon.ico");
fs.writeFileSync(icoPath, Buffer.concat([header, pngBytes]));
console.log(`[desktop-icons] Generated ${destIconPng} and ${icoPath}`);
