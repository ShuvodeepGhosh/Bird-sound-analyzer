import { useState, useRef, useEffect, useLayoutEffect, useCallback } from 'react';
import { encodeWav } from '../utils/wavEncoder';

/** Length of each emitted chunk, in seconds of captured audio. */
const CHUNK_SECONDS = 3;
/** Partial chunks flushed on pause/stop shorter than this are dropped. */
const MIN_FINAL_CHUNK_SECONDS = 1;

const WORKLET_PROCESSOR_NAME = 'pcm-capture-processor';

/**
 * AudioWorklet processor that downmixes its input to mono and posts every
 * render quantum (128 frames) to the main thread. Inlined as a Blob URL so no
 * extra static asset is needed.
 */
const WORKLET_SOURCE = `
class PcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0 && input[0] && input[0].length > 0) {
      const channels = input.length;
      const frames = input[0].length;
      const mono = new Float32Array(frames);
      for (let c = 0; c < channels; c++) {
        const data = input[c];
        for (let i = 0; i < frames; i++) mono[i] += data[i];
      }
      if (channels > 1) {
        for (let i = 0; i < frames; i++) mono[i] /= channels;
      }
      this.port.postMessage(mono, [mono.buffer]);
    }
    return true;
  }
}
registerProcessor('${WORKLET_PROCESSOR_NAME}', PcmCaptureProcessor);
`;

let workletUrl: string | null = null;
const getWorkletUrl = (): string => {
  if (!workletUrl) {
    workletUrl = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));
  }
  return workletUrl;
};

interface CaptureSession {
  ctx: AudioContext;
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  processor: AudioNode;
  sink: GainNode;
  sampleRate: number;
  /** Buffer holding the in-progress chunk (exactly CHUNK_SECONDS long). */
  buffer: Float32Array;
  bufferLength: number;
  /** Total samples already accounted for (emitted or dropped) — drives offsets. */
  samplesConsumed: number;
}

const mixToMono = (buffer: AudioBuffer): Float32Array => {
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const mono = new Float32Array(frames);
  for (let c = 0; c < channels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < frames; i++) mono[i] += data[i];
  }
  if (channels > 1) {
    for (let i = 0; i < frames; i++) mono[i] /= channels;
  }
  return mono;
};

