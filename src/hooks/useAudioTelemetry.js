"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  estimatePitchHz,
  summarizeAudioSamples,
  VOICE_ACTIVITY_RMS_THRESHOLD,
} from "@/lib/multimodal/audioTelemetry.mjs";

export function useAudioTelemetry(stream, audioEnabled = true) {
  const [isCapturing, setIsCapturing] = useState(false);
  const captureErrorRef = useRef(false);
  const samplesRef = useRef([]);
  const promptCompletedAtRef = useRef(null);

  const startCapture = useCallback((promptCompletedAt) => {
    if (samplesRef.current.length === 0) {
      promptCompletedAtRef.current = Number.isFinite(promptCompletedAt)
        ? promptCompletedAt
        : null;
    }
    captureErrorRef.current = false;
    setIsCapturing(true);
  }, []);

  const stopCapture = useCallback(() => {
    setIsCapturing(false);
  }, []);

  const resetCapture = useCallback(() => {
    setIsCapturing(false);
    samplesRef.current = [];
    promptCompletedAtRef.current = null;
    captureErrorRef.current = false;
  }, []);

  const getSnapshot = useCallback(() => {
    const metrics = summarizeAudioSamples(
      samplesRef.current,
      promptCompletedAtRef.current
    );
    return {
      ...metrics,
      processingStatus: captureErrorRef.current
        ? "error"
        : samplesRef.current.length >= 2
        ? "available"
        : "unavailable",
      hasSamples: samplesRef.current.length >= 2,
    };
  }, []);

  useEffect(() => {
    if (
      !isCapturing ||
      !stream ||
      !audioEnabled ||
      typeof window === "undefined"
    ) {
      return;
    }

    let active = true;
    let audioContext;
    let intervalId;
    let analyser;
    let source;
    const AudioContext = window.AudioContext || window.webkitAudioContext;

    if (!AudioContext) {
      captureErrorRef.current = true;
      return;
    }

    const capture = async () => {
      try {
        audioContext = new AudioContext();
        await audioContext.resume();
        if (audioContext.state !== "running") {
          throw new Error("Audio context is not running.");
        }
        if (!active) {
          await audioContext.close();
          return;
        }

        analyser = audioContext.createAnalyser();
        analyser.fftSize = 2048;
        source = audioContext.createMediaStreamSource(stream);
        source.connect(analyser);
        const data = new Float32Array(analyser.fftSize);
        let lastPitchAt = 0;

        intervalId = window.setInterval(() => {
          if (!active) return;
          analyser.getFloatTimeDomainData(data);

          let energy = 0;
          for (const value of data) energy += value * value;
          const rms = Math.sqrt(energy / data.length);
          const timestamp = Date.now();
          let pitchHz = null;

          if (rms >= VOICE_ACTIVITY_RMS_THRESHOLD && timestamp - lastPitchAt >= 360) {
            pitchHz = estimatePitchHz(data, audioContext.sampleRate);
            lastPitchAt = timestamp;
          }

          samplesRef.current.push({ timestamp, rms, pitchHz });
        }, 120);
      } catch (error) {
        if (active) {
          console.warn("Could not start microphone signal analysis:", error);
          captureErrorRef.current = true;
        }
        if (audioContext && audioContext.state !== "closed") {
          audioContext.close().catch((closeError) => {
            console.warn("Could not close failed audio analysis context:", closeError);
          });
        }
      }
    };

    capture();

    return () => {
      active = false;
      window.clearInterval(intervalId);
      source?.disconnect();
      if (audioContext && audioContext.state !== "closed") {
        audioContext.close().catch((error) => {
          console.warn("Could not close audio analysis context:", error);
        });
      }
    };
  }, [audioEnabled, isCapturing, stream]);

  return { startCapture, stopCapture, resetCapture, getSnapshot };
}
