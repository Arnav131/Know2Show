"use client";

import React, { useState, useEffect, useRef } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  Camera,
  CameraOff,
  Mic,
  MicOff,
  Video,
  Clock,
  HelpCircle,
  Sparkles,
  Zap,
  Target,
  Users,
  ShieldAlert,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Play,
  Layers,
  Award,
  Radio,
  Sliders,
} from "lucide-react";
import { useMediaPermissions } from "@/hooks/useMediaPermissions";
import { PageContainer, useWorkspace } from "@/components/layout";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { AdaptiveSlider } from "@/components/ui/AdaptiveSlider";

const INTERVIEW_TYPES = [
  {
    id: "MIXED",
    title: "Mixed round",
    badge: "Recommended",
    icon: Layers,
    description: "Balanced simulation covering engineering fundamentals, system architecture, and behavioral trade-offs.",
  },
  {
    id: "TECHNICAL",
    title: "Technical deep-dive",
    badge: null,
    icon: Zap,
    description: "In-depth probing of language mechanics, framework internals, algorithms, and technical gap areas.",
  },
  {
    id: "BEHAVIORAL",
    title: "Behavioral & leadership",
    badge: null,
    icon: Target,
    description: "Situational scenarios, leadership dynamics, project trade-offs, ownership, and conflict resolution.",
  },
  {
    id: "HR",
    title: "HR & culture screening",
    badge: null,
    icon: Users,
    description: "Career motivation, communication style, collaboration habits, and organizational alignment.",
  },
];

const DIFFICULTIES = [
  { id: "EASY", label: "Easy", desc: "Core basics & foundational" },
  { id: "MEDIUM", label: "Medium", desc: "Standard industry bar" },
  { id: "HARD", label: "Hard", desc: "Senior engineer depth" },
  { id: "FAANG_LEVEL", label: "FAANG Level", desc: "Top-tier scale & rigor" },
];

