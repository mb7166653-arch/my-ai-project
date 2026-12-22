import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, MicOff, RefreshCw, Video, VideoOff, X } from 'lucide-react';
import { auth } from '../lib/firebase';
import { buildLiveWsUrl } from '../lib/apiConfig';
import type { LanguageCode } from '../lib/validation';
import { BrandMark } from './BrandMark';
import {
  SnakeGameView,
  type GameVoiceSignals,
  type GameVoiceStatus,
} from './SnakeGameView';

interface LiveVoiceModalProps {
  isOpen: boolean;
  profile: {
    name: string;
    age: number;
    language: LanguageCode;
  };
  onClose: () => void;
}

type LiveStatus = GameVoiceStatus;

const INPUT_TARGET_SAMPLE_RATE = 16000;
const OUTPUT_SAMPLE_RATE = 24000;
const VIDEO_FRAME_INTERVAL_MS = 1200; // <= 1 FPS
const VIDEO_MAX_DIMENSION = 640;

function downsampleToInt16Pcm(input: Float32Array, sourceRate: number, targetRate: number): Int16Array {
  if (sourceRate === targetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const s = Math.max(-1, Math.min(1, input[i]));
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  const ratio = sourceRate / targetRate;
  const newLength = Math.floor(input.length / ratio);
  const out = new Int16Array(newLength);
  for (let i = 0; i < newLength; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const s0 = input[idx] ?? 0;
    const s1 = input[Math.min(idx + 1, input.length - 1)] ?? s0;
    const sample = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
    out[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToFloat32Pcm(base64: string): { samples: Float32Array; rms: number } {
  const binary = atob(base64);
  const byteLength = binary.length;
  const sampleCount = Math.floor(byteLength / 2);
  const view = new DataView(new ArrayBuffer(sampleCount * 2));
  for (let i = 0; i < sampleCount * 2; i++) {
    view.setUint8(i, binary.charCodeAt(i));
  }
  const samples = new Float32Array(sampleCount);
  let sumSq = 0;
  for (let i = 0; i < sampleCount; i++) {
    const value = view.getInt16(i * 2, true) / 0x8000;
    samples[i] = value;
    sumSq += value * value;
  }
  const rms = sampleCount > 0 ? Math.sqrt(sumSq / sampleCount) : 0;
  return { samples, rms };
}

function computeRms(input: Float32Array): number {
  let sumSq = 0;
  for (let i = 0; i < input.length; i++) {
    sumSq += input[i] * input[i];
  }
  return input.length > 0 ? Math.sqrt(sumSq / input.length) : 0;
}

function getReadableMediaError(err: unknown, kind: 'mic' | 'camera'): string {
  const name = (err as { name?: string })?.name ?? '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return kind === 'mic'
      ? 'Microphone permission was denied. Please allow microphone access to start Live Voice.'
      : 'Camera permission was denied. Please allow camera access to show objects during Live Voice.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return kind === 'mic'
      ? 'No microphone was found on this device.'
      : 'No camera was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return kind === 'mic'
      ? 'Microphone is busy in another app. Close it and try again.'
      : 'Camera is busy in another app. Close it and try again.';
  }
  return kind === 'mic'
    ? 'Could not access the microphone. Please check your device settings.'
    : 'Could not start the camera. Please try again.';
}

export function LiveVoiceModal({ isOpen, profile, onClose }: LiveVoiceModalProps) {
  const [status, setStatus] = useState<LiveStatus>('connecting');
  const [isMuted, setIsMuted] = useState(false);
  const [isCameraOn, setIsCameraOn] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<'environment' | 'user'>('environment');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const timeDomainBufRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const freqBufRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef(0);

  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camStreamRef = useRef<MediaStream | null>(null);
  const videoTimerRef = useRef<number | null>(null);

  const isMutedRef = useRef(false);
  const isClosingRef = useRef(false);
  const isReadyRef = useRef(false);
  const isCameraOnRef = useRef(false);
  const speakingUntilRef = useRef(0);
  const micLevelRef = useRef(0);
  const lastUserSpeechAtRef = useRef(0);
  const userTurnActiveRef = useRef(false);
  const statusRef = useRef<LiveStatus>('connecting');

  const profileRef = useRef(profile);
  profileRef.current = profile;

  const setSyncedStatus = useCallback((next: LiveStatus) => {
    statusRef.current = next;
    setStatus(next);
  }, []);

  const stopPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore already stopped sources
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    speakingUntilRef.current = 0;
  }, []);

  const getGameSignals = useCallback((): GameVoiceSignals => {
    const micRms = micLevelRef.current;
    micLevelRef.current *= 0.88;

    const analyser = outputAnalyserRef.current;
    const isSpeakingAudio = activeSourcesRef.current.size > 0;

    if (!analyser || !isSpeakingAudio) {
      return {
        speechRms: 0,
        speechLowBand: 0,
        speechHighBand: 0,
        micRms,
        isSpeakingAudio: false,
      };
    }

    let timeBuf = timeDomainBufRef.current;
    if (!timeBuf || timeBuf.length !== analyser.fftSize) {
      timeBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));
      timeDomainBufRef.current = timeBuf;
    }
    let freqBuf = freqBufRef.current;
    if (!freqBuf || freqBuf.length !== analyser.frequencyBinCount) {
      freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      freqBufRef.current = freqBuf;
    }

    analyser.getByteTimeDomainData(timeBuf);
    analyser.getByteFrequencyData(freqBuf);

    let sumSq = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      const normalized = (timeBuf[i] - 128) / 128;
      sumSq += normalized * normalized;
    }
    const speechRms = Math.sqrt(sumSq / timeBuf.length);

    // 24kHz / 256 FFT => ~93.75 Hz per bin.
    // Low vocal formants (~180–940 Hz -> bins 2–10) drive open/rounded vowel shapes.
    // Mid-high speech energy (~940–3200 Hz -> bins 11–34) drives softer articulation.
    let lowSum = 0;
    const lowEnd = Math.min(10, freqBuf.length - 1);
    for (let i = 2; i <= lowEnd; i++) {
      lowSum += freqBuf[i];
    }
    let highSum = 0;
    const highEnd = Math.min(34, freqBuf.length - 1);
    for (let i = 11; i <= highEnd; i++) {
      highSum += freqBuf[i];
    }

    return {
      speechRms,
      speechLowBand: lowSum / Math.max(1, lowEnd - 1) / 255,
      speechHighBand: highSum / Math.max(1, highEnd - 10) / 255,
      micRms,
      isSpeakingAudio: true,
    };
  }, []);

  const stopCamera = useCallback(() => {
    isCameraOnRef.current = false;
    setIsCameraOn(false);
    if (videoTimerRef.current !== null) {
      window.clearInterval(videoTimerRef.current);
      videoTimerRef.current = null;
    }
    if (camStreamRef.current) {
      camStreamRef.current.getTracks().forEach((t) => t.stop());
      camStreamRef.current = null;
    }
    if (videoElRef.current) {
      videoElRef.current.srcObject = null;
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'camera_state', enabled: false }));
    }
  }, []);

  const sendVideoFrame = useCallback(() => {
    if (isClosingRef.current || !isReadyRef.current || !isCameraOnRef.current) return;
    const ws = wsRef.current;
    const video = videoElRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN || !video || video.readyState < 2) return;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) return;

    const scale = Math.min(1, VIDEO_MAX_DIMENSION / Math.max(vw, vh));
    const width = Math.max(1, Math.round(vw * scale));
    const height = Math.max(1, Math.round(vh * scale));

    let canvas = canvasRef.current;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvasRef.current = canvas;
    }
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.68);
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) return;
    const base64 = dataUrl.slice(commaIdx + 1);
    if (base64.length > 350_000) return;

    try {
      ws.send(JSON.stringify({ type: 'video', data: base64 }));
    } catch {
      // ignore send errors on closing socket
    }
  }, []);

  const startCamera = useCallback(
    async (facing: 'environment' | 'user') => {
      setCameraError(null);
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraError('Live camera is not supported in this browser.');
        return;
      }

      // Stop any existing camera stream before starting the new facing direction.
      if (camStreamRef.current) {
        camStreamRef.current.getTracks().forEach((t) => t.stop());
        camStreamRef.current = null;
      }
      if (videoTimerRef.current !== null) {
        window.clearInterval(videoTimerRef.current);
        videoTimerRef.current = null;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            width: { ideal: 640 },
            height: { ideal: 480 },
          },
          audio: false,
        });

        if (isClosingRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        camStreamRef.current = stream;
        isCameraOnRef.current = true;
        setIsCameraOn(true);
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'camera_state', enabled: true }));
        }

        videoTimerRef.current = window.setInterval(sendVideoFrame, VIDEO_FRAME_INTERVAL_MS);
        window.setTimeout(sendVideoFrame, 400);
      } catch (err) {
        isCameraOnRef.current = false;
        setIsCameraOn(false);
        setCameraError(getReadableMediaError(err, 'camera'));
      }
    },
    [sendVideoFrame]
  );

  // Attach camStream to video element whenever camera turns on.
  useEffect(() => {
    if (isCameraOn && videoElRef.current && camStreamRef.current) {
      videoElRef.current.srcObject = camStreamRef.current;
      void videoElRef.current.play().catch(() => {
        // Autoplay muted video fallback ignored
      });
    }
  }, [isCameraOn]);

  const cleanupSession = useCallback(() => {
    if (isClosingRef.current) return;
    isClosingRef.current = true;
    isReadyRef.current = false;
    userTurnActiveRef.current = false;

    stopCamera();
    stopPlaybackQueue();

    if (processorRef.current) {
      processorRef.current.onaudioprocess = null;
      try {
        processorRef.current.disconnect();
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputAnalyserRef.current) {
      try {
        outputAnalyserRef.current.disconnect();
      } catch {
        // ignore
      }
      outputAnalyserRef.current = null;
    }
    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (wsRef.current) {
      const ws = wsRef.current;
      wsRef.current = null;
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'end' }));
        }
        ws.close();
      } catch {
        // ignore
      }
    }
  }, [stopCamera, stopPlaybackQueue]);

  // Keep Thinking state crisp while waiting briefly after the user stops speaking.
  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setInterval(() => {
      if (isClosingRef.current || !isReadyRef.current || isMutedRef.current) return;
      if (activeSourcesRef.current.size > 0) return;
      if (statusRef.current === 'listening' && userTurnActiveRef.current) {
        if (Date.now() - lastUserSpeechAtRef.current > 700) {
          setSyncedStatus('thinking');
        }
      }
    }, 200);
    return () => window.clearInterval(timer);
  }, [isOpen, setSyncedStatus]);

  // Turn off live camera immediately if the app goes to background.
  useEffect(() => {
    if (!isOpen) return;
    const handleVisibilityChange = () => {
      if (document.hidden && isCameraOnRef.current) {
        stopCamera();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [isOpen, stopCamera]);

  // Main Live Voice session lifecycle.
  useEffect(() => {
    if (!isOpen) return;

    isClosingRef.current = false;
    isReadyRef.current = false;
    isMutedRef.current = false;
    setIsMuted(false);
    setErrorMessage(null);
    setCameraError(null);
    setSyncedStatus('connecting');

    let cancelled = false;

    const startSession = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setErrorMessage('Live Voice requires microphone support, which is not available on this device.');
        setSyncedStatus('error');
        return;
      }

      const currentUser = auth.currentUser;
      if (!currentUser) {
        setErrorMessage('Please sign in with Google before starting Live Voice.');
        setSyncedStatus('error');
        return;
      }

      let idToken = '';
      try {
        idToken = await currentUser.getIdToken();
      } catch {
        setErrorMessage('Could not verify your sign-in session. Please try again.');
        setSyncedStatus('error');
        return;
      }

      if (cancelled || isClosingRef.current) return;

      // Request microphone strictly when Live Voice is opened.
      let micStream: MediaStream;
      try {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      } catch (err) {
        if (!cancelled && !isClosingRef.current) {
          setErrorMessage(getReadableMediaError(err, 'mic'));
          setSyncedStatus('error');
        }
        return;
      }

      if (cancelled || isClosingRef.current) {
        micStream.getTracks().forEach((t) => t.stop());
        return;
      }
      micStreamRef.current = micStream;

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const inputCtx = new AudioCtx({ sampleRate: INPUT_TARGET_SAMPLE_RATE });
      const outputCtx = new AudioCtx({ sampleRate: OUTPUT_SAMPLE_RATE });
      const outputAnalyser = outputCtx.createAnalyser();
      outputAnalyser.fftSize = 256;
      outputAnalyser.smoothingTimeConstant = 0.28;
      outputAnalyser.connect(outputCtx.destination);

      inputCtxRef.current = inputCtx;
      outputCtxRef.current = outputCtx;
      outputAnalyserRef.current = outputAnalyser;
      void inputCtx.resume().catch(() => {});
      void outputCtx.resume().catch(() => {});

      let liveWsUrl: string;
      try {
        liveWsUrl = buildLiveWsUrl();
      } catch (err) {
        cleanupSession();
        if (!cancelled) {
          setErrorMessage(
            err instanceof Error ? err.message : 'Unable to connect to the Live Voice server.'
          );
          setSyncedStatus('error');
        }
        return;
      }
      const ws = new WebSocket(liveWsUrl);
      wsRef.current = ws;

      const playAudioChunk = (base64: string) => {
        const ctx = outputCtxRef.current;
        const analyser = outputAnalyserRef.current;
        if (!ctx || !analyser || isClosingRef.current) return;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        const { samples } = base64ToFloat32Pcm(base64);
        if (samples.length === 0) return;

        userTurnActiveRef.current = false;
        const buffer = ctx.createBuffer(1, samples.length, OUTPUT_SAMPLE_RATE);
        buffer.copyToChannel(new Float32Array(samples), 0);

        const source = ctx.createBufferSource();
        source.buffer = buffer;
        // Route live Gemini 24kHz PCM strictly through AnalyserNode for real-time lip sync.
        source.connect(analyser);

        const now = ctx.currentTime;
        const startAt = Math.max(now + 0.02, nextStartTimeRef.current);
        nextStartTimeRef.current = startAt + buffer.duration;
        speakingUntilRef.current = nextStartTimeRef.current;

        activeSourcesRef.current.add(source);
        setSyncedStatus('speaking');

        source.onended = () => {
          activeSourcesRef.current.delete(source);
          if (activeSourcesRef.current.size === 0 && !isClosingRef.current && isReadyRef.current) {
            setSyncedStatus(isMutedRef.current ? 'muted' : 'listening');
          }
        };

        source.start(startAt);
      };

      const startMicStreaming = () => {
        if (isClosingRef.current || !inputCtxRef.current || !micStreamRef.current) return;
        const ctx = inputCtxRef.current;
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => {});
        }
        const source = ctx.createMediaStreamSource(micStreamRef.current);
        const processor = ctx.createScriptProcessor(2048, 1, 1);
        sourceNodeRef.current = source;
        processorRef.current = processor;

        processor.onaudioprocess = (event) => {
          if (isClosingRef.current || !isReadyRef.current) return;
          const channel = event.inputBuffer.getChannelData(0);
          if (isMutedRef.current) {
            micLevelRef.current = 0;
            return;
          }
          const rms = computeRms(channel);
          micLevelRef.current = Math.max(micLevelRef.current, rms);
          if (rms > 0.032) {
            lastUserSpeechAtRef.current = Date.now();
            if (activeSourcesRef.current.size === 0) {
              userTurnActiveRef.current = true;
              if (statusRef.current === 'thinking') {
                setSyncedStatus('listening');
              }
            }
          }

          const socket = wsRef.current;
          if (!socket || socket.readyState !== WebSocket.OPEN) return;

          const pcm = downsampleToInt16Pcm(channel, ctx.sampleRate, INPUT_TARGET_SAMPLE_RATE);
          if (pcm.length === 0) return;

          try {
            socket.send(
              JSON.stringify({
                type: 'audio',
                data: int16ToBase64(pcm),
              })
            );
          } catch {
            // ignore transient close race
          }
        };

        source.connect(processor);
        processor.connect(ctx.destination);
      };

      ws.onopen = () => {
        if (isClosingRef.current) return;
        ws.send(
          JSON.stringify({
            type: 'auth',
            token: idToken,
            profile: {
              name: profileRef.current.name,
              age: profileRef.current.age,
              language: profileRef.current.language,
            },
          })
        );
      };

      ws.onmessage = (event) => {
        if (isClosingRef.current) return;
        let payload: { type?: string; data?: string; error?: string };
        try {
          payload = JSON.parse(String(event.data));
        } catch {
          return;
        }

        if (payload.type === 'ready') {
          isReadyRef.current = true;
          startMicStreaming();
          setSyncedStatus(isMutedRef.current ? 'muted' : 'listening');
          return;
        }

        if (payload.type === 'audio' && typeof payload.data === 'string') {
          playAudioChunk(payload.data);
          return;
        }

        if (payload.type === 'interrupted') {
          stopPlaybackQueue();
          userTurnActiveRef.current = false;
          if (isReadyRef.current) {
            setSyncedStatus(isMutedRef.current ? 'muted' : 'listening');
          }
          return;
        }

        if (payload.type === 'turn_complete') {
          userTurnActiveRef.current = false;
          if (activeSourcesRef.current.size === 0 && isReadyRef.current) {
            setSyncedStatus(isMutedRef.current ? 'muted' : 'listening');
          }
          return;
        }

        if (payload.type === 'error') {
          setErrorMessage(
            payload.error || 'Live Voice is unavailable right now. Please try again later.'
          );
          setSyncedStatus('error');
          cleanupSession();
        }
      };

      ws.onerror = () => {
        if (isClosingRef.current || statusRef.current === 'error') return;
        setErrorMessage('Could not connect to Live Voice. Please check your internet and try again.');
        setSyncedStatus('error');
        cleanupSession();
      };

      ws.onclose = () => {
        if (isClosingRef.current || statusRef.current === 'error') return;
        setErrorMessage('Live Voice session ended. Tap Live Voice to start again.');
        setSyncedStatus('error');
        cleanupSession();
      };
    };

    void startSession();

    return () => {
      cancelled = true;
      cleanupSession();
    };
  }, [isOpen, cleanupSession, setSyncedStatus, stopPlaybackQueue]);

  if (!isOpen) return null;

  const handleToggleMute = () => {
    const nextMuted = !isMuted;
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);
    if (micStreamRef.current) {
      micStreamRef.current.getAudioTracks().forEach((track) => {
        track.enabled = !nextMuted;
      });
    }
    if (status !== 'speaking' && status !== 'connecting' && status !== 'error') {
      setSyncedStatus(nextMuted ? 'muted' : 'listening');
    }
  };

  const handleToggleCamera = () => {
    if (isCameraOn) {
      stopCamera();
      setCameraError(null);
    } else {
      void startCamera(cameraFacing);
    }
  };

  const handleSwitchCamera = () => {
    const nextFacing = cameraFacing === 'environment' ? 'user' : 'environment';
    setCameraFacing(nextFacing);
    if (isCameraOn) {
      void startCamera(nextFacing);
    }
  };

  const handleEnd = () => {
    cleanupSession();
    onClose();
  };

  const statusLabel =
    status === 'connecting'
      ? 'Connecting...'
      : status === 'thinking'
        ? 'Thinking...'
        : status === 'speaking'
          ? 'Speaking'
          : status === 'muted'
            ? 'Microphone muted'
            : status === 'error'
              ? 'Live Voice unavailable'
              : 'Listening';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Pyari AI Live Voice"
      className="fixed inset-0 z-50 bg-white text-[#0d0d0d] flex flex-col justify-between pt-safe pb-safe"
    >
      {/* Minimal Header */}
      <header className="h-14 px-5 flex items-center justify-center shrink-0">
        <div className="flex items-center gap-2 text-[16px] font-semibold tracking-tight text-[#0d0d0d]">
          <BrandMark size={22} />
          <span>Pyari AI</span>
        </div>
      </header>

      {/* Center Live Mobile Snake Game (+ optional live camera preview only when turned on) */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 min-h-0 gap-3.5">
        {isCameraOn && (
          <div className="relative w-full max-w-[230px] aspect-[4/3] rounded-[22px] overflow-hidden border border-[#e5e5e5] bg-[#f4f4f4] shrink-0">
            <video
              ref={videoElRef}
              playsInline
              muted
              autoPlay
              className={`w-full h-full object-cover ${cameraFacing === 'user' ? '-scale-x-100' : ''}`}
            />
            <button
              type="button"
              onClick={handleSwitchCamera}
              aria-label="Switch camera"
              title="Switch camera"
              className="absolute bottom-2 right-2 w-9 h-9 rounded-full bg-white/90 text-[#0d0d0d] border border-[#e5e5e5] flex items-center justify-center hover:bg-white transition-colors cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Continuous Mobile Snake Game (replaces avatar completely) */}
        <SnakeGameView
          status={status}
          compact={isCameraOn}
          getSignals={getGameSignals}
        />

        {/* Short State Label Only — No Transcripts */}
        <div className="text-center max-w-sm">
          <p
            role="status"
            aria-live="polite"
            className="text-[15px] font-medium tracking-tight text-[#0d0d0d] flex items-center justify-center gap-2"
          >
            {(status === 'listening' || status === 'speaking' || status === 'thinking' || status === 'connecting') && (
              <span
                className={`w-2 h-2 rounded-full ${
                  status === 'speaking'
                    ? 'bg-[#0d0d0d] animate-pulse'
                    : status === 'listening'
                      ? 'bg-[#16a34a] animate-pulse'
                      : 'bg-[#767676] animate-pulse'
                }`}
                aria-hidden="true"
              />
            )}
            <span>{statusLabel}</span>
          </p>
          {errorMessage && (
            <p className="mt-2 text-[13px] leading-relaxed text-[#555555]">
              {errorMessage}
            </p>
          )}
          {cameraError && !errorMessage && (
            <p role="alert" className="mt-2 text-[12.5px] leading-snug text-[#555555]">
              {cameraError}
            </p>
          )}
        </div>
      </main>

      {/* Bottom Controls */}
      <footer className="shrink-0 px-6 pb-6 pt-3 flex flex-col items-center gap-4">
        <div className="flex items-center justify-center gap-5">
          {/* Optional Live Camera Toggle */}
          <button
            type="button"
            onClick={handleToggleCamera}
            disabled={status === 'connecting' || status === 'error'}
            aria-label={isCameraOn ? 'Turn off live camera' : 'Turn on live camera'}
            aria-pressed={isCameraOn}
            title={isCameraOn ? 'Turn off camera' : 'Live camera'}
            className={`w-15 h-15 min-w-[60px] min-h-[60px] rounded-full flex items-center justify-center border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              isCameraOn
                ? 'bg-[#0d0d0d] text-white border-[#0d0d0d] hover:bg-[#262626]'
                : 'bg-[#f4f4f4] text-[#0d0d0d] border-[#e5e5e5] hover:bg-[#e9e9e9]'
            }`}
          >
            {isCameraOn ? <VideoOff className="w-6 h-6" /> : <Video className="w-6 h-6" />}
          </button>

          {/* Microphone Mute Toggle */}
          <button
            type="button"
            onClick={handleToggleMute}
            disabled={status === 'error'}
            aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            aria-pressed={isMuted}
            title={isMuted ? 'Unmute' : 'Mute'}
            className={`w-15 h-15 min-w-[60px] min-h-[60px] rounded-full flex items-center justify-center border transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
              isMuted
                ? 'bg-[#0d0d0d] text-white border-[#0d0d0d] hover:bg-[#262626]'
                : 'bg-[#f4f4f4] text-[#0d0d0d] border-[#e5e5e5] hover:bg-[#e9e9e9]'
            }`}
          >
            {isMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
          </button>

          {/* End Conversation */}
          <button
            type="button"
            onClick={handleEnd}
            aria-label="End conversation"
            title="End conversation"
            className="w-15 h-15 min-w-[60px] min-h-[60px] rounded-full bg-[#b91c1c] text-white flex items-center justify-center hover:bg-[#991b1b] transition-colors cursor-pointer"
          >
            <X className="w-6 h-6" strokeWidth={2.2} />
          </button>
        </div>

        <p className="text-[11px] text-[#767676] text-center select-none">
          Live web search is unavailable on the free plan.
        </p>
      </footer>
    </div>
  );
}
