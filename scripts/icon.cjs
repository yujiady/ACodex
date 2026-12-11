const { createCanvas } = require('@napi-rs/canvas');
const fs = require('node:fs/promises');
const path = require('node:path');

/** 画布基准尺寸，所有坐标按此比例书写，再等比缩放到目标尺寸。 */
const BASE = 1024;
/** 圆角方块四周留白，避免贴边裁切。 */
const INSET = 40;
const RADIUS = 214;
const STROKE = 86;

/** 在路径上追加一个圆角矩形。
 * @param {CanvasRenderingContext2D} ctx 画布上下文。
 * @param {number} x 左上角横坐标。
 * @param {number} y 左上角纵坐标。
 * @param {number} size 边长。
 * @param {number} radius 圆角半径。
 * @return {void} 路径已追加。
 */
function roundedSquare(ctx, x, y, size, radius) {
  const right = x + size;
  const bottom = y + size;
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(right - radius, y);
  ctx.arcTo(right, y, right, y + radius, radius);
  ctx.lineTo(right, bottom - radius);
  ctx.arcTo(right, bottom, right - radius, bottom, radius);
  ctx.lineTo(x + radius, bottom);
  ctx.arcTo(x, bottom, x, bottom - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

/** 铺一层以中心点扩散到透明的径向光晕。
 * @param {CanvasRenderingContext2D} ctx 画布上下文。
 * @param {number} x 光晕中心横坐标。
 * @param {number} y 光晕中心纵坐标。
 * @param {number} radius 扩散半径。
 * @param {string} color 起始颜色，透明度写在颜色里。
 * @return {void} 光晕已绘制。
 */
function glow(ctx, x, y, radius, color) {
  const gradient = ctx.createRadialGradient(x, y, 0, x, y, radius);
  gradient.addColorStop(0, color);
  gradient.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, BASE, BASE);
}

/** 绘制点阵网格，作为科技感的底层纹理。
 * @param {CanvasRenderingContext2D} ctx 画布上下文。
 * @return {void} 点阵已绘制。
 */
function dotGrid(ctx) {
  ctx.fillStyle = 'rgba(255,255,255,0.05)';
  for (let x = 66; x < BASE; x += 26) {
    for (let y = 66; y < BASE; y += 26) {
      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

/** 绘制 A 字标记：先描一遍发光层，再画主线。
 * @param {CanvasRenderingContext2D} ctx 画布上下文。
 * @return {void} 标记已绘制。
 */
function mark(ctx) {
  const gradient = ctx.createLinearGradient(360, 330, 690, 730);
  gradient.addColorStop(0, '#5EEAD4');
  gradient.addColorStop(0.45, '#22D3EE');
  gradient.addColorStop(1, '#A78BFA');
  const chevron = () => {
    ctx.beginPath();
    ctx.moveTo(352, 706);
    ctx.lineTo(512, 334);
    ctx.lineTo(672, 706);
    ctx.stroke();
  };
  ctx.save();
  ctx.translate(512, 512);
  ctx.scale(1.06, 1.06);
  ctx.translate(-512, -512);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = STROKE;
  ctx.strokeStyle = gradient;
  // 发光层与主线同色，叠加后只在边缘溢出，不会盖住笔画本身。
  ctx.save();
  ctx.shadowColor = 'rgba(34,211,238,0.55)';
  ctx.shadowBlur = 46;
  chevron();
  ctx.restore();
  chevron();
  ctx.beginPath();
  ctx.moveTo(408, 598);
  ctx.lineTo(616, 598);
  ctx.stroke();
  ctx.restore();
}

/** 绘制标记背后的 HUD 细环与刻度，提供仪器感又不干扰小尺寸识别。
 * @param {CanvasRenderingContext2D} ctx 画布上下文。
 * @return {void} 细环已绘制。
 */
function hudRing(ctx) {
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(512, 512, 332, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(148,163,184,0.20)';
  ctx.lineWidth = 3;
  for (let index = 0; index < 4; index += 1) {
    const angle = (Math.PI / 2) * index + Math.PI / 4;
    ctx.beginPath();
    ctx.moveTo(512 + Math.cos(angle) * 314, 512 + Math.sin(angle) * 314);
    ctx.lineTo(512 + Math.cos(angle) * 340, 512 + Math.sin(angle) * 340);
    ctx.stroke();
  }
  ctx.restore();
}

/** 按目标尺寸绘制完整图标。
 * @param {CanvasRenderingContext2D} ctx 画布上下文。
 * @param {number} size 目标边长。
 * @return {void} 图标已绘制。
 */
function drawIcon(ctx, size) {
  ctx.save();
  ctx.scale(size / BASE, size / BASE);
  const background = ctx.createLinearGradient(140, 60, 880, 980);
  background.addColorStop(0, '#0C1428');
  background.addColorStop(0.55, '#111A33');
  background.addColorStop(1, '#0A0F1F');
  roundedSquare(ctx, INSET, INSET, BASE - INSET * 2, RADIUS);
  ctx.fillStyle = background;
  ctx.fill();
  ctx.save();
  ctx.clip();
  glow(ctx, 236, 168, 640, 'rgba(34,211,238,0.34)');
  glow(ctx, 828, 892, 640, 'rgba(139,92,246,0.38)');
  dotGrid(ctx);
  ctx.restore();
  hudRing(ctx);
  mark(ctx);
  // 内描边模拟面板边缘的高光，让图标在深色与浅色底上都有边界。
  roundedSquare(ctx, INSET, INSET, BASE - INSET * 2, RADIUS);
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.restore();
}

/** 渲染指定尺寸的 PNG 数据。
 * @param {number} size 边长像素。
 * @return {Promise<Buffer>} PNG 字节。
 */
async function render(size) {
  const canvas = createCanvas(size, size);
  drawIcon(canvas.getContext('2d'), size);
  return canvas.encode('png');
}

/** 生成打包图标与界面图标。
 * @return {Promise<void>} 全部尺寸已写入磁盘。
 */
async function main() {
  const root = path.resolve(__dirname, '..');
  const targets = [[path.join(root, 'build', 'icon.png'), 1024], [path.join(root, 'src', 'assets', 'icon.png'), 256]];
  for (const [file, size] of targets) {
    await fs.writeFile(file, await render(size));
    console.log(`已生成 ${path.relative(root, file)}（${size}×${size}）`);
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
module.exports = { drawIcon, render };
