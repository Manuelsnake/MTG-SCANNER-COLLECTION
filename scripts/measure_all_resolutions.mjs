import { execSync } from 'node:child_process';
import fs from 'node:fs';

const resolutions = [
  { name: '1280x720', width: 1280, height: 720 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '1920x1080', width: 1920, height: 1080 },
];

const edgePath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';

for (const res of resolutions) {
  console.log(`\n======================================================`);
  console.log(`MEASURING REAL RENDERED DOM AT ${res.name} (width=${res.width}, height=${res.height})`);
  console.log(`======================================================`);

  try {
    const rawOutput = execSync(
      `"${edgePath}" --headless --disable-gpu --window-size=${res.width},${res.height} --virtual-time-budget=3000 --dump-dom http://localhost:1420/preview2d.html`,
      { maxBuffer: 10 * 1024 * 1024, encoding: 'utf-8' }
    );

    const marker = 'data-metrics="';
    const idx = rawOutput.indexOf(marker);
    if (idx !== -1) {
      const endIdx = rawOutput.indexOf('"', idx + marker.length);
      const raw = rawOutput.slice(idx + marker.length, endIdx);
      const metrics = JSON.parse(raw.replace(/&quot;/g, '"'));

      console.log(`Viewport: ${metrics.viewportWidth} x ${metrics.viewportHeight}`);
      console.log(`Top Bar:`, metrics.topBar);
      console.log(`Top-Left Preview Panel:`, metrics.previewPanel);
      console.log(`Bottom-Left Controls Panel:`, metrics.controlsPanel);
      console.log(`Top-Right Pila Panel:`, metrics.pilaPanel);
      console.log(`Bottom-Right Priority Panel:`, metrics.priorityPanel);
      console.log(`Bottom Center Hand Dock:`, metrics.handDock);
      console.log(`Sectors Rendered: ${metrics.sectorsCount}`);

      console.log(`\n--- Collision & Clearance Analysis ---`);
      console.log(`Left Column Gap (Controls.top - Preview.bottom): ${metrics.leftColGap}px ${metrics.leftColGap >= 0 ? '✅ NO COLLISION' : '❌ COLLISION'}`);
      console.log(`Right Column Gap (Priority.top - Pila.bottom): ${metrics.rightColGap}px ${metrics.rightColGap >= 0 ? '✅ NO COLLISION' : '❌ COLLISION'}`);
      console.log(`Hand Dock Left Clearance (Hand.left - Controls.right): ${metrics.handLeftGap}px ${metrics.handLeftGap >= 0 ? '✅ NO COLLISION' : '❌ COLLISION'}`);
      console.log(`Hand Dock Right Clearance (Priority.left - Hand.right): ${metrics.handRightGap}px ${metrics.handRightGap >= 0 ? '✅ NO COLLISION' : '❌ COLLISION'}`);
      console.log(`Overall Collisions Detected: ${metrics.hasCollisions ? '❌ YES' : '✅ NONE'}`);
    } else {
      console.log('data-metrics marker not found in DOM dump. Output length:', rawOutput.length);
      if (rawOutput.includes('c2d-table-wrapper')) {
        console.log('c2d-table-wrapper is present!');
      }
    }
  } catch (err) {
    console.error(`Error during measurement of ${res.name}:`, err.message);
  }
}