export default function InterviewSetupPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const { setTargetRoleSummary } = useWorkspace();

  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [isLaunching, setIsLaunching] = useState(false);
  const [launchError, setLaunchError] = useState("");

  // Configuration State
  const [interviewType, setInterviewType] = useState("MIXED");
  const [difficulty, setDifficulty] = useState("MEDIUM");
  const [questionCount, setQuestionCount] = useState(5);
  const [durationMinutes, setDurationMinutes] = useState(30);

  const videoPreviewRef = useRef(null);

  // Hardware hook
  const {
    stream,
    videoEnabled,
    audioEnabled,
    hasPermission,
    isRequesting,
    permissionError,
    audioLevel,
    requestMedia,
    stopMedia,
    toggleVideo,
    toggleAudio,
  } = useMediaPermissions({ initialVideo: true, initialAudio: true });

  // Attach media stream to preview video tag
  useEffect(() => {
    if (videoPreviewRef.current && stream) {
      videoPreviewRef.current.srcObject = stream;
    }
  }, [stream]);

  // Request media on initial mount
  useEffect(() => {
    requestMedia(true, true);
  }, [requestMedia]);

  // Load Profile to pre-populate difficulty and target role details
  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/api/auth/signin");
      return;
    }

    if (status === "authenticated") {
      fetch("/api/profile")
        .then((res) => res.json())
        .then((data) => {
          if (data.success && data.profile) {
            setProfile(data.profile);
            setTargetRoleSummary(data.profile.targetRole || null);
            if (data.profile.targetRole?.difficulty) {
              setDifficulty(data.profile.targetRole.difficulty);
            }
          } else {
            router.push("/onboarding");
          }
        })
        .catch((err) => {
          console.error("Profile fetch error:", err);
          setLaunchError("Could not load target role settings.");
        })
        .finally(() => setLoading(false));
    }
  }, [status, router, setTargetRoleSummary]);

  const handleLaunchSession = async () => {
    try {
      setIsLaunching(true);
      setLaunchError("");

      const payload = {
        targetRoleId: profile?.targetRole?.id,
        interviewType,
        difficulty,
        questionCount,
        totalDurationMinutes: durationMinutes,
        enableVideo: videoEnabled,
        enableAudio: audioEnabled,
      };

      const res = await fetch("/api/interview/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (res.ok && data.success && data.sessionId) {
        // Stop local preview media before entering room
        stopMedia();
        router.push(`/interview/${data.sessionId}`);
      } else {
        setLaunchError(data.error || "Failed to initialize interview session.");
        setIsLaunching(false);
      }
    } catch (err) {
      console.error("Session launch error:", err);
      setLaunchError("Network error while launching interview session.");
      setIsLaunching(false);
    }
  };

  if (status === "loading" || loading) {
    return (
      <PageContainer size="wide">
        <div className="min-h-[65vh] flex flex-col items-center justify-center text-[#6B635B]">
          <Loader2 className="w-8 h-8 animate-spin text-[#211A16] mb-3" />
          <p className="text-xs font-mono tracking-widest uppercase text-[#968E85]">
            Preparing interview pre-flight environment...
          </p>
        </div>
      </PageContainer>
    );
  }

  const targetRole = profile?.targetRole;
  const difficultyIndex = Math.max(
    0,
    DIFFICULTIES.findIndex((d) => d.id === difficulty)
  );
  const activeDifficulty = DIFFICULTIES[difficultyIndex] || DIFFICULTIES[1];
  const minsPerQuestion = Math.max(1, Math.round(durationMinutes / questionCount));
  const durationLabel =
    durationMinutes <= 20
      ? "Fast sprint"
      : durationMinutes <= 45
        ? "Standard round"
        : "Deep-dive session";

  return (
    <div className="p-6 md:p-8 flex flex-col gap-6 pb-16">
      {/* Launch Error Alert */}
      {launchError && (
        <div className="p-4 bg-[#F9ECEC] border border-[#ECC8C8] text-[#9B2C2C] text-xs font-mono rounded-xl flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{launchError}</span>
        </div>
      )}

      {/* Main Grid: Left 7 Cols (Config) & Right 5 Cols (Hardware Pre-Flight) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left 7 Columns: Round Type, Difficulty Selector & Adaptive Pacing */}
        <div className="xl:col-span-7 flex flex-col gap-6">
          {/* 1. Round Type Cards */}
          <section className="rounded-xl bg-[#FAF9F5] border border-[#E2DDD3] p-6 flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-[#EDE8DF] pb-4">
              <div className="flex flex-col gap-1">
                <span className="font-mono text-xs text-[#A64B2A] uppercase">
                  01 · Format
                </span>
                <h2 className="font-studio-display text-[24px] font-semibold text-[#211A16]">
                  Select round type
                </h2>
              </div>
              <span className="font-mono text-xs text-[#5C544C] tabular-nums">
                {durationMinutes} min session
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              {INTERVIEW_TYPES.map((type) => {
                const Icon = type.icon;
                const isSelected = interviewType === type.id;
                return (
                  <button
                    key={type.id}
                    type="button"
                    onClick={() => setInterviewType(type.id)}
                    className={`text-left rounded-xl bg-[#FFFFFF] p-4 flex flex-col justify-between gap-3 transition-all cursor-pointer ${
                      isSelected
                        ? "border-2 border-[#211A16] shadow-xs"
                        : "border border-[#E2DDD3] hover:border-[#211A16]/40"
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span
                        className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                          isSelected
                            ? "bg-[#211A16] text-[#F7F5F0]"
                            : "bg-[#EFECE4] text-[#211A16]"
                        }`}
                      >
                        <Icon className="w-4 h-4" strokeWidth={1.6} />
                      </span>
                      {isSelected ? (
                        <span className="rounded-full bg-[#A64B2A] text-[#FFFFFF] px-2.5 py-0.5 font-mono text-[11px]">
                          Selected
                        </span>
                      ) : type.badge ? (
                        <span className="rounded-full bg-[#EFECE4] text-[#5C544C] px-2.5 py-0.5 font-mono text-[11px]">
                          {type.badge}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-col gap-1">
                      <span className="text-[15px] font-semibold text-[#211A16]">
                        {type.title}
                      </span>
                      <p className="text-[13px] text-[#5C544C] leading-relaxed line-clamp-2">
                        {type.description}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 2. Difficulty Selector & Adaptive Pacing */}
          <section className="rounded-xl bg-[#FAF9F5] border border-[#E2DDD3] p-6 flex flex-col gap-5">
            <div className="flex flex-col gap-1 border-b border-[#EDE8DF] pb-4">
              <span className="font-mono text-xs text-[#A64B2A] uppercase">
                02 · Calibration
              </span>
              <h2 className="font-studio-display text-[24px] font-semibold text-[#211A16]">
                Difficulty &amp; adaptive pacing
              </h2>
            </div>

            <AdaptiveSlider
              variant="espresso"
              label="Baseline Difficulty"
              sublabel={activeDifficulty.desc}
              unit=""
              displayValue={activeDifficulty.label}
              min={0}
              max={DIFFICULTIES.length - 1}
              step={1}
              value={difficultyIndex}
              onChange={(idx) => {
                const chosen = DIFFICULTIES[idx];
                if (chosen) setDifficulty(chosen.id);
              }}
              dotsCount={DIFFICULTIES.length}
            >
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
                {DIFFICULTIES.map((diff) => {
                  const isSelected = difficulty === diff.id;
                  return (
                    <button
                      key={diff.id}
                      type="button"
                      onClick={() => setDifficulty(diff.id)}
                      className={`py-2 px-3 rounded-lg text-[13px] font-medium text-center transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-[#211A16] border border-[#211A16] text-[#F7F5F0]"
                          : "bg-[#FFFFFF] border border-[#E2DDD3] text-[#5C544C] hover:bg-[#EFECE4] hover:text-[#211A16]"
                      }`}
                    >
                      {diff.label}
                    </button>
                  );
                })}
              </div>
            </AdaptiveSlider>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-[#EDE8DF]">
              <AdaptiveSlider
                variant="espresso"
                label="Question count"
                sublabel={`~${minsPerQuestion} min per question`}
                unit={questionCount === 1 ? "question" : "questions"}
                min={3}
                max={10}
                step={1}
                value={questionCount}
                onChange={setQuestionCount}
                dotsCount={8}
              />

              <AdaptiveSlider
                variant="espresso"
                label="Session duration"
                sublabel={durationLabel}
                unit="mins"
                min={10}
                max={90}
                step={5}
                value={durationMinutes}
                onChange={setDurationMinutes}
                dotsCount={5}
              />
            </div>
          </section>
        </div>

        {/* Right 5 Columns: Live Camera & Microphone Check Panel + Launch Card */}
        <div className="xl:col-span-5 xl:sticky xl:top-20 flex flex-col gap-6">
          <section className="rounded-xl bg-[#FAF9F5] border border-[#E2DDD3] p-6 flex flex-col gap-4">
            <div className="flex items-center justify-between border-b border-[#EDE8DF] pb-4">
              <div className="flex flex-col gap-1">
                <span className="font-mono text-xs text-[#A64B2A] uppercase">
                  03 · Hardware
                </span>
                <h2 className="font-studio-display text-[24px] font-semibold text-[#211A16]">
                  Camera &amp; microphone
                </h2>
              </div>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full bg-[#FFFFFF] border border-[#EDE8DF] px-2.5 py-0.5 font-mono text-xs ${
                  hasPermission ? "text-[#2A6A4E]" : "text-[#9E651E]"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    hasPermission ? "bg-[#2A6A4E]" : "bg-[#9E651E]"
                  }`}
                />
                {hasPermission ? "Granted" : "Check"}
              </span>
            </div>

            {/* Live Camera Preview Frame with Studio Reticle Brackets */}
            <div className="relative rounded-xl bg-[#211A16] overflow-hidden border border-[#211A16] aspect-video flex items-center justify-center">
              <video
                ref={videoPreviewRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover transform -scale-x-100 transition-opacity duration-200 ${
                  videoEnabled && stream ? "opacity-95 block" : "opacity-0 hidden"
                }`}
              />

              {(!videoEnabled || !stream) && (
                <div className="absolute inset-0 bg-[#211A16] flex flex-col items-center justify-center gap-2 p-4 text-center">
                  <CameraOff className="w-7 h-7 text-[#EFECE4]" strokeWidth={1.5} />
                  <span className="text-[13px] font-medium text-[#F7F5F0]">
                    {!videoEnabled ? "Camera preview paused" : "Initializing camera feed..."}
                  </span>
                  <span className="text-[12px] text-[#EFECE4]/80">
                    Enable camera to verify framing before entering.
                  </span>
                </div>
              )}

              {/* Studio Framing Reticle Brackets */}
              <div aria-hidden="true" className="pointer-events-none absolute inset-3">
                <span className="absolute top-0 left-0 w-3 h-3 border-t-2 border-l-2 border-white/40 rounded-tl-sm" />
                <span className="absolute top-0 right-0 w-3 h-3 border-t-2 border-r-2 border-white/40 rounded-tr-sm" />
                <span className="absolute bottom-0 left-0 w-3 h-3 border-b-2 border-l-2 border-white/40 rounded-bl-sm" />
                <span className="absolute bottom-0 right-0 w-3 h-3 border-b-2 border-r-2 border-white/40 rounded-br-sm" />
              </div>

              {/* Bottom Overlay HUD */}
              <div className="absolute bottom-2.5 left-2.5 flex items-center gap-1.5 rounded-full bg-[#FFFFFF]/90 border border-[#E2DDD3] px-2.5 py-1 font-mono text-[11px] text-[#211A16] z-10">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    videoEnabled && stream ? "bg-[#2A6A4E] animate-pulse" : "bg-[#766E65]"
                  }`}
                />
                <span>{videoEnabled && stream ? "LIVE FEED" : "CAMERA MUTED"}</span>
              </div>
            </div>

            {permissionError && (
              <div className="p-3 bg-[#FAF1E4] border border-[#EBD7BE] text-[#9E651E] text-xs font-mono rounded-lg flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                <p className="leading-relaxed">{permissionError}</p>
              </div>
            )}

            {/* Microphone Activity Meter */}
            <div className="space-y-1.5 p-3.5 bg-[#FFFFFF] border border-[#EDE8DF] rounded-xl">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[#5C544C] font-mono text-[11px] uppercase tracking-wider flex items-center gap-1.5">
                  <Mic className="w-3.5 h-3.5 text-[#211A16]" />
                  Mic Input Level
                </span>
                <span className="text-[#211A16] font-mono text-[11px] font-medium tabular-nums">
                  {audioLevel}%
                </span>
              </div>
              <div className="w-full bg-[#EFECE4] rounded-full h-2 overflow-hidden p-0.5 border border-[#E2DDD3]">
                <div
                  className="h-full rounded-full bg-[#A64B2A] transition-all duration-75"
                  style={{ width: `${Math.min(100, audioLevel * 1.5)}%` }}
                />
              </div>
            </div>

            {/* Media Toggles */}
            <div className="grid grid-cols-2 gap-2.5">
              <Button
                variant={videoEnabled ? "secondary" : "outline"}
                size="sm"
                onClick={toggleVideo}
                leftIcon={videoEnabled ? Camera : CameraOff}
                className="text-xs"
              >
                {videoEnabled ? "Camera ON" : "Camera OFF"}
              </Button>

              <Button
                variant={audioEnabled ? "secondary" : "outline"}
                size="sm"
                onClick={toggleAudio}
                leftIcon={audioEnabled ? Mic : MicOff}
                className="text-xs"
              >
                {audioEnabled ? "Mic ON" : "Mic Muted"}
              </Button>
            </div>

            {/* Session Config Blueprint Box */}
            <div className="p-4 bg-[#FFFFFF] border border-[#EDE8DF] rounded-xl space-y-2">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[#766E65] font-medium">
                Pre-Flight Blueprint Summary
              </p>
              <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-[#EDE8DF]">
                <div>
                  <span className="text-[#766E65] text-[11px] font-mono">Round:</span>
                  <p className="font-medium text-[#211A16]">{interviewType}</p>
                </div>
                <div>
                  <span className="text-[#766E65] text-[11px] font-mono">Rigor:</span>
                  <p className="font-medium text-[#211A16]">{difficulty.replace("_", " ")}</p>
                </div>
                <div>
                  <span className="text-[#766E65] text-[11px] font-mono">Questions:</span>
                  <p className="font-medium text-[#211A16] tabular-nums">{questionCount} Questions</p>
                </div>
                <div>
                  <span className="text-[#766E65] text-[11px] font-mono">Time Limit:</span>
                  <p className="font-medium text-[#211A16] tabular-nums">{durationMinutes} Mins</p>
                </div>
              </div>
            </div>

            {/* Launch CTA */}
            <button
              type="button"
              onClick={handleLaunchSession}
              disabled={isLaunching}
              className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#A64B2A] hover:bg-[#8C3D21] text-[#FFFFFF] px-6 py-3.5 text-[14px] font-medium transition-colors duration-150 disabled:opacity-60 cursor-pointer"
            >
              {isLaunching ? (
                <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.8} />
              ) : (
                <Play className="w-4 h-4 fill-current" strokeWidth={1.6} />
              )}
              <span>
                {isLaunching ? "Preparing Studio Room..." : "Enter Live Interview Room"}
              </span>
            </button>
          </section>
        </div>
      </div>
    </div>
  );
}
