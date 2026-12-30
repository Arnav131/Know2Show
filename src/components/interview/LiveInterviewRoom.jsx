"use client";

import React, { useState, useEffect, useRef, useMemo } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Mic,
  MicOff,
  Camera,
  CameraOff,
  Square,
  Send,
  Loader2,
  Volume2,
  VolumeX,
  AlertCircle,
  CheckCircle2,
  TrendingUp,
  Clock,
  ArrowRight,
  RotateCcw,
  Award,
  ChevronDown,
  ChevronUp,
  Layers,
  SkipForward,
} from "lucide-react";
import { useMediaPermissions } from "@/hooks/useMediaPermissions";
import { useMediaRecorder } from "@/hooks/useMediaRecorder";
import { useSpeechRecognition } from "@/hooks/useSpeechRecognition";
import { useAudioTelemetry } from "@/hooks/useAudioTelemetry";
import { useVisionTelemetry } from "@/hooks/useVisionTelemetry";
import { PageContainer } from "@/components/layout";
import { Button, ScoreDisplay, Badge, ProgressBar } from "@/components/ui";
import InterviewReplayViewer from "@/components/interview/InterviewReplayViewer";

export default function LiveInterviewRoom({ initialSession }) {
  const router = useRouter();
  const [session, setSession] = useState(initialSession);
  const [currentQuestionIndex, setCurrentQuestionIndex] = useState(
    initialSession?.currentQuestionIndex || 0
  );
  const [selectedQuestions] = useState(
    Array.isArray(initialSession?.selectedQuestions)
      ? initialSession.selectedQuestions
      : []
  );

  const [activeQuestion, setActiveQuestion] = useState(
    selectedQuestions[initialSession?.currentQuestionIndex || 0] || null
  );

  const [transcriptHistory, setTranscriptHistory] = useState(
    Array.isArray(initialSession?.transcript) ? initialSession.transcript : []
  );

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState("");
  const [isComplete, setIsComplete] = useState(
    initialSession?.status === "COMPLETED"
  );
  const [feedbackSummary, setFeedbackSummary] = useState(
    initialSession?.feedbackSummary || null
  );
  const [showHistory, setShowHistory] = useState(false);
  const [wsConnected, setWsConnected] = useState(false);
  const [isVoiceStreaming, setIsVoiceStreaming] = useState(false);
  const [isKokoroSpeaking, setIsKokoroSpeaking] = useState(false);

  // Per-question timer
  const [questionSeconds, setQuestionSeconds] = useState(0);
  const [timerActive, setTimerActive] = useState(true);

  const videoRef = useRef(null);
  const answerTextareaRef = useRef(null);
  const wsRef = useRef(null);
  const wsSeqRef = useRef(0);
  const lastSeqRef = useRef(0);
  const isCompleteRef = useRef(initialSession?.status === "COMPLETED");
  const audioQueueRef = useRef([]);
  const isPlayingAudioRef = useRef(false);
  const activeAudioRef = useRef(null);
  const fallbackSpeakTimerRef = useRef(null);
  const audioCtxRef = useRef(null);
  const processorRef = useRef(null);
  const micSourceRef = useRef(null);
  const initialQuestionSpokenRef = useRef(false);
  const responseStartedAtRef = useRef(null);
  const promptCompletedAtRef = useRef(null);

  // Hardware hook
  const {
    stream,
    videoEnabled,
    audioEnabled,
    audioLevel,
    requestMedia,
    stopMedia,
    toggleVideo,
    toggleAudio,
  } = useMediaPermissions({
    initialVideo: initialSession?.enableVideo ?? true,
    initialAudio: initialSession?.enableAudio ?? true,
  });

  // Video & Audio recording engine hook
  const {
    isRecording: isVideoRecording,
    mediaUrl: recordedMediaUrl,
    startRecording,
    stopRecording,
  } = useMediaRecorder();

  // Speech Recognition & TTS hook
  const {
    isListening,
    transcript: spokenTranscript,
    interimTranscript,
    isSpeaking,
    isSupported: sttSupported,
    speechError,
    startListening,
    stopListening,
    resetTranscript,
    speakText,
    cancelSpeech,
  } = useSpeechRecognition();

  const {
    startCapture: startAudioCapture,
    stopCapture: stopAudioCapture,
    resetCapture: resetAudioCapture,
    getSnapshot: getAudioSnapshot,
  } = useAudioTelemetry(stream, audioEnabled);

  useEffect(() => {
    if (speechError) stopAudioCapture();
  }, [speechError, stopAudioCapture]);

  // On-device Face/Pose Landmarker analysis; raw frames remain in the browser.
  const {
    getSnapshot: getVisionSnapshot,
    resetMetrics: resetVisionMetrics,
  } = useVisionTelemetry(
    videoRef,
    videoEnabled && Boolean(stream) && !isComplete
  );

  // Local answer draft
  const [answerDraft, setAnswerDraft] = useState("");
  const [answerSource, setAnswerSource] = useState("typed");

  useEffect(() => {
    if (
      (spokenTranscript || interimTranscript) &&
      responseStartedAtRef.current == null
    ) {
      responseStartedAtRef.current = Date.now();
    }
  }, [spokenTranscript, interimTranscript]);

  useEffect(() => {
    responseStartedAtRef.current = null;
    promptCompletedAtRef.current = null;
    resetAudioCapture();
    resetVisionMetrics();
  }, [activeQuestion?.id, resetAudioCapture, resetVisionMetrics]);

  // Sync spoken transcript to answer draft
  useEffect(() => {
    if (spokenTranscript) {
      const updateDraft = setTimeout(() => {
        setAnswerDraft(spokenTranscript);
        setAnswerSource((previousSource) =>
          previousSource === "mixed" ? "mixed" : "speech_recognition"
        );
      }, 0);
      return () => clearTimeout(updateDraft);
    }
  }, [spokenTranscript]);

  // Attach webcam stream to video element
  useEffect(() => {
    if (videoRef.current && stream) {
      videoRef.current.srcObject = stream;
    }
  }, [stream]);

  // Automatically start recording when stream is active and session is ongoing
  useEffect(() => {
    if (stream && !isComplete) {
      startRecording(stream);
    }
  }, [stream, isComplete, startRecording]);

  // Request hardware stream on mount & cleanup on unmount
  useEffect(() => {
    if (isComplete || initialSession?.status === "COMPLETED") {
      return;
    }

    requestMedia(
      initialSession?.enableVideo ?? true,
      initialSession?.enableAudio ?? true
    );

    return () => {
      stopMedia();
      stopRecording();
      cancelSpeech();
    };
  }, [requestMedia, stopMedia, stopRecording, cancelSpeech, initialSession, isComplete]);

  // Timer interval for question
  useEffect(() => {
    let interval = null;
    if (timerActive && !isComplete) {
      interval = setInterval(() => {
        setQuestionSeconds((prev) => prev + 1);
      }, 1000);
    }
    return () => clearInterval(interval);
  }, [timerActive, isComplete]);

  // Helper: downsample Float32 audio to 16 kHz Int16 PCM bytes
  const float32To16kPcm16 = (input, inputSampleRate) => {
    let samples = input;
    if (inputSampleRate !== 16000 && inputSampleRate > 16000) {
      const ratio = inputSampleRate / 16000;
      const newLength = Math.max(1, Math.floor(input.length / ratio));
      const downsampled = new Float32Array(newLength);
      for (let i = 0; i < newLength; i++) {
        downsampled[i] = input[Math.floor(i * ratio)];
      }
      samples = downsampled;
    }
    const pcm = new Int16Array(samples.length);
    for (let i = 0; i < samples.length; i++) {
      const clamped = Math.max(-1, Math.min(1, samples[i]));
      pcm[i] = clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff;
    }
    return pcm.buffer;
  };

  // Speak initial question on entry or when activeQuestion changes (when WS engine is not connected)
  useEffect(() => {
    if (!wsConnected && activeQuestion?.questionText && !isComplete) {
      const introText = activeQuestion.isFollowUp
        ? `Let me probe deeper into this. ${activeQuestion.questionText}`
        : `Question ${currentQuestionIndex + 1}. ${activeQuestion.questionText}`;

      promptCompletedAtRef.current = null;
      speakText(introText, () => {
        promptCompletedAtRef.current = Date.now();
      });
    }
  }, [wsConnected, activeQuestion, currentQuestionIndex, isComplete, speakText]);

  const stopVoiceStream = (sendEndEvent = true) => {
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (micSourceRef.current) {
      micSourceRef.current.disconnect();
      micSourceRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    setIsVoiceStreaming(false);

    if (sendEndEvent && wsRef.current?.readyState === WebSocket.OPEN) {
      setIsSubmitting(true);
      wsRef.current.send(
        JSON.stringify({
          type: "answer.end",
          session_id: session.id,
          seq: ++wsSeqRef.current,
          data: {},
        })
      );
    }
  };

  const stopKokoroPlayback = () => {
    audioQueueRef.current = [];
    isPlayingAudioRef.current = false;
    if (activeAudioRef.current) {
      activeAudioRef.current.pause();
      activeAudioRef.current = null;
    }
    setIsKokoroSpeaking(false);
  };

  const playNextKokoroChunk = () => {
    if (isPlayingAudioRef.current || audioQueueRef.current.length === 0) {
      return;
    }
    const blob = audioQueueRef.current.shift();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    activeAudioRef.current = audio;
    isPlayingAudioRef.current = true;
    setIsKokoroSpeaking(true);

    const advance = () => {
      URL.revokeObjectURL(url);
      activeAudioRef.current = null;
      isPlayingAudioRef.current = false;
      if (audioQueueRef.current.length > 0) {
        playNextKokoroChunk();
      } else {
        setIsKokoroSpeaking(false);
      }
    };
    audio.onended = advance;
    audio.onerror = advance;
    audio.play().catch(advance);
  };

  // Sync completion report populated by webhook (or fallback sync-report)
  const handleEngineCompleted = async () => {
    try {
      let updatedSession = null;
      for (let attempt = 0; attempt < 4; attempt++) {
        const res = await fetch(`/api/interview/session?id=${session.id}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (data.success && data.session?.status === "COMPLETED") {
          updatedSession = data.session;
          break;
        }
        await new Promise((r) => setTimeout(r, 300));
      }

      if (!updatedSession) {
        const syncRes = await fetch("/api/interview/sync-report", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: session.id }),
        });
        const syncData = await syncRes.json();
        if (syncData.success && syncData.session) {
          updatedSession = syncData.session;
        }
      }

      if (updatedSession) {
        setSession(updatedSession);
        if (Array.isArray(updatedSession.transcript)) {
          setTranscriptHistory(updatedSession.transcript);
        }
        if (updatedSession.feedbackSummary) {
          setFeedbackSummary(updatedSession.feedbackSummary);
        }
      }
    } catch (err) {
      console.error("Failed to fetch completed report:", err);
    } finally {
      isCompleteRef.current = true;
      setIsSubmitting(false);
      setIsComplete(true);
      stopVoiceStream(false);
      stopRecording();
      stopMedia();
    }
  };

  // Connect WebSocket to AI Interview Engine
  useEffect(() => {
    if (!session?.id || isCompleteRef.current) return undefined;

    let cancelled = false;
    let reconnectTimer = null;

    const connectWs = async () => {
      try {
        const tokenRes = await fetch(
          `/api/interview/engine-token?sessionId=${encodeURIComponent(session.id)}`,
          { cache: "no-store" }
        );
        const tokenData = await tokenRes.json();
        if (!tokenRes.ok || !tokenData.success) {
          throw new Error(tokenData.error || "Unable to connect to AI Engine.");
        }
        if (cancelled) return;

        const sep = tokenData.wsUrl.includes("?") ? "&" : "?";
        const lastSeqQuery =
          lastSeqRef.current > 0 ? `&last_seq=${lastSeqRef.current}` : "";
        const ws = new WebSocket(
          `${tokenData.wsUrl}${sep}token=${encodeURIComponent(tokenData.sessionToken)}${lastSeqQuery}`
        );
        wsRef.current = ws;

        ws.onopen = () => {
          if (!cancelled) {
            setWsConnected(true);
            setSubmissionError("");
          }
        };

        ws.onmessage = (event) => {
          if (cancelled) return;

          if (event.data instanceof Blob) {
            if (fallbackSpeakTimerRef.current) {
              clearTimeout(fallbackSpeakTimerRef.current);
              fallbackSpeakTimerRef.current = null;
            }
            cancelSpeech();
            audioQueueRef.current.push(event.data);
            playNextKokoroChunk();
            return;
          }

          let msg;
          try {
            msg = JSON.parse(event.data);
          } catch {
            return;
          }

          if (typeof msg.seq === "number") {
            lastSeqRef.current = Math.max(lastSeqRef.current, msg.seq);
          }

          if (msg.type === "question.text") {
            const qData = msg.data || {};
            const nextQuestion = {
              id: qData.question_id || `q_${Date.now()}`,
              category: String(qData.competency || "GENERAL").toUpperCase(),
              focusTopic: String(qData.competency || "Core").replace(/_/g, " "),
              difficulty: session?.difficulty || "MEDIUM",
              questionText: qData.text,
              isFollowUp: Boolean(qData.is_follow_up),
            };
            setActiveQuestion(nextQuestion);
            setAnswerDraft("");
            resetTranscript();
            setQuestionSeconds(0);
            setIsSubmitting(false);

            if (!initialQuestionSpokenRef.current || qData.is_follow_up || msg.seq > 3) {
              initialQuestionSpokenRef.current = true;
              if (fallbackSpeakTimerRef.current) {
                clearTimeout(fallbackSpeakTimerRef.current);
              }
              const spokenPrompt = qData.is_follow_up
                ? `Let me probe deeper. ${qData.text}`
                : qData.text;
              fallbackSpeakTimerRef.current = setTimeout(() => {
                if (!isPlayingAudioRef.current && audioQueueRef.current.length === 0) {
                  speakText(spokenPrompt);
                }
              }, 650);
            }
          } else if (msg.type === "transcript.final") {
            stopVoiceStream(false);
            if (msg.data?.text) {
              setAnswerDraft(msg.data.text);
            }
            setIsSubmitting(true);
          } else if (msg.type === "error") {
            setSubmissionError(msg.data?.message || "AI Engine error.");
            setIsSubmitting(false);
          } else if (msg.type === "session.completed") {
            handleEngineCompleted();
          }
        };

        ws.onerror = () => {
          if (!cancelled) {
            setWsConnected(false);
          }
        };

        ws.onclose = () => {
          if (wsRef.current === ws) {
            wsRef.current = null;
          }
          if (!cancelled) {
            setWsConnected(false);
            if (!isCompleteRef.current) {
              reconnectTimer = setTimeout(connectWs, 1500);
            }
          }
        };
      } catch (err) {
        if (!cancelled) {
          setSubmissionError(err.message || "WebSocket connection failed.");
          if (!isCompleteRef.current) {
            reconnectTimer = setTimeout(connectWs, 2500);
          }
        }
      }
    };

    connectWs();

    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (fallbackSpeakTimerRef.current) clearTimeout(fallbackSpeakTimerRef.current);
      stopVoiceStream(false);
      stopKokoroPlayback();
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id]);

  // Format seconds to mm:ss
  const formatTime = (totalSeconds) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins.toString().padStart(2, "0")}:${secs
      .toString()
      .padStart(2, "0")}`;
  };

  const stopInterviewMedia = async () => {
    await stopRecording();
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.srcObject = null;
    }
    stopMedia();
  };

  // Submit answer over real-time WebSocket
  const sendAnswerOverWs = (answerText) => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
      setSubmissionError("WebSocket is reconnecting. Please wait a moment and retry.");
      return;
    }

    setIsSubmitting(true);
    setSubmissionError("");
    if (isVoiceStreaming) {
      stopVoiceStream(false);
    }
    stopListening();
    cancelSpeech();
    stopKokoroPlayback();

    setTranscriptHistory((prev) => [
      ...prev,
      {
        turnIndex: prev.length + 1,
        questionId: activeQuestion?.id || `q_${prev.length + 1}`,
        questionText: activeQuestion?.questionText || "",
        category: activeQuestion?.category || "GENERAL",
        candidateAnswer: answerText,
        timeTakenSeconds: questionSeconds,
        score: "—",
        feedback: "Evaluated by AI Engine (full breakdown unlocked on completion).",
      },
    ]);
    if (!activeQuestion?.isFollowUp) {
      setCurrentQuestionIndex((prev) => prev + 1);
    }

    wsRef.current.send(
      JSON.stringify({
        type: "answer.text",
        session_id: session.id,
        seq: ++wsSeqRef.current,
        data: { text: answerText },
      })
    );
  };

  // Handle Answer Submission
  const handleSubmitAnswer = async () => {
    const finalAnswer = answerDraft.trim();
    if (!finalAnswer) {
      setSubmissionError("Please speak or write your answer before submitting.");
      return;
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      sendAnswerOverWs(finalAnswer);
      return;
    }

    try {
      setIsSubmitting(true);
      setSubmissionError("");
      stopListening();
      stopAudioCapture();
      cancelSpeech();

      const payload = {
        sessionId: session.id,
        questionId: activeQuestion.id,
        answerText: finalAnswer,
        answerSource,
        timeTakenSeconds: questionSeconds,
        responseDurationSeconds:
          responseStartedAtRef.current == null
            ? null
            : Math.max(
                0,
                Math.round((Date.now() - responseStartedAtRef.current) / 100) / 10
              ),
        audioTelemetry: getAudioSnapshot(),
        visionTelemetry: getVisionSnapshot(),
      };

      const res = await fetch("/api/interview/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        const validationDetails = data.details
          ? Object.entries(data.details)
              .flatMap(([field, messages]) =>
                (Array.isArray(messages) ? messages : []).map(
                  (message) => `${field}: ${message}`
                )
              )
              .join("; ")
          : "";
        throw new Error(
          validationDetails
            ? `${data.error || "Request failed"}: ${validationDetails}`
            : data.error || "Failed to evaluate answer."
        );
      }

      if (data.transcript) {
        setTranscriptHistory(data.transcript);
      }

      setAnswerDraft("");
      setAnswerSource("typed");
      responseStartedAtRef.current = null;
      resetAudioCapture();
      resetVisionMetrics();
      resetTranscript();
      setQuestionSeconds(0);

      if (data.isComplete) {
        await stopInterviewMedia();
        setFeedbackSummary(data.feedbackSummary);
        setIsComplete(true);
        speakText(
          "Great job! That concludes all questions for this session. I have compiled your executive interview report."
        );
      } else if (data.nextQuestion) {
        setActiveQuestion(data.nextQuestion);
        setCurrentQuestionIndex(data.currentQuestionIndex);
      }
    } catch (err) {
      console.error("Submission error:", err);
      setSubmissionError(err.message || "Error submitting answer.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Handle Skip Question
  const handleSkipQuestion = async () => {
    if (isSubmitting) return;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      sendAnswerOverWs("[Candidate opted to skip this question]");
      return;
    }

    try {
      setIsSubmitting(true);
      setSubmissionError("");
      stopListening();
      stopAudioCapture();
      cancelSpeech();

      const payload = {
        sessionId: session.id,
        questionId: activeQuestion.id,
        answerText: "[Candidate opted to skip this question]",
        answerSource: "typed",
        isSkipped: true,
        timeTakenSeconds: questionSeconds,
        responseDurationSeconds: null,
        visionTelemetry: getVisionSnapshot(),
      };

      const res = await fetch("/api/interview/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (!res.ok || !data.success) {
        throw new Error(data.error || "Failed to process skipped question.");
      }

      if (data.transcript) {
        setTranscriptHistory(data.transcript);
      }

      setAnswerDraft("");
      setAnswerSource("typed");
      responseStartedAtRef.current = null;
      resetAudioCapture();
      resetVisionMetrics();
      resetTranscript();
      setQuestionSeconds(0);

      if (data.isComplete) {
        await stopInterviewMedia();
        setFeedbackSummary(data.feedbackSummary);
        setIsComplete(true);
        speakText(
          "That concludes all questions for this session. I have compiled your executive interview report."
        );
      } else if (data.nextQuestion) {
        setActiveQuestion(data.nextQuestion);
        setCurrentQuestionIndex(data.currentQuestionIndex);
      }
    } catch (err) {
      console.error("Skip error:", err);
      setSubmissionError(err.message || "Error skipping question.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Toggle voice streaming (16 kHz mono PCM16 over WebSocket -> Silero VAD + Faster-Whisper)
  const handleToggleVoice = async () => {
    if (isVoiceStreaming) {
      stopVoiceStream(true);
      stopAudioCapture();
      return;
    }
    if (isListening) {
      stopListening();
      stopAudioCapture();
      return;
    }

    cancelSpeech();
    stopKokoroPlayback();

    if (stream && wsRef.current?.readyState === WebSocket.OPEN) {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        const audioCtx = new AudioCtx({ sampleRate: 16000 });
        if (audioCtx.state === "suspended") {
          await audioCtx.resume();
        }
        const source = audioCtx.createMediaStreamSource(stream);
        const processor = audioCtx.createScriptProcessor(2048, 1, 1);

        processor.onaudioprocess = (event) => {
          if (wsRef.current?.readyState !== WebSocket.OPEN) return;
          const floatSamples = event.inputBuffer.getChannelData(0);
          const pcmBuffer = float32To16kPcm16(floatSamples, audioCtx.sampleRate);
          wsRef.current.send(pcmBuffer);
        };

        source.connect(processor);
        processor.connect(audioCtx.destination);
        audioCtxRef.current = audioCtx;
        micSourceRef.current = source;
        processorRef.current = processor;
        setIsVoiceStreaming(true);
        setSubmissionError("");
        return;
      } catch (err) {
        console.warn("PCM stream fallback to browser STT:", err);
      }
    }

    if (sttSupported) {
      if (!startListening()) return;
      if (promptCompletedAtRef.current == null) {
        promptCompletedAtRef.current = Date.now();
      }
      startAudioCapture(promptCompletedAtRef.current);
      if (answerDraft.trim()) {
        setAnswerSource("mixed");
      } else {
        setAnswerSource("speech_recognition");
        responseStartedAtRef.current = null;
      }
    } else {
      setSubmissionError("Microphone stream unavailable; please type your answer.");
    }
  };

  // Replay AI Question Voice
  const handleReplayQuestion = () => {
    if (activeQuestion?.questionText) {
      stopKokoroPlayback();
      promptCompletedAtRef.current = null;
      speakText(activeQuestion.questionText, () => {
        promptCompletedAtRef.current = Date.now();
      });
    }
  };

  // RENDER: Interview Completed Full Replay & Performance Audit
  if (isComplete) {
    return (
      <InterviewReplayViewer
        session={session}
        transcript={transcriptHistory}
        feedbackSummary={feedbackSummary}
        mediaUrl={recordedMediaUrl}
        onPracticeAgain={() => router.push("/interview/setup")}
      />
    );
  }

  const totalQuestions =
    session?.questionCount || selectedQuestions.length || 1;
  const currentQuestionNumber = Math.min(
    totalQuestions,
    transcriptHistory.length + 1
  );
  const progressPercent = Math.min(
    100,
    Math.round((currentQuestionNumber / totalQuestions) * 100)
  );

  return (
    <div className="min-h-screen bg-[#EFECE4] text-[#211A16] flex flex-col font-studio-body selection:bg-[#A64B2A] selection:text-[#FFFFFF]">
      {/* Minimal Immersion Top Bar */}
      <header className="sticky top-0 z-30 bg-[#FFFFFF] border-b border-[#E2DDD3] px-4 md:px-8 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <Link
            href="/dashboard"
            className="flex items-center gap-2.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A64B2A]"
          >
            <span className="w-7 h-7 rounded bg-[#211A16] text-[#F7F5F0] flex items-center justify-center font-mono text-xs font-medium shrink-0">
              K2
            </span>
            <span className="text-[16px] font-semibold text-[#211A16] whitespace-nowrap">
              Know2Show
            </span>
          </Link>
          <span className="hidden sm:inline text-[#E2DDD3]" aria-hidden="true">
            /
          </span>
          <span className="hidden md:inline font-mono text-xs text-[#5C544C] truncate">
            {session?.interviewType || "Mixed"} · {session?.difficulty || "MEDIUM"}
          </span>
          <span
            className={`hidden sm:inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider px-2.5 py-0.5 rounded-full border ${
              wsConnected
                ? "bg-[#E6F4EA] text-[#2A6A4E] border-[#CEEAD6]"
                : "bg-[#FAF1E4] text-[#9E651E] border-[#EBD7BE]"
            }`}
          >
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                wsConnected ? "bg-[#2A6A4E]" : "bg-[#9E651E] animate-pulse"
              }`}
            />
            {wsConnected ? "Engine Live" : "Connecting"}
          </span>
        </div>

        <div className="flex items-center gap-2.5 min-w-0">
          {isVideoRecording && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-[#9B2C2C]/10 border border-[#9B2C2C]/20 rounded-full text-[11px] font-mono text-[#9B2C2C] font-semibold">
              <span className="w-2 h-2 rounded-full bg-[#9B2C2C] animate-pulse" />
              <span className="hidden sm:inline">REC</span>
            </span>
          )}

          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#FAF9F5] border border-[#E2DDD3] px-3 py-1 font-mono text-xs text-[#211A16] tabular-nums whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-[#A64B2A]" />
            {formatTime(questionSeconds)}
          </span>

          <button
            type="button"
            onClick={() => router.push("/dashboard")}
            className="rounded-lg bg-[#FAF9F5] border border-[#E2DDD3] hover:bg-[#EFECE4] text-[#211A16] px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors cursor-pointer"
          >
            End Session
          </button>
        </div>
      </header>

      {/* Main Studio Layout (7-Col Prompt/Response + 5-Col Candidate Studio) */}
      <main className="flex-1 w-full max-w-[1320px] mx-auto p-5 md:p-8 grid grid-cols-1 xl:grid-cols-12 gap-7 items-start">
        {/* Left 7 Columns: Prompt -> Transcript -> Answer Dock */}
        <div className="xl:col-span-7 flex flex-col gap-6">
          {/* Section 1: AI Interviewer Question Card */}
          <section
            aria-label="Current interview question"
            className="rounded-xl bg-[#FFFFFF] border border-[#E2DDD3] shadow-sm overflow-hidden"
          >
            <div className="bg-[#FAF9F5] border-b border-[#EDE8DF] px-6 py-3.5 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="w-2 h-2 rounded-full bg-[#A64B2A]" />
                <span className="font-mono text-xs text-[#211A16] uppercase">
                  01 · {activeQuestion?.isFollowUp ? "Deep-Dive Probe" : "Interviewer Prompt"}
                </span>
                {activeQuestion?.category && (
                  <span className="rounded-full bg-[#EFECE4] border border-[#E2DDD3] px-2.5 py-0.5 font-mono text-[11px] text-[#5C544C]">
                    {activeQuestion.category}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-xs text-[#5C544C] tabular-nums whitespace-nowrap">
                  Question {currentQuestionNumber} of {totalQuestions}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-[#FFFFFF] border border-[#E2DDD3] px-2.5 py-0.5 font-mono text-xs text-[#211A16] tabular-nums whitespace-nowrap">
                  <Clock className="w-3.5 h-3.5 text-[#A64B2A]" strokeWidth={1.6} />
                  <span>{formatTime(questionSeconds)}</span>
                </span>
              </div>
            </div>

            {/* Terracotta Progress Track */}
            <div className="w-full h-1 bg-[#EFECE4]">
              <div
                className="h-full bg-[#A64B2A] transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>

            {/* Calm Editorial Prompt Body */}
            <div className="p-6 md:p-7 space-y-4">
              <h1 className="font-studio-display text-[22px] sm:text-[26px] font-medium text-[#211A16] leading-[1.45] text-balance select-text">
                {activeQuestion?.questionText ||
                  "Please outline your structural approach to addressing this technical challenge."}
              </h1>

              {activeQuestion?.focusTopic && (
                <div className="font-mono text-xs text-[#5C544C]">
                  <span className="text-[#766E65] uppercase">Focus Topic:</span>{" "}
                  <span className="text-[#211A16] font-medium">
                    {activeQuestion.focusTopic}
                  </span>
                </div>
              )}

              {/* AI Voice Synthesis / Audio Bar */}
              <div className="pt-3 border-t border-[#EDE8DF] flex items-center justify-between">
                {isSpeaking || isKokoroSpeaking ? (
                  <div className="flex items-center gap-2 py-1.5 px-3 bg-[#FAF9F5] border border-[#E2DDD3] rounded-lg text-xs font-mono text-[#211A16] w-full justify-between">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-[#A64B2A] animate-pulse" />
                      <span>
                        {isKokoroSpeaking ? "Kokoro AI speaking..." : "Speaking prompt..."}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        cancelSpeech();
                        stopKokoroPlayback();
                      }}
                      className="text-[11px] font-mono uppercase tracking-wider text-[#766E65] hover:text-[#211A16] cursor-pointer"
                    >
                      Mute
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={handleReplayQuestion}
                    className="inline-flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-[#5C544C] hover:text-[#211A16] transition-colors cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Replay Question Audio</span>
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Section 2: Past Turns & Live Transcript */}
          {(transcriptHistory.length > 0 || isListening || isVoiceStreaming) && (
            <section
              aria-label="Live transcript and past turns"
              className="rounded-xl bg-[#FFFFFF] border border-[#E2DDD3] shadow-sm overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setShowHistory(!showHistory)}
                className="w-full bg-[#FAF9F5] border-b border-[#EDE8DF] px-6 py-3.5 flex items-center justify-between gap-2 text-left cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <Layers className="w-4 h-4 text-[#5C544C]" strokeWidth={1.6} />
                  <span className="font-mono text-xs text-[#211A16] uppercase">
                    02 · Transcript &amp; Turn Audit ({transcriptHistory.length})
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  {(isListening || isVoiceStreaming) && (
                    <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#2A6A4E]">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#2A6A4E]" />
                      Listening
                    </span>
                  )}
                  {showHistory ? (
                    <ChevronUp className="w-4 h-4 text-[#766E65]" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-[#766E65]" />
                  )}
                </div>
              </button>

              {showHistory && transcriptHistory.length > 0 && (
                <div className="p-5 space-y-3 max-h-60 overflow-y-auto">
                  {transcriptHistory.map((t, idx) => (
                    <div
                      key={idx}
                      className="rounded-lg bg-[#FAF9F5] border border-[#EDE8DF] p-3.5 space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between font-mono">
                        <span className="font-medium text-[#211A16] truncate max-w-[260px]">
                          Turn #{t.turnIndex || idx + 1}: {t.questionText}
                        </span>
                        <span className="font-semibold text-[#A64B2A] tabular-nums">
                          {t.score}%
                        </span>
                      </div>
                      <p className="text-[#5C544C] italic line-clamp-2 leading-relaxed">
                        {t.feedback}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Section 3: Answer Controls Dock */}
          <section
            aria-label="Answer controls"
            className="rounded-xl bg-[#FFFFFF] border border-[#E2DDD3] shadow-sm overflow-hidden"
          >
            <div className="bg-[#FAF9F5] border-b border-[#EDE8DF] px-6 py-3 flex flex-wrap items-center justify-between gap-3">
              <span className="font-mono text-xs text-[#211A16] uppercase">
                03 · Your Response
              </span>

              {(Boolean(stream && wsConnected) || sttSupported) && (
                <button
                  type="button"
                  onClick={handleToggleVoice}
                  title="Use on-device speech recognition"
                  className={`px-3.5 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 transition-colors cursor-pointer ${
                    isListening || isVoiceStreaming
                      ? "bg-[#9B2C2C] text-[#FFFFFF]"
                      : "bg-[#211A16] text-[#F7F5F0] hover:bg-[#352B25]"
                  }`}
                >
                  {isListening || isVoiceStreaming ? (
                    <>
                      <Square className="w-3 h-3 fill-current" />
                      <span>Stop Recording</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5" strokeWidth={1.6} />
                      <span>Record Locally</span>
                    </>
                  )}
                </button>
              )}
            </div>

            <div className="p-5 md:px-6 flex flex-col gap-4">
              {(isListening || isVoiceStreaming) && (
                <div className="rounded-lg bg-[#FAF9F5] border border-[#EDE8DF] border-l-2 border-l-[#A64B2A] px-4 py-3 flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-2 font-mono text-[#A64B2A]">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#A64B2A] animate-pulse" />
                    {isVoiceStreaming
                      ? "Streaming 16kHz audio to Silero VAD + Whisper..."
                      : "Transcribing speech..."}
                  </span>
                  <span className="font-mono text-[#5C544C] max-w-[200px] truncate italic">
                    {interimTranscript && `"${interimTranscript.slice(-35)}"`}
                  </span>
                </div>
              )}

              <div>
                <textarea
                  ref={answerTextareaRef}
                  value={answerDraft}
                  onChange={(e) => {
                    if (responseStartedAtRef.current == null && e.target.value) {
                      responseStartedAtRef.current = Date.now();
                    }
                    setAnswerDraft(e.target.value);
                    setAnswerSource(isListening ? "mixed" : "typed");
                  }}
                  placeholder={
                    sttSupported
                      ? "Speak using on-device voice input, or type architectural trade-offs, formulas, or edge-case notes..."
                      : "Type your answer here..."
                  }
                  rows={5}
                  disabled={isSubmitting}
                  className="w-full bg-[#FAF9F5] border border-[#E2DDD3] rounded-lg p-3.5 text-[14.5px] text-[#211A16] placeholder:text-[#766E65] focus:outline-none focus:border-[#A64B2A] focus:ring-1 focus:ring-[#A64B2A] resize-none leading-relaxed"
                />

                {speechError && (
                  <p role="status" className="text-xs text-[#9B2C2C] mt-1.5">
                    {speechError}
                  </p>
                )}

                <div className="flex items-center justify-between text-xs font-mono text-[#766E65] mt-2">
                  <span className="tabular-nums">
                    Words:{" "}
                    {answerDraft.trim()
                      ? answerDraft.trim().split(/\s+/).length
                      : 0}
                  </span>
                  {answerDraft && (
                    <button
                      type="button"
                      onClick={() => {
                        setAnswerDraft("");
                        setAnswerSource("typed");
                        responseStartedAtRef.current = null;
                        resetTranscript();
                      }}
                      className="hover:text-[#9B2C2C] transition-colors flex items-center gap-1 uppercase cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" /> Clear
                    </button>
                  )}
                </div>
              </div>

              {submissionError && (
                <div className="p-3 bg-[#F9ECEC] border border-[#ECC8C8] text-[#9B2C2C] text-xs font-mono rounded-lg flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 text-[#9B2C2C]" />
                  {submissionError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5">
                <button
                  type="button"
                  onClick={handleSkipQuestion}
                  disabled={isSubmitting}
                  className="rounded-lg bg-[#FAF9F5] border border-[#E2DDD3] hover:bg-[#EFECE4] text-[#211A16] px-4 py-2 text-[13px] font-medium transition-colors inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  <span>Skip Question</span>
                </button>

                <button
                  type="button"
                  onClick={handleSubmitAnswer}
                  disabled={isSubmitting || !answerDraft.trim()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#A64B2A] hover:bg-[#8C3D21] text-[#FFFFFF] px-5 py-2 text-[13px] font-medium transition-colors cursor-pointer disabled:opacity-50"
                >
                  {isSubmitting ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>{isSubmitting ? "Evaluating..." : "Submit & Next"}</span>
                </button>
              </div>
            </div>
          </section>
        </div>

        {/* Right 5 Columns: Calm Candidate Studio + Minimal Telemetry */}
        <div className="xl:col-span-5 xl:sticky xl:top-20 flex flex-col gap-6">
          <section
            aria-label="Candidate webcam and telemetry"
            className="rounded-xl bg-[#FFFFFF] border border-[#E2DDD3] shadow-sm overflow-hidden"
          >
            <div className="bg-[#FAF9F5] border-b border-[#EDE8DF] px-6 py-3.5 flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-[#211A16] uppercase">
                04 · Candidate Studio
              </span>
              <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#2A6A4E] whitespace-nowrap">
                <span className="w-1.5 h-1.5 rounded-full bg-[#2A6A4E]" />
                {audioEnabled ? "Optimal" : "Mic Muted"}
              </span>
            </div>

            <div className="p-6 flex flex-col gap-5">
              <div className="relative rounded-xl bg-[#211A16] overflow-hidden border border-[#211A16] aspect-video flex items-center justify-center">
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className={`w-full h-full object-cover transform -scale-x-100 transition-opacity duration-300 ${
                    videoEnabled && stream ? "opacity-95 block" : "opacity-0 hidden"
                  }`}
                />

                {(!videoEnabled || !stream) && (
                  <div className="absolute inset-0 bg-[#211A16] flex flex-col items-center justify-center gap-2 p-4 text-center">
                    <CameraOff className="w-6 h-6 text-[#EFECE4]" strokeWidth={1.5} />
                    <span className="text-[13px] font-medium text-[#F7F5F0]">
                      Camera Paused
                    </span>
                  </div>
                )}

                {/* Corner Framing Brackets */}
                <div aria-hidden="true" className="pointer-events-none absolute inset-3">
                  <span className="absolute top-0 left-0 w-3 h-3 border-t-2 border-l-2 border-white/40 rounded-tl-sm" />
                  <span className="absolute top-0 right-0 w-3 h-3 border-t-2 border-r-2 border-white/40 rounded-tr-sm" />
                  <span className="absolute bottom-0 left-0 w-3 h-3 border-b-2 border-l-2 border-white/40 rounded-bl-sm" />
                  <span className="absolute bottom-0 right-0 w-3 h-3 border-b-2 border-r-2 border-white/40 rounded-br-sm" />
                </div>

                {/* Bottom Overlay Status & Controls */}
                <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between z-10">
                  <div className="flex items-center gap-1.5 rounded-full bg-[#FFFFFF]/90 border border-[#E2DDD3] px-2.5 py-1 font-mono text-[11px] text-[#211A16]">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        isListening || isVoiceStreaming
                          ? "bg-[#9B2C2C] animate-pulse"
                          : audioEnabled
                          ? "bg-[#2A6A4E]"
                          : "bg-[#766E65]"
                      }`}
                    />
                    <span>
                      {isListening || isVoiceStreaming
                        ? "Streaming Voice"
                        : audioEnabled
                        ? "Mic Active"
                        : "Mic Muted"}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={toggleVideo}
                      className="p-1.5 rounded-full bg-[#FFFFFF]/90 hover:bg-[#FFFFFF] border border-[#E2DDD3] text-[#211A16] transition-colors cursor-pointer"
                      title={videoEnabled ? "Mute Camera" : "Enable Camera"}
                    >
                      {videoEnabled ? (
                        <Camera className="w-3.5 h-3.5" />
                      ) : (
                        <CameraOff className="w-3.5 h-3.5 text-[#9B2C2C]" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={toggleAudio}
                      className="p-1.5 rounded-full bg-[#FFFFFF]/90 hover:bg-[#FFFFFF] border border-[#E2DDD3] text-[#211A16] transition-colors cursor-pointer"
                      title={audioEnabled ? "Mute Microphone" : "Enable Microphone"}
                    >
                      {audioEnabled ? (
                        <Mic className="w-3.5 h-3.5" />
                      ) : (
                        <MicOff className="w-3.5 h-3.5 text-[#9B2C2C]" />
                      )}
                    </button>
                  </div>
                </div>
              </div>

              {/* Microphone Volume Meter */}
              <div className="space-y-1.5 p-3.5 bg-[#FAF9F5] border border-[#EDE8DF] rounded-xl">
                <div className="flex items-center justify-between text-xs font-mono text-[#5C544C]">
                  <span className="uppercase">Microphone Level</span>
                  <span className="text-[#211A16] tabular-nums">{audioLevel}%</span>
                </div>
                <div className="w-full bg-[#EFECE4] rounded-full h-1.5 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[#A64B2A] transition-[width] duration-75"
                    style={{ width: `${audioLevel}%` }}
                  />
                </div>
              </div>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