export const useLiveRecording = (onChunkReady: (file: File, offset: number) => void) => {
  const [isRecording, setIsRecording] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Always call the latest callback (avoids stale closures, e.g. denoise toggle).
  const onChunkReadyRef = useRef(onChunkReady);
  useLayoutEffect(() => {
    onChunkReadyRef.current = onChunkReady;
  });

  const sessionRef = useRef<CaptureSession | null>(null);
  const timerRef = useRef<number | null>(null);
  const isRecordingRef = useRef(false);
  const isPausedRef = useRef(false);
  const isStartingRef = useRef(false);
  /** Incremented on every stop/unmount to invalidate in-flight async starts. */
  const sessionTokenRef = useRef(0);

  const emitChunk = useCallback((session: CaptureSession, samples: Float32Array) => {
    const offset = session.samplesConsumed / session.sampleRate;
    session.samplesConsumed += samples.length;
    const blob = encodeWav(samples, session.sampleRate);
    const file = new File(
      [blob],
      `recording-${Date.now()}-${Math.round(offset * 1000)}.wav`,
      { type: 'audio/wav' }
    );
    try {
      onChunkReadyRef.current(file, offset);
    } catch (err) {
      console.error('onChunkReady handler threw:', err);
    }
  }, []);

  const handleSamples = useCallback((data: Float32Array) => {
    const session = sessionRef.current;
    if (!session || !isRecordingRef.current || isPausedRef.current) return;

    let read = 0;
    while (read < data.length) {
      const space = session.buffer.length - session.bufferLength;
      const toCopy = Math.min(space, data.length - read);
      session.buffer.set(data.subarray(read, read + toCopy), session.bufferLength);
      session.bufferLength += toCopy;
      read += toCopy;

      if (session.bufferLength === session.buffer.length) {
        const full = session.buffer;
        session.buffer = new Float32Array(full.length);
        session.bufferLength = 0;
        emitChunk(session, full);
      }
    }
  }, [emitChunk]);

  /** Emit buffered audio as a final chunk if >= MIN_FINAL_CHUNK_SECONDS, else drop it. */
  const flushPartial = useCallback((session: CaptureSession) => {
    const length = session.bufferLength;
    if (length === 0) return;
    session.bufferLength = 0;
    if (length >= MIN_FINAL_CHUNK_SECONDS * session.sampleRate) {
      emitChunk(session, session.buffer.slice(0, length));
    } else {
      // Dropped audio still counts toward the timeline so later offsets stay aligned.
      session.samplesConsumed += length;
    }
  }, [emitChunk]);

  const teardownSession = useCallback((session: CaptureSession) => {
    try {
      if (typeof AudioWorkletNode !== 'undefined' && session.processor instanceof AudioWorkletNode) {
        session.processor.port.onmessage = null;
        session.processor.port.close();
      } else if (typeof ScriptProcessorNode !== 'undefined' && session.processor instanceof ScriptProcessorNode) {
        session.processor.onaudioprocess = null;
      }
      session.source.disconnect();
      session.processor.disconnect();
      session.sink.disconnect();
    } catch {
      // ignore disconnect errors
    }
    session.stream.getTracks().forEach(track => track.stop());
    if (session.ctx.state !== 'closed') {
      session.ctx.close().catch(() => { /* ignore */ });
    }
  }, []);

  const clearTimer = () => {
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  // Cleanup on unmount (also safe under StrictMode double mount: refs are reset
  // and any in-flight start is invalidated via the session token).
  const abortAll = useCallback(() => {
    sessionTokenRef.current++;
    isRecordingRef.current = false;
    isPausedRef.current = false;
    isStartingRef.current = false;
    if (timerRef.current !== null) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const session = sessionRef.current;
    sessionRef.current = null;
    if (session) teardownSession(session);
  }, [teardownSession]);

  useEffect(() => abortAll, [abortAll]);

  const startRecording = async () => {
    if (isRecordingRef.current || isStartingRef.current) return; // guard double start
    isStartingRef.current = true;
    const token = ++sessionTokenRef.current;
    setError(null);

    let newStream: MediaStream | null = null;
    let ctx: AudioContext | null = null;

    try {
      newStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // Speech-tuned processing suppresses bird song; disable it.
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: 1,
        },
      });
      if (token !== sessionTokenRef.current) throw new Error('aborted');

      ctx = new AudioContext();
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => { /* ignore */ });
        if (token !== sessionTokenRef.current) throw new Error('aborted');
      }
      const source = ctx.createMediaStreamSource(newStream);
      const sink = ctx.createGain();
      sink.gain.value = 0; // keep graph pulled without audible output

      let processor: AudioNode;
      try {
        if (!ctx.audioWorklet) throw new Error('AudioWorklet unsupported');
        await ctx.audioWorklet.addModule(getWorkletUrl());
        if (token !== sessionTokenRef.current) throw new Error('aborted');
        const node = new AudioWorkletNode(ctx, WORKLET_PROCESSOR_NAME, {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [1],
        });
        node.port.onmessage = (event: MessageEvent<Float32Array>) => handleSamples(event.data);
        processor = node;
      } catch (workletErr) {
        if (token !== sessionTokenRef.current) throw workletErr;
        console.warn('AudioWorklet unavailable, falling back to ScriptProcessorNode:', workletErr);
        const node = ctx.createScriptProcessor(4096, source.channelCount || 1, 1);
        node.onaudioprocess = (event: AudioProcessingEvent) => handleSamples(mixToMono(event.inputBuffer));
        processor = node;
      }

      source.connect(processor);
      processor.connect(sink);
      sink.connect(ctx.destination);

      const sampleRate = ctx.sampleRate;
      sessionRef.current = {
        ctx,
        stream: newStream,
        source,
        processor,
        sink,
        sampleRate,
        buffer: new Float32Array(Math.round(CHUNK_SECONDS * sampleRate)),
        bufferLength: 0,
        samplesConsumed: 0,
      };

      isRecordingRef.current = true;
      isPausedRef.current = false;
      setStream(newStream);
      setIsPaused(false);
      setIsRecording(true);
      setRecordingTime(0);

      clearTimer();
      timerRef.current = window.setInterval(() => {
        if (!isPausedRef.current) {
          setRecordingTime(prev => prev + 1);
        }
      }, 1000);
    } catch (err) {
      newStream?.getTracks().forEach(track => track.stop());
      if (ctx && ctx.state !== 'closed') ctx.close().catch(() => { /* ignore */ });
      if (token === sessionTokenRef.current) {
        console.error('Error accessing microphone:', err);
        setError(
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Microphone permission denied. Please allow microphone access.'
            : 'Could not access microphone. Please ensure permissions are granted.'
        );
      }
    } finally {
      if (token === sessionTokenRef.current) isStartingRef.current = false;
    }
  };

  const pauseRecording = () => {
    if (!isRecordingRef.current || isPausedRef.current) return;
    isPausedRef.current = true;
    setIsPaused(true);
    const session = sessionRef.current;
    if (session) flushPartial(session);
  };

  const resumeRecording = () => {
    if (!isRecordingRef.current || !isPausedRef.current) return;
    isPausedRef.current = false;
    setIsPaused(false);
  };

  const stopRecording = () => {
    sessionTokenRef.current++; // invalidate any in-flight start
    isStartingRef.current = false;

    const session = sessionRef.current;
    sessionRef.current = null;
    if (session && isRecordingRef.current && !isPausedRef.current) {
      flushPartial(session);
    }

    isRecordingRef.current = false;
    isPausedRef.current = false;
    setIsRecording(false);
    setIsPaused(false);
    clearTimer();

    if (session) teardownSession(session);
    setStream(null);
  };

  return {
    isRecording,
    isPaused,
    recordingTime,
    stream,
    error,
    startRecording,
    pauseRecording,
    resumeRecording,
    stopRecording,
  };
};
