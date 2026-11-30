export async function preferNativeCameraResolution(track: MediaStreamTrack) {
  const capabilities = track.getCapabilities?.();
  const maxWidth = capabilities?.width?.max;
  const maxHeight = capabilities?.height?.max;
  if (!maxWidth || !maxHeight) return;
  const settings = track.getSettings();
  const currentArea = (settings.width ?? 0) * (settings.height ?? 0);
  const modes = [
    [Math.min(maxWidth, 3840), Math.min(maxHeight, 2160)],
    [3840, 2160], [2560, 1440], [1920, 1080], [1600, 1200], [1280, 720],
  ].filter(([width, height]) => width <= maxWidth && height <= maxHeight && width * height > currentArea);
  const tried = new Set<string>();
  for (const [width, height] of modes) {
    const key = `${width}x${height}`;
    if (tried.has(key)) continue;
    tried.add(key);
    try {
      await track.applyConstraints({ ...track.getConstraints(), width: { exact: width }, height: { exact: height }, resizeMode: "none" } as MediaTrackConstraints);
      return;
    } catch {
      // Capability ranges can contain width/height pairs the driver cannot provide together.
    }
  }
}
