import type { ScanningRoi } from "../types";

// Start calibration with a visible card-shaped guide inside the camera preview.
export function centeredTurboRoi(viewWidth: number, viewHeight: number): ScanningRoi {
  const ratio = 63 / 88;
  const heightPx = Math.min(viewHeight * 0.65, viewWidth * 0.65 / ratio);
  const width = heightPx * ratio / viewWidth;
  const height = heightPx / viewHeight;
  return { x: (1 - width) / 2, y: (1 - height) / 2, width, height };
}

// The calibration is drawn over the viewport. The detector reads native pixels.
export function slotOnSensor(
  roi: ScanningRoi, width: number, height: number, viewWidth: number, viewHeight: number,
  rotation: number, mirror: boolean, flip: boolean, zoom: number,
): ScanningRoi | null {
  if (Math.min(width, height, viewWidth, viewHeight) <= 0) return null;
  const sideways = rotation === 90 || rotation === 270;
  const imageWidth = sideways ? height : width;
  const imageHeight = sideways ? width : height;
  const scale = Math.min(viewWidth / imageWidth, viewHeight / imageHeight) * zoom;
  const points = [[roi.x, roi.y], [roi.x + roi.width, roi.y + roi.height]].map(([u, v]) => {
    const x = (u - 0.5) * viewWidth / scale;
    const y = (v - 0.5) * viewHeight / scale;
    const [rx, ry] = rotation === 90 ? [y, -x] : rotation === 180 ? [-x, -y]
      : rotation === 270 ? [-y, x] : [x, y];
    return [0.5 + rx / width * (mirror ? -1 : 1), 0.5 + ry / height * (flip ? -1 : 1)];
  });
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  const w = Math.max(...xs) - x;
  const h = Math.max(...ys) - y;
  const pixelWidth = w * width;
  const pixelHeight = h * height;
  const ratio = Math.min(pixelWidth, pixelHeight) / Math.max(pixelWidth, pixelHeight);
  if (![x, y, w, h].every(Number.isFinite) || x < -0.002 || y < -0.002
    || x + w > 1.002 || y + h > 1.002 || w * h > 0.45
    || Math.min(pixelWidth, pixelHeight) < 90 || ratio < 0.53 || ratio > 0.91) return null;
  return { x: Math.max(0, x), y: Math.max(0, y), width: w, height: h };
}

// Leave space to see the whole outline even when the guide follows the card edges.
export function slotSample(roi: ScanningRoi): ScanningRoi {
  const dx = roi.width * 0.075;
  const dy = roi.height * 0.075;
  const x = Math.max(0, roi.x - dx);
  const y = Math.max(0, roi.y - dy);
  return {
    x, y,
    width: Math.min(1, roi.x + roi.width + dx) - x,
    height: Math.min(1, roi.y + roi.height + dy) - y,
  };
}
