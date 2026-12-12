"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { isLocalSpeechRecognitionAvailable } from "@/lib/multimodal/localSpeechRecognition.mjs";

const LOCAL_RECOGNITION_UNAVAILABLE =
  "On-device voice typing isn't available in this browser or its English language pack. Please type your answer instead.";

export function useSpeechRecognition() {
  const [isListening, setIsListening] = useState(false);
  const [transcript, setTranscript] = useState("");
  const [interimTranscript, setInterimTranscript] = useState("");
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isSupported, setIsSupported] = useState(false);
  const [speechError, setSpeechError] = useState(null);

  const recognitionRef = useRef(null);
  const shouldBeListeningRef = useRef(false);
  const interimTranscriptRef = useRef("");

  // Initialize Speech Recognition API
  useEffect(() => {
    if (typeof window === "undefined") return;

    const SpeechRecognition =
      window.SpeechRecognition || window.webkitSpeechRecognition;

    let cancelled = false;

    const initializeRecognition = async () => {
      if (!SpeechRecognition) {
        setSpeechError(LOCAL_RECOGNITION_UNAVAILABLE);
        return;
      }

      let recognition;
      try {
        recognition = new SpeechRecognition();
      } catch (error) {
        console.warn("Could not initialize on-device speech recognition:", error);
        setSpeechError(LOCAL_RECOGNITION_UNAVAILABLE);
        return;
      }

      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = "en-US";

      const localRecognitionAvailable =
        await isLocalSpeechRecognitionAvailable(
          SpeechRecognition,
          recognition,
          recognition.lang
        );

      if (cancelled) return;

      if (!localRecognitionAvailable) {
        setSpeechError(LOCAL_RECOGNITION_UNAVAILABLE);
        return;
      }

      recognition.onstart = () => {
        setIsListening(true);
        setSpeechError(null);
      };

      recognition.onresult = (event) => {
        let currentInterim = "";
        let finalChunk = "";

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const result = event.results[i];
          const text = result[0].transcript;
          if (result.isFinal) {
            finalChunk += text + " ";
          } else {
            currentInterim += text;
          }
        }

        if (finalChunk) {
          setTranscript((prev) =>
            prev ? `${prev.trim()} ${finalChunk.trim()}` : finalChunk.trim()
          );
        }
        interimTranscriptRef.current = currentInterim;
        setInterimTranscript(currentInterim);
      };

      recognition.onerror = (event) => {
        if (event.error === "no-speech") return;

        console.warn("On-device speech recognition warning:", event.error);
        shouldBeListeningRef.current = false;
        setIsListening(false);

        if (
          event.error === "language-not-supported" ||
          event.error === "language-unavailable"
        ) {
          setIsSupported(false);
          setSpeechError(LOCAL_RECOGNITION_UNAVAILABLE);
        } else if (event.error === "not-allowed") {
          setSpeechError("Microphone permission was denied. You can type your answer instead.");
        } else {
          setSpeechError(
            "On-device voice typing stopped. Please type your answer or try again."
          );
        }
      };

      recognition.onend = () => {
        if (interimTranscriptRef.current.trim()) {
          setTranscript((prev) =>
            prev
              ? `${prev.trim()} ${interimTranscriptRef.current.trim()}`
              : interimTranscriptRef.current.trim()
          );
          interimTranscriptRef.current = "";
          setInterimTranscript("");
        }

        if (shouldBeListeningRef.current) {
          try {
            recognition.start();
          } catch (error) {
            console.warn("On-device speech recognition restart failed:", error);
            shouldBeListeningRef.current = false;
            setIsListening(false);
            setSpeechError(
              "On-device voice typing stopped. Please type your answer or try again."
            );
          }
        } else {
          setIsListening(false);
          setInterimTranscript("");
        }
      };

      recognitionRef.current = recognition;
      setIsSupported(true);
    };

    initializeRecognition();

    return () => {
      cancelled = true;
      if (recognitionRef.current) {
        shouldBeListeningRef.current = false;
        try {
          recognitionRef.current.stop();
        } catch (e) {
          // Ignore unmount stop errors
        }
      }
    };
  }, []);

  // Start Voice Capture
  const startListening = useCallback(() => {
    if (!recognitionRef.current) {
      setSpeechError(LOCAL_RECOGNITION_UNAVAILABLE);
      return false;
    }

    shouldBeListeningRef.current = true;
    try {
      recognitionRef.current.start();
      setIsListening(true);
      setSpeechError(null);
      return true;
    } catch (err) {
      shouldBeListeningRef.current = false;
      setIsListening(false);
      console.warn("On-device speech recognition start failed:", err);
      setSpeechError(
        "On-device voice typing could not start. Please type your answer instead."
      );
      return false;
    }
  }, []);

  // Stop Voice Capture
  const stopListening = useCallback(() => {
    shouldBeListeningRef.current = false;
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch (err) {
        console.warn("Speech recognition stop error:", err);
      }
    }
    if (interimTranscriptRef.current.trim()) {
      setTranscript((prev) =>
        prev
          ? `${prev.trim()} ${interimTranscriptRef.current.trim()}`
          : interimTranscriptRef.current.trim()
      );
      interimTranscriptRef.current = "";
    }
    setIsListening(false);
    setInterimTranscript("");
  }, []);

  // Reset Transcript state
  const resetTranscript = useCallback(() => {
    interimTranscriptRef.current = "";
    setTranscript("");
    setInterimTranscript("");
  }, []);

  // Text-to-Speech (AI Spoken Voice)
  const speakText = useCallback(
    (text, onComplete) => {
      if (typeof window === "undefined" || !("speechSynthesis" in window)) {
        if (onComplete) onComplete();
        return;
      }

      // Stop any existing speech and pause microphone capture to prevent echo
      window.speechSynthesis.cancel();
      const wasListening = shouldBeListeningRef.current;
      if (wasListening) {
        stopListening();
      }

      if (!text || text.trim() === "") {
        if (onComplete) onComplete();
        return;
      }

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.rate = 1.0;
      utterance.pitch = 1.0;
      utterance.lang = "en-US";

      // Select a natural-sounding English voice if available
      const voices = window.speechSynthesis.getVoices();
      const preferredVoice = voices.find(
        (v) =>
          v.lang.startsWith("en") &&
          (v.name.includes("Natural") ||
            v.name.includes("Google") ||
            v.name.includes("Samantha") ||
            v.name.includes("Daniel") ||
            v.name.includes("Jenny"))
      );

      if (preferredVoice) {
        utterance.voice = preferredVoice;
      }

      utterance.onstart = () => {
        setIsSpeaking(true);
      };

      utterance.onend = () => {
        setIsSpeaking(false);
        if (onComplete) onComplete();
      };

      utterance.onerror = (err) => {
        if (err?.error && err.error !== "interrupted" && err.error !== "canceled") {
          console.warn("Speech synthesis warning:", err.error);
        }
        setIsSpeaking(false);
        if (onComplete) onComplete();
      };

      window.speechSynthesis.speak(utterance);
    },
    [stopListening]
  );

  // Cancel any ongoing AI speech
  const cancelSpeech = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
    }
  }, []);

  return {
    isListening,
    transcript,
    interimTranscript,
    isSpeaking,
    isSupported,
    speechError,
    startListening,
    stopListening,
    resetTranscript,
    setTranscript,
    speakText,
    cancelSpeech,
  };
}
