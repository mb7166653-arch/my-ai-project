import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import { Camera, RefreshCw, X, AlertCircle } from 'lucide-react';

export interface CapturedPhoto {
  mimeType: 'image/jpeg';
  data: string; // base64 without data URL prefix
  previewUrl: string; // data URL for UI preview
}

interface CameraModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCapture: (photo: CapturedPhoto) => void;
}

const MAX_DIMENSION = 1280;
const JPEG_QUALITY = 0.82;

function compressImageToJpeg(
  source: HTMLVideoElement | HTMLImageElement,
  naturalWidth: number,
  naturalHeight: number
): CapturedPhoto | null {
  if (naturalWidth <= 0 || naturalHeight <= 0) return null;
  let targetW = naturalWidth;
  let targetH = naturalHeight;
  if (targetW > MAX_DIMENSION || targetH > MAX_DIMENSION) {
    const scale = MAX_DIMENSION / Math.max(targetW, targetH);
    targetW = Math.round(targetW * scale);
    targetH = Math.round(targetH * scale);
  }
  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0, targetW, targetH);
  const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
  const commaIndex = dataUrl.indexOf(',');
  if (commaIndex === -1) return null;
  return {
    mimeType: 'image/jpeg',
    data: dataUrl.slice(commaIndex + 1),
    previewUrl: dataUrl,
  };
}

export function CameraModal({ isOpen, onClose, onCapture }: CameraModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stopCameraStream = useCallback(() => {
    const stream = streamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
  }, []);

  useEffect(() => {
    if (!isOpen) {
      stopCameraStream();
      setError(null);
      return;
    }

    let cancelled = false;

    const startCamera = async () => {
      stopCameraStream();
      setError(null);

      if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
        setError('Live camera preview is not available here. You can open the device camera below.');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: facingMode } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
          if (!cancelled) {
            setCameraReady(true);
          }
        }
      } catch (err) {
        if (cancelled) return;
        const name = (err as { name?: string })?.name ?? '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setError(
            'Camera permission denied. Please allow camera access in your device settings to take a photo.'
          );
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          setError('No camera was found on this device.');
        } else {
          setError('Could not open the camera preview. You can try the device camera button below.');
        }
      }
    };

    void startCamera();

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelled = true;
      window.removeEventListener('keydown', handleKeyDown);
      stopCameraStream();
    };
  }, [isOpen, facingMode, onClose, stopCameraStream]);

  if (!isOpen) return null;

  const handleShutter = () => {
    const video = videoRef.current;
    if (!video || !cameraReady) return;
    const photo = compressImageToJpeg(video, video.videoWidth, video.videoHeight);
    if (!photo) {
      setError('Could not capture photo. Please try again.');
      return;
    }
    stopCameraStream();
    onCapture(photo);
  };

  const handleFallbackCapture = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Please capture an image using your camera.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) {
        setError('Could not read the captured photo.');
        return;
      }
      const img = new Image();
      img.onload = () => {
        const photo = compressImageToJpeg(img, img.naturalWidth, img.naturalHeight);
        if (photo) {
          stopCameraStream();
          onCapture(photo);
        } else {
          setError('Could not process the captured photo.');
        }
      };
      img.onerror = () => setError('Could not load the captured photo.');
      img.src = result;
    };
    reader.onerror = () => setError('Could not read the captured photo.');
    reader.readAsDataURL(file);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black flex flex-col justify-between pt-safe pb-safe"
      role="dialog"
      aria-modal="true"
      aria-label="Camera"
    >
      {/* Top Bar */}
      <div className="h-14 px-4 flex items-center justify-between text-white shrink-0">
        <button
          type="button"
          onClick={() => {
            stopCameraStream();
            onClose();
          }}
          aria-label="Close camera"
          className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-white/15 transition-colors cursor-pointer"
        >
          <X className="w-6 h-6" />
        </button>

        <span className="text-[15px] font-medium">Take a photo</span>

        <button
          type="button"
          onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
          aria-label="Switch camera"
          title="Switch camera"
          className="min-w-[44px] min-h-[44px] rounded-full flex items-center justify-center hover:bg-white/15 transition-colors cursor-pointer"
        >
          <RefreshCw className="w-5 h-5" />
        </button>
      </div>

      {/* Live Preview or Error */}
      <div className="flex-1 min-h-0 flex items-center justify-center overflow-hidden px-4">
        {error ? (
          <div className="max-w-xs text-center text-white space-y-4">
            <div className="mx-auto w-12 h-12 rounded-full bg-white/10 flex items-center justify-center">
              <AlertCircle className="w-6 h-6" />
            </div>
            <p className="text-sm text-white/90 leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[46px] px-6 rounded-full bg-white text-[#0d0d0d] text-sm font-medium inline-flex items-center gap-2 hover:bg-white/90 transition-colors cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>Open device camera</span>
            </button>
          </div>
        ) : (
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            className="max-h-full max-w-full rounded-2xl object-contain bg-black"
          />
        )}
      </div>

      {/* Bottom Shutter */}
      <div className="py-6 flex flex-col items-center justify-center gap-3 shrink-0">
        {!error && (
          <button
            type="button"
            onClick={handleShutter}
            disabled={!cameraReady}
            aria-label="Capture photo"
            className="w-[72px] h-[72px] rounded-full border-4 border-white flex items-center justify-center disabled:opacity-40 active:scale-95 transition-transform cursor-pointer"
          >
            <span className="w-[56px] h-[56px] rounded-full bg-white block" />
          </button>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          onChange={handleFallbackCapture}
          className="hidden"
        />
      </div>
    </div>
  );
}
