import React, { useEffect, useRef, useState } from "react";
import { Image as ImageIcon, RotateCcw, Upload } from "lucide-react";
import { useI18n } from "../i18n";

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const ALLOWED_MIME = new Set(["image/png", "image/jpeg", "image/webp"]);
const CANVAS_W = 480;
const CANVAS_H = 320;

export interface ContainerImagePickerProps {
  currentImageUrl: string | null;
  containerColor?: string;
  onConfirm: (dataUrl: string) => void | Promise<void>;
  onResetDefault: () => void | Promise<void>;
  onCancel?: () => void;
  saving?: boolean;
  inline?: boolean;
}

export const ContainerImagePicker: React.FC<ContainerImagePickerProps> = ({
  currentImageUrl,
  containerColor = "#6366f1",
  onConfirm,
  onResetDefault,
  onCancel,
  saving = false,
  inline = false,
}) => {
  const { t } = useI18n();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedImageRef = useRef<HTMLImageElement | null>(null);
  const dragOriginRef = useRef<{ x: number; y: number; posX: number; posY: number } | null>(null);

  const [sourceUrl, setSourceUrl] = useState<string | null>(currentImageUrl);
  const [zoom, setZoom] = useState(1);
  const [posX, setPosX] = useState(50);
  const [posY, setPosY] = useState(50);
  const [fitMode, setFitMode] = useState<"cover" | "contain">("cover");
  const [error, setError] = useState<string>("");
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    setSourceUrl(currentImageUrl);
    setZoom(1);
    setPosX(50);
    setPosY(50);
    setFitMode("cover");
    setError("");
    setDirty(false);
  }, [currentImageUrl]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const draw = (img: HTMLImageElement | null) => {
      ctx.clearRect(0, 0, CANVAS_W, CANVAS_H);
      const grad = ctx.createLinearGradient(0, 0, CANVAS_W, CANVAS_H);
      grad.addColorStop(0, "#0f172a");
      grad.addColorStop(1, containerColor || "#312e81");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);

      if (!img || !img.naturalWidth || !img.naturalHeight) return;

      const iw = img.naturalWidth;
      const ih = img.naturalHeight;
      const baseScale = fitMode === "cover"
        ? Math.max(CANVAS_W / iw, CANVAS_H / ih)
        : Math.min(CANVAS_W / iw, CANVAS_H / ih);
      const scale = baseScale * zoom;
      const drawW = iw * scale;
      const drawH = ih * scale;
      const freeX = CANVAS_W - drawW;
      const freeY = CANVAS_H - drawH;
      const offsetX = freeX * (posX / 100);
      const offsetY = freeY * (posY / 100);
      ctx.drawImage(img, offsetX, offsetY, drawW, drawH);
    };

    if (!sourceUrl) {
      loadedImageRef.current = null;
      draw(null);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.onload = () => {
      if (cancelled) return;
      loadedImageRef.current = img;
      draw(img);
    };
    img.onerror = () => {
      if (cancelled) return;
      loadedImageRef.current = null;
      draw(null);
      setError(t("storagePage.imageCorrupt"));
    };
    img.src = sourceUrl;

    return () => {
      cancelled = true;
    };
  }, [sourceUrl, zoom, posX, posY, fitMode, containerColor, t]);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setError("");
    const extValid = /\.(png|jpe?g|webp)$/i.test(file.name);
    if (!ALLOWED_MIME.has(file.type) && !extValid) {
      setError(t("storagePage.imageInvalidFormat"));
      return;
    }
    if (file.size <= 0 || file.size > MAX_IMAGE_BYTES) {
      setError(t("storagePage.imageTooLarge"));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      if (!result.startsWith("data:image/")) {
        setError(t("storagePage.imageCorrupt"));
        return;
      }
      setSourceUrl(result);
      setZoom(1);
      setPosX(50);
      setPosY(50);
      setDirty(true);
    };
    reader.onerror = () => {
      setError(t("storagePage.imageCorrupt"));
    };
    reader.readAsDataURL(file);
  };

  const handleConfirm = async () => {
    if (!sourceUrl || !canvasRef.current) return;
    setError("");
    const exported = canvasRef.current.toDataURL("image/webp", 0.9);
    const dataUrl = exported.startsWith("data:image/webp")
      ? exported
      : canvasRef.current.toDataURL("image/png");
    await onConfirm(dataUrl);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!sourceUrl) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragOriginRef.current = { x: e.clientX, y: e.clientY, posX, posY };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const origin = dragOriginRef.current;
    if (!origin) return;
    const dx = e.clientX - origin.x;
    const dy = e.clientY - origin.y;
    setPosX(Math.max(0, Math.min(100, Math.round(origin.posX + dx * 0.3))));
    setPosY(Math.max(0, Math.min(100, Math.round(origin.posY + dy * 0.3))));
    setDirty(true);
  };

  const handlePointerUp = () => {
    dragOriginRef.current = null;
  };

  return (
    <div className="space-y-3" data-testid="container-image-customizer">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-indigo-500/50 bg-indigo-950/60 px-3 py-1.5 text-xs font-medium text-indigo-200 hover:bg-indigo-900/60">
          <Upload className="h-3.5 w-3.5" />
          <span>{t("storagePage.chooseImageFile")}</span>
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            data-testid="container-image-file-input"
            onChange={handleFileChange}
          />
        </label>

        {(sourceUrl || currentImageUrl) && (
          <button
            type="button"
            disabled={saving}
            data-testid="container-image-reset-btn"
            onClick={() => {
              setSourceUrl(null);
              setError("");
              setDirty(false);
              void onResetDefault();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{t("storagePage.imageResetDefault")}</span>
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          data-testid="container-image-error"
          className="rounded-lg border border-rose-800 bg-rose-950/60 px-3 py-2 text-xs text-rose-200"
        >
          {error}
        </div>
      )}

      {sourceUrl ? (
        <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <canvas
            ref={canvasRef}
            width={CANVAS_W}
            height={CANVAS_H}
            data-testid="container-image-preview-canvas"
            className="storage-image-crop-canvas"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-300">
            <label className="space-y-1">
              <span>{t("storagePage.imageFit")}</span>
              <select
                value={fitMode}
                onChange={(e) => {
                  setFitMode(e.target.value === "contain" ? "contain" : "cover");
                  setDirty(true);
                }}
                className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200"
              >
                <option value="cover">{t("storagePage.imageFitCover")}</option>
                <option value="contain">{t("storagePage.imageFitContain")}</option>
              </select>
            </label>

            <label className="space-y-1">
              <span>{t("storagePage.imageZoom")} ({Math.round(zoom * 100)}%)</span>
              <input
                type="range"
                min="1"
                max="2.5"
                step="0.05"
                value={zoom}
                onChange={(e) => {
                  setZoom(Number(e.target.value));
                  setDirty(true);
                }}
                className="w-full"
              />
            </label>

            <label className="space-y-1">
              <span>{t("storagePage.imagePosX")} ({posX}%)</span>
              <input
                type="range"
                min="0"
                max="100"
                value={posX}
                onChange={(e) => {
                  setPosX(Number(e.target.value));
                  setDirty(true);
                }}
                className="w-full"
              />
            </label>

            <label className="space-y-1">
              <span>{t("storagePage.imagePosY")} ({posY}%)</span>
              <input
                type="range"
                min="0"
                max="100"
                value={posY}
                onChange={(e) => {
                  setPosY(Number(e.target.value));
                  setDirty(true);
                }}
                className="w-full"
              />
            </label>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-6 text-center text-xs text-slate-400">
          <ImageIcon className="mb-2 h-6 w-6 text-slate-500" />
          <span>{t("storagePage.chooseImageFile")}</span>
        </div>
      )}

      {!inline && (
        <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
          {onCancel && (
            <button
              type="button"
              disabled={saving}
              onClick={onCancel}
              className="rounded-lg bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-700"
            >
              {t("common.cancel")}
            </button>
          )}
          {sourceUrl && (
            <button
              type="button"
              disabled={saving || (!dirty && sourceUrl === currentImageUrl)}
              data-testid="container-image-confirm-btn"
              onClick={() => void handleConfirm()}
              className="rounded-lg bg-indigo-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-indigo-500 disabled:opacity-45"
            >
              {t("storagePage.imageConfirm")}
            </button>
          )}
        </div>
      )}

      {inline && sourceUrl && dirty && (
        <div className="flex justify-end">
          <button
            type="button"
            disabled={saving}
            data-testid="container-image-apply-draft-btn"
            onClick={() => void handleConfirm()}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-500"
          >
            {t("storagePage.imageConfirm")}
          </button>
        </div>
      )}
    </div>
  );
};
