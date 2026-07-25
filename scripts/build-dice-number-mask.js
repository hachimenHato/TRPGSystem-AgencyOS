const path = require('path');
const sharp = require('sharp');

const sourcePath = path.resolve(process.argv[2] || 'assets/dice/owlbear/albedo-iron.jpg');
const outputPath = path.resolve(process.argv[3] || 'assets/dice/owlbear/numerals-60.png');
const scale = 0.6;

function sampleBilinear(data, width, height, x, y) {
  const x0 = Math.max(0, Math.min(width - 1, Math.floor(x)));
  const y0 = Math.max(0, Math.min(height - 1, Math.floor(y)));
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const tx = x - x0;
  const ty = y - y0;
  const top = data[y0 * width + x0] * (1 - tx) + data[y0 * width + x1] * tx;
  const bottom = data[y1 * width + x0] * (1 - tx) + data[y1 * width + x1] * tx;
  return Math.round(top * (1 - ty) + bottom * ty);
}

async function main() {
  const { data, info } = await sharp(sourcePath)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const visited = new Uint8Array(width * height);
  const components = [];
  const threshold = 112;

  for (let start = 0; start < data.length; start += 1) {
    if (visited[start] || data[start] >= threshold) continue;
    const queue = [start];
    visited[start] = 1;
    let cursor = 0;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    let area = 0;
    while (cursor < queue.length) {
      const index = queue[cursor++];
      const x = index % width;
      const y = Math.floor(index / width);
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x);
      maxY = Math.max(maxY, y);
      area += 1;
      const neighbors = [index - 1, index + 1, index - width, index + width];
      for (const next of neighbors) {
        if (next < 0 || next >= data.length || visited[next]) continue;
        const nextX = next % width;
        if (Math.abs(nextX - x) > 1 || data[next] >= threshold) continue;
        visited[next] = 1;
        queue.push(next);
      }
    }
    const componentWidth = maxX - minX + 1;
    const componentHeight = maxY - minY + 1;
    if (area >= 45 && componentWidth >= 6 && componentHeight >= 8 && componentWidth <= 190 && componentHeight <= 230) {
      components.push({ minX, minY, maxX, maxY, width: componentWidth, height: componentHeight, area });
    }
  }

  const output = Buffer.alloc(width * height, 255);
  for (const component of components) {
    const sourceWidth = component.width + 6;
    const sourceHeight = component.height + 6;
    const sourceLeft = component.minX - 3;
    const sourceTop = component.minY - 3;
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));
    const centerX = (component.minX + component.maxX) / 2;
    const centerY = (component.minY + component.maxY) / 2;
    const targetLeft = Math.round(centerX - targetWidth / 2);
    const targetTop = Math.round(centerY - targetHeight / 2);

    for (let y = 0; y < targetHeight; y += 1) {
      for (let x = 0; x < targetWidth; x += 1) {
        const sourceX = sourceLeft + (x + 0.5) / scale - 0.5;
        const sourceY = sourceTop + (y + 0.5) / scale - 0.5;
        const value = sampleBilinear(data, width, height, sourceX, sourceY);
        if (value > 165) continue;
        const outputX = targetLeft + x;
        const outputY = targetTop + y;
        if (outputX < 0 || outputX >= width || outputY < 0 || outputY >= height) continue;
        const outputIndex = outputY * width + outputX;
        output[outputIndex] = Math.min(output[outputIndex], value);
      }
    }
  }

  await sharp(output, { raw: { width, height, channels: 1 } })
    .png({ compressionLevel: 9, palette: true })
    .toFile(outputPath);
  console.log(`Wrote ${path.relative(process.cwd(), outputPath)} with ${components.length} scaled numeral components.`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
