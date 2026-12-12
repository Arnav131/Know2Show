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
    <div className="min-h-screen bg-[#F7F5F0] text-[#211A16] flex flex-col selection:bg-[#211A16] selection:text-[#F7F5F0]">
      {/* Top Status Bar (Dedicated Live Room Navigation) */}
      <header className="sticky top-0 z-30 w-full bg-[#F7F5F0]/95 backdrop-blur-sm border-b border-[#E2DDD3]">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between">
          {/* Brand & Round Metadata */}
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="flex items-center gap-2 group select-none"
            >
              <div className="w-5 h-4 rounded-[3px] bg-[#211A16] flex items-center justify-center gap-0.5 shrink-0">
                <span className="w-0.5 h-0.5 rounded-full bg-[#F7F5F0]" />
                <span className="w-0.5 h-0.5 rounded-full bg-[#F7F5F0]" />
              </div>
              <span className="text-xs font-bold tracking-[0.14em] text-[#211A16]">
                KNOW2SHOW
              </span>
            </Link>
            <span className="hidden sm:inline-block text-[10px] font-mono uppercase tracking-wider text-[#6B635B] bg-[#EFECE4] px-2 py-0.5 rounded border border-[#E2DDD3]">
              ROUND: {session?.interviewType || "MIXED"}
            </span>
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 text-[10px] font-mono uppercase tracking-wider px-2 py-0.5 rounded border ${
                wsConnected
                  ? "bg-[#E6F4EA] text-[#137333] border-[#CEEAD6]"
                  : "bg-[#FEF7E0] text-[#B06000] border-[#FEEFC3]"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  wsConnected ? "bg-[#137333]" : "bg-[#B06000] animate-pulse"
                }`}
              />
              {wsConnected ? "ENGINE LIVE" : "CONNECTING"}
            </span>
          </div>

          {/* Center Progress Indicator */}
          <div className="flex flex-col items-center gap-1">
            <span className="text-xs font-mono tabular-nums text-[#211A16] font-medium">
              Question {currentQuestionNumber} of {totalQuestions}
            </span>
            <div className="w-28 sm:w-36 bg-[#E2DDD3] h-1 rounded-full overflow-hidden">
              <div
                className="bg-[#211A16] h-full rounded-full transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {/* Right Timer, REC indicator & Exit Action */}
          <div className="flex items-center gap-2.5 sm:gap-3">
            {/* Active Live Recording Status Badge */}
            {isVideoRecording && (
              <div className="flex items-center gap-1.5 px-2 py-0.5 bg-[#9B2C2C]/10 border border-[#9B2C2C]/20 rounded text-[10px] font-mono text-[#9B2C2C] font-semibold">
                <span className="w-2 h-2 rounded-full bg-[#9B2C2C] animate-pulse" />
                <span className="hidden sm:inline">REC</span>
              </div>
            )}

            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-[#FAF9F5] border border-[#E2DDD3] rounded-md text-xs font-mono tabular-nums text-[#211A16]">
              <Clock className="w-3.5 h-3.5 text-[#5C544C]" strokeWidth={1.5} />
              <span>{formatTime(questionSeconds)}</span>
            </div>

            <button
              type="button"
              onClick={() => router.push("/dashboard")}
              className="text-xs font-mono text-[#5C544C] hover:text-[#9B2C2C] px-2 py-1 rounded transition-colors cursor-pointer"
            >
              Exit
            </button>
          </div>
        </div>
      </header>

      {/* Main Cockpit Layout (2 Balanced Columns) */}
      <main className="flex-1 max-w-5xl w-full mx-auto p-4 sm:p-6 grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Active Question Hero & Persona (6 Cols) */}
        <div className="lg:col-span-6 space-y-4">
          {/* Active Question Hero Card */}
          <div className="bg-[#FAF9F5] border border-[#E2DDD3] rounded-lg p-5 sm:p-6.5 space-y-4.5">
            {/* Metadata Header */}
            <div className="flex items-center justify-between gap-2 border-b border-[#E2DDD3]/60 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono font-semibold tracking-wider text-[#968E85] uppercase">
                  {activeQuestion?.isFollowUp
                    ? "DEEP-DIVE PROBE"
                    : `QUESTION ${String(currentQuestionIndex + 1).padStart(
                      2,
                      "0"
                    )}`}
                </span>
                {activeQuestion?.category && (
                  <span className="text-[10px] font-mono font-medium uppercase tracking-wider px-2.5 py-0.5 rounded bg-[#EFECE4] text-[#211A16] border border-[#E2DDD3]">
                    {activeQuestion.category}
                  </span>
                )}
              </div>

              <span className="text-[10px] font-mono font-medium uppercase tracking-wider px-2.5 py-0.5 rounded border border-[#E2DDD3] bg-[#EFECE4] text-[#6B635B]">
                {activeQuestion?.difficulty || session?.difficulty || "MEDIUM"}
              </span>
            </div>

            {/* Question Text Prompt */}
            <div className="space-y-2.5 py-1">
              <h2 className="text-lg sm:text-[20px] font-normal text-[#211A16] leading-[1.6] tracking-tight select-text">
                {activeQuestion?.questionText ||
                  "Please outline your structural approach to addressing this technical challenge."}
              </h2>

              {activeQuestion?.focusTopic && (
                <div className="text-[11.5px] font-mono text-[#6B635B] pt-1.5">
                  <span className="text-[#968E85] uppercase font-medium">FOCUS TOPIC:</span>{" "}
                  <span className="text-[#211A16] font-medium">
                    {activeQuestion.focusTopic}
                  </span>
                </div>
              )}
            </div>

            {/* AI Voice Synthesis / Audio Bar */}
            <div className="pt-2 border-t border-[#E2DDD3]/60 flex items-center justify-between">
              {isSpeaking || isKokoroSpeaking ? (
                <div className="flex items-center gap-2 py-1 px-3 bg-[#EFECE4] border border-[#E2DDD3] rounded-md text-[11px] font-mono text-[#211A16] w-full justify-between">
                  <div className="flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#A64B2A]" />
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
                    className="text-[10px] font-mono uppercase tracking-wider text-[#968E85] hover:text-[#211A16]"
                  >
                    MUTE
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleReplayQuestion}
                  className="inline-flex items-center gap-1.5 text-[10.5px] font-mono tracking-wider uppercase text-[#6B635B] hover:text-[#211A16] transition-colors"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>REPLAY QUESTION AUDIO</span>
                </button>
              )}
            </div>
          </div>

          {/* Real-time Turn Feedback Drawer */}
          {transcriptHistory.length > 0 && (
            <div className="bg-[#FAF9F5] border border-[#E2DDD3] rounded-lg p-4">
              <button
                type="button"
                onClick={() => setShowHistory(!showHistory)}
                className="w-full flex items-center justify-between text-xs font-mono uppercase tracking-wider text-[#6B635B] hover:text-[#211A16] transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Layers className="w-3.5 h-3.5 text-[#6B635B]" />
                  PAST TURNS & AI EVALUATION ({transcriptHistory.length})
                </span>
                {showHistory ? (
                  <ChevronUp className="w-3.5 h-3.5 text-[#968E85]" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 text-[#968E85]" />
                )}
              </button>

              {showHistory && (
                <div className="mt-3 space-y-2.5 pt-3 border-t border-[#E2DDD3]/60 max-h-56 overflow-y-auto pr-1">
                  {transcriptHistory.map((t, idx) => (
                    <div
                      key={idx}
                      className="p-3 bg-[#EFECE4] border border-[#E2DDD3] rounded-md space-y-1 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[#211A16] truncate max-w-[240px]">
                          Turn #{t.turnIndex || idx + 1}: {t.questionText}
                        </span>
                        <span className="font-mono text-xs font-semibold text-[#211A16]">
                          {t.score}%
                        </span>
                      </div>
                      <p className="text-[#6B635B] text-[11.5px] italic line-clamp-2 leading-relaxed">
                        {t.feedback}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Live Video + Candidate Response Center (6 Cols) */}
        <div className="lg:col-span-6 space-y-4">
          {/* Live User Video Presence Card */}
          <div className="bg-[#FAF9F5] border border-[#E2DDD3] rounded-lg p-3.5 sm:p-4 space-y-3">
            <div className="relative aspect-[16/9] w-full bg-[#EFECE4] rounded-md overflow-hidden border border-[#E2DDD3] flex items-center justify-center">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover transform -scale-x-100 transition-opacity duration-300 ${videoEnabled && stream
                    ? "opacity-100 block"
                    : "opacity-0 hidden"
                  }`}
              />

              {(!videoEnabled || !stream) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center p-4 bg-[#EFECE4] space-y-1.5">
                  <div className="w-8 h-8 rounded-full bg-[#FAF9F5] border border-[#E2DDD3] text-[#968E85] flex items-center justify-center">
                    <CameraOff className="w-4 h-4" />
                  </div>
                  <p className="text-[11px] font-mono uppercase tracking-wider text-[#968E85]">
                    Camera feed muted
                  </p>
                </div>
              )}

              {/* Video Overlay Status & Controls */}
              <div className="absolute bottom-2 left-2 right-2 flex items-center justify-between z-10">
                <div className="flex items-center gap-1.5 bg-[#211A16]/85 backdrop-blur-sm px-2.5 py-1 rounded text-[10px] font-mono uppercase tracking-wider text-[#F7F5F0]">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${isListening || isVoiceStreaming
                        ? "bg-[#9B2C2C] animate-pulse"
                        : audioEnabled
                          ? "bg-[#2A6A4E]"
                          : "bg-[#968E85]"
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

                {/* Media Hardware Controls */}
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={toggleVideo}
                    className="p-1.5 rounded bg-[#FAF9F5]/90 hover:bg-white border border-[#E2DDD3] text-[#211A16] transition-colors"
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
                    className="p-1.5 rounded bg-[#FAF9F5]/90 hover:bg-white border border-[#E2DDD3] text-[#211A16] transition-colors"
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
            <div className="space-y-1 px-0.5">
              <div className="flex items-center justify-between text-[10px] font-mono text-[#968E85] uppercase">
                <span>Microphone Level</span>
                <span>{audioLevel}%</span>
              </div>
              <div className="w-full bg-[#E2DDD3] rounded-full h-1 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#211A16] transition-[width] duration-75"
                  style={{ width: `${audioLevel}%` }}
                />
              </div>
            </div>
          </div>

          {/* Candidate Response Workspace Card */}
          <div className="bg-[#FAF9F5] border border-[#E2DDD3] rounded-xl p-4 sm:p-5 space-y-3.5">
            <div className="flex items-center justify-between border-b border-[#E2DDD3]/60 pb-3">
              <span className="text-xs font-medium text-[#5C544C]">
                Candidate response
              </span>

              {(Boolean(stream && wsConnected) || sttSupported) && (
                <button
                  type="button"
                  onClick={handleToggleVoice}
                  title="Use on-device speech recognition"
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-[background-color,border-color,color] duration-150 cursor-pointer ${isListening || isVoiceStreaming
                      ? "bg-[#9B2C2C] text-white border border-[#9B2C2C]"
                      : "bg-[#211A16] text-[#F7F5F0] hover:bg-[#352B25] border border-[#211A16]"
                    }`}
                >
                  {isListening || isVoiceStreaming ? (
                    <>
                      <Square className="w-3 h-3 fill-current" />
                      <span>Stop recording</span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-3.5 h-3.5" strokeWidth={1.5} />
                      <span>Record locally</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Live Streaming Audio Indicator */}
            {(isListening || isVoiceStreaming) && (
              <div className="p-2.5 bg-[#EFECE4] border border-[#E2DDD3] rounded-lg text-xs text-[#211A16] flex items-center justify-between">
                <span className="flex items-center gap-2">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#9B2C2C] animate-pulse" />
                  <span className="font-mono text-xs">
                    {isVoiceStreaming
                      ? "Streaming 16kHz audio to Silero VAD + Whisper..."
                      : "Transcribing speech..."}
                  </span>
                </span>
                <span className="text-xs font-mono text-[#5C544C] max-w-[200px] truncate">
                  {interimTranscript && `"${interimTranscript.slice(-35)}"`}
                </span>
              </div>
            )}

            {/* Answer Text Area */}
            <div className="space-y-1.5">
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
                    ? "Speak using on-device voice input, or type your answer here..."
                    : "Type your answer here..."
                }
                rows={5}
                disabled={isSubmitting}
                className="w-full bg-white border border-[#E2DDD3] rounded-md p-3.5 text-sm sm:text-[14.5px] text-[#211A16] placeholder:text-[#968E85] focus:outline-none focus:border-[#211A16] focus:ring-1 focus:ring-[#211A16]/20 resize-none font-sans leading-relaxed"
              />

              {speechError && (
                <p role="status" className="text-xs text-[#9B2C2C]">
                  {speechError}
                </p>
              )}

              <div className="flex items-center justify-between text-[10.5px] font-mono text-[#968E85]">
                <span>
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
                    className="hover:text-[#9B2C2C] transition-colors flex items-center gap-1 uppercase"
                  >
                    <RotateCcw className="w-3 h-3" /> Clear
                  </button>
                )}
              </div>
            </div>

            {submissionError && (
              <div className="p-3 bg-[#F9ECEC] border border-[#ECC8C8] text-[#9B2C2C] text-xs font-mono rounded-md flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 text-[#9B2C2C]" />
                {submissionError}
              </div>
            )}

            {/* Action Buttons */}
            <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-3">
              <Button
                variant="ghost"
                size="sm"
                onClick={handleSkipQuestion}
                disabled={isSubmitting}
                className="w-full sm:w-auto text-[#6B635B] hover:text-[#211A16]"
                leftIcon={SkipForward}
              >
                SKIP QUESTION
              </Button>

              <Button
                variant="primary"
                size="lg"
                onClick={handleSubmitAnswer}
                disabled={isSubmitting || !answerDraft.trim()}
                isLoading={isSubmitting}
                className="w-full sm:w-auto py-3.5 text-xs sm:text-[13px] tracking-[0.14em] font-semibold"
                rightIcon={Send}
              >
                {isSubmitting ? "EVALUATING..." : "SUBMIT ANSWER"}
              </Button>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
