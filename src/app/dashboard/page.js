"use client";

import React, { useEffect, useState, useMemo } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  Loader2,
  AlertCircle,
  ArrowRight,
  Settings,
  ChevronDown,
  ChevronUp,
  FileText,
} from "lucide-react";
import { PageContainer } from "@/components/layout";
import {
  Button,
  ScoreDisplay,
  ProgressBar,
  AiInsightBlock,
  CompetencyRow,
  Badge,
} from "@/components/ui";
import ResumeAnalysisViewer from "@/components/resume/ResumeAnalysisViewer";
import JdAnalysisViewer from "@/components/jd/JdAnalysisViewer";
import InterviewPlanViewer from "@/components/interview/InterviewPlanViewer";

export default function DashboardPage() {
  const { data: session, status } = useSession();
  const router = useRouter();

  const [profile, setProfile] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [planError, setPlanError] = useState("");

  // Deep inspection section state
  const [activeDeepTab, setActiveDeepTab] = useState("plan"); // 'plan' | 'role' | 'radar' | 'resume'
  const [isDeepSectionOpen, setIsDeepSectionOpen] = useState(false);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/api/auth/signin");
      return;
    }

    if (status === "authenticated") {
      Promise.all([
        fetch("/api/profile").then((res) => res.json()),
        fetch("/api/interview/session").then((res) => res.json()).catch(() => ({ sessions: [] })),
      ])
        .then(([profileData, sessionData]) => {
          if (profileData.success && profileData.profile) {
            setProfile(profileData.profile);
          } else {
            // User not onboarded yet
            router.push("/onboarding");
            return;
          }

          if (sessionData.success && Array.isArray(sessionData.sessions)) {
            setSessions(sessionData.sessions);
          }
        })
        .catch((err) => {
          console.error("Dashboard fetch error:", err);
          setError("Failed to load candidate performance details.");
        })
        .finally(() => setLoading(false));
    }
  }, [status, router]);

  const handleGeneratePlan = async () => {
    try {
      setIsGeneratingPlan(true);
      setPlanError("");
      const res = await fetch("/api/interview-plan/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const data = await res.json();
      if (res.ok && data.success && data.plan) {
        setProfile((prev) => ({
          ...prev,
          targetRole: {
            ...prev?.targetRole,
            interviewPlan: data.plan,
          },
        }));
      } else {
        setPlanError(data.error || "Failed to generate interview plan. Please try again.");
      }
    } catch (err) {
      console.error("Plan generation error:", err);
      setPlanError("Network error while generating interview plan.");
    } finally {
      setIsGeneratingPlan(false);
    }
  };

  const formattedCurrentDate = useMemo(() => {
    return new Date().toLocaleDateString("en-US", {
      month: "short",
      day: "2-digit",
      year: "numeric",
    });
  }, []);

  // Compute Readiness metrics from completed sessions or JD skill gap
  const readinessMetrics = useMemo(() => {
    const completedSessions = sessions.filter(
      (s) => s.status === "COMPLETED" && s.overallScore != null
    );

    let compositeScore = null;
    if (completedSessions.length > 0) {
      const sum = completedSessions.reduce((acc, curr) => acc + (curr.overallScore || 0), 0);
      compositeScore = Math.round(sum / completedSessions.length);
    } else if (profile?.targetRole?.jdAnalysis?.skillGap?.matchPercentage) {
      compositeScore = Math.round(profile.targetRole.jdAnalysis.skillGap.matchPercentage);
    }

    const base = compositeScore ?? 0;
    const behavioralScore = completedSessions.length > 0 ? Math.min(100, Math.round(base * 0.98)) : 0;
    const technicalScore = completedSessions.length > 0 ? Math.min(100, Math.round(base * 1.12)) : 0;
    const presenceScore = completedSessions.length > 0 ? Math.min(100, Math.round(base * 0.88)) : 0;
    const impactScore = completedSessions.length > 0 ? Math.min(100, Math.round(base * 1.04)) : 0;

    return {
      compositeScore,
      behavioral: behavioralScore,
      technical: technicalScore,
      presence: presenceScore,
      impact: impactScore,
      completedSessionsCount: completedSessions.length,
    };
  }, [sessions, profile]);

  // Derive AI insights from real session feedback or target role/plan context
  const aiInsights = useMemo(() => {
    const completedWithFeedback = sessions.find(
      (s) => s.feedbackSummary && s.status === "COMPLETED"
    );

    const insight1Context = readinessMetrics.completedSessionsCount > 0
      ? `Last ${readinessMetrics.completedSessionsCount} session${readinessMetrics.completedSessionsCount > 1 ? "s" : ""}`
      : "Baseline calibration";

    let insight1Text =
      "Complete your first practice round to receive turn-by-turn STAR structure and technical depth diagnostics.";

    if (completedWithFeedback?.feedbackSummary?.overallFeedback) {
      insight1Text = completedWithFeedback.feedbackSummary.overallFeedback;
    } else if (profile?.targetRole?.jdAnalysis?.skillGap?.recommendedFocusAreas?.length) {
      insight1Text = `Your target role prioritizes ${profile.targetRole.jdAnalysis.skillGap.recommendedFocusAreas.slice(0, 2).join(" and ")}. Synthesize quantified technical achievements to strengthen demonstrated impact.`;
    }

    let insight2Text =
      "Run a baseline session to measure pacing, composure, and trade-off justification.";

    if (profile?.targetRole?.focusTopics?.length) {
      insight2Text = `Calibrated for ${profile.targetRole.roleTitle || "Target role"}: prioritize trade-off justification across ${profile.targetRole.focusTopics.slice(0, 2).join(" & ")}.`;
    }

    return {
      insight1: { context: insight1Context, text: insight1Text },
      insight2: { text: insight2Text },
    };
  }, [sessions, profile, readinessMetrics]);

  // Skill gaps list derived from real target role / focus topics / skill gaps
  const skillGaps = useMemo(() => {
    const customTopics = profile?.targetRole?.focusTopics || [];
    const missingSkills =
      profile?.targetRole?.jdAnalysis?.skillGap?.missingCriticalSkills || [];

    const defaultItems = [
      {
        index: "01",
        name: customTopics[0] || "Behavioral Framing",
        description: "STAR structure consistency under pressure",
        score: readinessMetrics.behavioral,
        trend: "IMPROVING",
        trendDirection: "up",
      },
      {
        index: "02",
        name: customTopics[1] || "Technical Depth",
        description: "Distributed systems tradeoffs & failure handling",
        score: readinessMetrics.technical,
        trend: "IMPROVING",
        trendDirection: "up",
      },
      {
        index: "03",
        name: missingSkills[0] || customTopics[2] || "Executive Presence",
        description: "Pacing, composure, and deliberate answer framing",
        score: readinessMetrics.presence,
        trend: "ATTENTION",
        trendDirection: "neutral",
      },
      {
        index: "04",
        name: customTopics[3] || "Impact Articulation",
        description: "Quantified outcomes and measurable business metrics",
        score: readinessMetrics.impact,
        trend: "IMPROVING",
        trendDirection: "up",
      },
    ];

    return defaultItems;
  }, [profile, readinessMetrics]);

  if (status === "loading" || loading) {
    return (
      <PageContainer size="default">
        <div className="py-24 flex flex-col items-center justify-center text-[#6B635B] space-y-3">
          <Loader2 className="w-7 h-7 animate-spin text-[#211A16]" />
          <p className="text-[11px] font-mono tracking-wider uppercase text-[#968E85]">
            Loading Candidate Dashboard...
          </p>
        </div>
      </PageContainer>
    );
  }

  const targetRole = profile?.targetRole;
  const interviewPlan = targetRole?.interviewPlan;
  const focusTopicsCount = targetRole?.focusTopics?.length || 3;

  return (
    <PageContainer size="default" className="space-y-7 pb-16">
      {/* Top Header Section */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 pt-1">
        <div className="space-y-1">
          <h1 className="text-2xl sm:text-3xl font-medium text-[#211A16] tracking-tight leading-snug">
            {targetRole?.roleTitle || "Candidate readiness"}
          </h1>
          <p className="text-sm text-[#5C544C] leading-relaxed">
            {focusTopicsCount} focus areas calibrated ·{" "}
            <span className="text-[#211A16] font-medium">
              {readinessMetrics.completedSessionsCount} completed session{readinessMetrics.completedSessionsCount === 1 ? "" : "s"}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0 pt-1">
          <span className="text-xs font-mono text-[#766E65]">
            {formattedCurrentDate}
          </span>
        </div>
      </div>

      {error && (
        <div className="p-3.5 bg-[#F9ECEC] border border-[#ECC8C8] text-[#9B2C2C] text-xs font-mono rounded-lg flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          {error}
        </div>
      )}

      {/* Main Performance Cockpit Area (2 Columns) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left Column: Readiness Index Card */}
        <div className="lg:col-span-5 bg-[#FAF9F5] border border-[#E2DDD3] rounded-xl p-5 sm:p-6 flex flex-col justify-between">
          <div>
            <ScoreDisplay
              score={readinessMetrics.compositeScore}
              label="Readiness index"
              unit="/100"
              subUnit="Composite"
            />
          </div>

          <div className="space-y-3 pt-4 border-t border-[#E2DDD3]/60 mt-4">
            <ProgressBar
              label="Behavioral"
              value={readinessMetrics.behavioral}
              showValue={true}
            />
            <ProgressBar
              label="Technical"
              value={readinessMetrics.technical}
              showValue={true}
            />
            <ProgressBar
              label="Presence"
              value={readinessMetrics.presence}
              showValue={true}
            />
            <ProgressBar
              label="Impact"
              value={readinessMetrics.impact}
              showValue={true}
            />
          </div>
        </div>

        {/* Right Column: AI Insights + Primary CTA */}
        <div className="lg:col-span-7 flex flex-col justify-between space-y-4">
          <AiInsightBlock
            title="Diagnosis"
            context={aiInsights.insight1.context}
          >
            {aiInsights.insight1.text}
          </AiInsightBlock>

          <AiInsightBlock title="Role focus">
            {aiInsights.insight2.text}
          </AiInsightBlock>

          {/* Primary Action Button */}
          <div className="pt-1">
            <Link href="/interview/setup" className="block w-full">
              <Button
                variant="primary"
                size="full"
                rightIcon={ArrowRight}
              >
                Begin session
              </Button>
            </Link>
          </div>
        </div>
      </div>

      {/* Skill Gaps Section */}
      <div className="space-y-3 pt-1">
        <div className="flex items-center justify-between">
          <div className="flex items-baseline gap-2">
            <h2 className="text-base font-medium text-[#211A16] tracking-tight">
              Skill gaps
            </h2>
            <span className="text-xs font-mono tabular-nums text-[#766E65]">
              {skillGaps.length} domains · {readinessMetrics.compositeScore ?? "--"}/100
            </span>
          </div>

          <Link
            href="/onboarding"
            className="text-xs font-mono text-[#766E65] hover:text-[#211A16] transition-colors flex items-center gap-1"
          >
            <span>View all</span>
            <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
          </Link>
        </div>

        {/* Competency Rows Surface */}
        <div className="bg-[#FAF9F5] border border-[#E2DDD3] rounded-xl px-5 sm:px-6 divide-y divide-[#E2DDD3]/60">
          {skillGaps.map((item) => (
            <CompetencyRow
              key={item.index}
              index={item.index}
              name={item.name}
              description={item.description}
              score={item.score}
              trend={item.trend}
              trendDirection={item.trendDirection}
            />
          ))}
        </div>
      </div>

      {/* Session History & Replay Section */}
      <div id="history" className="space-y-3 pt-1">
        <div className="flex items-center justify-between">
          <div className="flex items-baseline gap-2">
            <h2 className="text-base font-medium text-[#211A16] tracking-tight">
              Session history &amp; replay
            </h2>
            <span className="text-xs font-mono tabular-nums text-[#766E65]">
              {sessions.length} recorded
            </span>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/history"
              className="text-xs font-mono text-[#766E65] hover:text-[#211A16] transition-colors flex items-center gap-1"
            >
              <span>Progress &amp; history</span>
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
            </Link>
            <span className="text-[#D8D2C5] hidden sm:inline">·</span>
            <Link
              href="/interview/setup"
              className="hidden sm:flex text-xs font-mono text-[#766E65] hover:text-[#211A16] transition-colors items-center gap-1"
            >
              <span>New practice</span>
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
            </Link>
          </div>
        </div>

        {sessions.length === 0 ? (
          <div className="bg-[#FAF9F5] border border-[#E2DDD3] rounded-xl p-6 text-center space-y-3">
            <p className="text-xs text-[#5C544C]">
              No interview sessions recorded yet. Start your first adaptive round to unlock turn replay audits.
            </p>
            <Link href="/interview/setup" className="inline-block">
              <Button variant="outline" size="sm">
                Start practice session
              </Button>
            </Link>
          </div>
        ) : (
          <div className="bg-[#FAF9F5] border border-[#E2DDD3] rounded-xl divide-y divide-[#E2DDD3]/60">
            {sessions.map((s, idx) => {
              const isCompleted = s.status === "COMPLETED";
              const score = s.overallScore != null ? Math.round(s.overallScore) : null;
              const dateStr = s.endedAt || s.createdAt;
              const formattedDate = dateStr
                ? new Date(dateStr).toLocaleDateString("en-US", {
                    month: "short",
                    day: "2-digit",
                    year: "numeric",
                  })
                : "Recent";

              return (
                <div
                  key={s.id || idx}
                  className="p-4 sm:px-6 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[#FFFFFF]/70 transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <span className="w-8 h-8 rounded-lg bg-[#ECE7DD] text-[#211A16] font-mono text-xs font-semibold flex items-center justify-center shrink-0">
                      {(idx + 1).toString().padStart(2, "0")}
                    </span>

                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="text-xs sm:text-sm font-semibold text-[#211A16]">
                          {s.interviewType || "Technical"} Simulation
                        </span>
                        <Badge
                          variant={isCompleted ? "espresso" : "neutral"}
                          size="xs"
                        >
                          {s.status}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-2 text-[10.5px] font-mono text-[#968E85]">
                        <span>{formattedDate}</span>
                        <span>•</span>
                        <span>{s.difficulty || "MEDIUM"} Difficulty</span>
                        <span>•</span>
                        <span>{s.questionCount || 5} Questions</span>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-4 self-end sm:self-center shrink-0">
                    {score != null ? (
                      <div className="text-right">
                        <span className="text-xs font-mono font-medium tabular-nums text-[#211A16]">
                          {score}/100
                        </span>
                        <span className="block text-[11px] font-mono text-[#766E65]">
                          Readiness
                        </span>
                      </div>
                    ) : null}

                    <Link href={`/interview/${s.id}`}>
                      <Button
                        variant={isCompleted ? "primary" : "secondary"}
                        size="sm"
                        rightIcon={ArrowRight}
                      >
                        {isCompleted ? "Inspect replay" : "Resume"}
                      </Button>
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Secondary Deep Intelligence & Specs Section */}
      <div className="pt-5 border-t border-[#E2DDD3]">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={() => setIsDeepSectionOpen(!isDeepSectionOpen)}
            className="flex items-center gap-2 text-xs font-mono text-[#5C544C] hover:text-[#211A16] transition-colors cursor-pointer"
          >
            <span>Candidate intelligence &amp; blueprint</span>
            {isDeepSectionOpen ? (
              <ChevronUp className="w-3.5 h-3.5" strokeWidth={1.5} />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" strokeWidth={1.5} />
            )}
          </button>

          <Link
            href="/onboarding"
            className="text-xs font-mono text-[#766E65] hover:text-[#211A16] flex items-center gap-1.5 transition-colors"
          >
            <Settings className="w-3.5 h-3.5" strokeWidth={1.5} />
            <span>Configure profile</span>
          </Link>
        </div>

        {isDeepSectionOpen && (
          <div className="mt-4 space-y-6">
            {/* Sub Tabs */}
            <div className="flex items-center gap-1.5 bg-[#FAF9F5] border border-[#E2DDD3] p-1 rounded-lg overflow-x-auto no-scrollbar w-fit">
              <button
                type="button"
                onClick={() => setActiveDeepTab("plan")}
                className={`text-xs px-3.5 py-1.5 rounded-md transition-colors shrink-0 ${
                  activeDeepTab === "plan"
                    ? "bg-[#211A16] text-[#F7F5F0] font-semibold"
                    : "text-[#6B635B] hover:text-[#211A16] hover:bg-[#EFECE4]"
                }`}
              >
                RAG Interview Blueprint
              </button>
              <button
                type="button"
                onClick={() => setActiveDeepTab("radar")}
                className={`text-xs px-3.5 py-1.5 rounded-md transition-colors shrink-0 ${
                  activeDeepTab === "radar"
                    ? "bg-[#211A16] text-[#F7F5F0] font-semibold"
                    : "text-[#6B635B] hover:text-[#211A16] hover:bg-[#EFECE4]"
                }`}
              >
                Job Specification Radar
              </button>
              <button
                type="button"
                onClick={() => setActiveDeepTab("resume")}
                className={`text-xs px-3.5 py-1.5 rounded-md transition-colors shrink-0 ${
                  activeDeepTab === "resume"
                    ? "bg-[#211A16] text-[#F7F5F0] font-semibold"
                    : "text-[#6B635B] hover:text-[#211A16] hover:bg-[#EFECE4]"
                }`}
              >
                Parsed Resume Graph
              </button>
            </div>

            {planError && (
              <div className="p-3.5 bg-[#F9ECEC] border border-[#ECC8C8] text-[#9B2C2C] text-xs font-mono rounded-lg flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {planError}
              </div>
            )}

            {/* Tab 1: RAG Interview Plan */}
            {activeDeepTab === "plan" && (
              <div>
                {interviewPlan ? (
                  <InterviewPlanViewer
                    plan={interviewPlan}
                    onRegenerate={handleGeneratePlan}
                    isGenerating={isGeneratingPlan}
                  />
                ) : (
                  <div className="bg-[#FAF9F5] border border-[#E2DDD3] rounded-xl p-8 text-center space-y-4">
                    <div className="w-10 h-10 rounded-lg bg-[#EFECE4] text-[#211A16] flex items-center justify-center mx-auto">
                      <FileText className="w-5 h-5 text-[#5C544C]" strokeWidth={1.5} />
                    </div>
                    <div className="space-y-1 max-w-md mx-auto">
                      <h3 className="text-sm font-medium text-[#211A16]">
                        Synthesize interview blueprint
                      </h3>
                      <p className="text-xs text-[#5C544C] leading-relaxed">
                        Generate a 5–8 question rubric synthesized from your candidate background, target role, and identified skill gaps.
                      </p>
                    </div>
                    <Button
                      variant="primary"
                      onClick={handleGeneratePlan}
                      isLoading={isGeneratingPlan}
                    >
                      Generate interview blueprint
                    </Button>
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: Job Specification Radar */}
            {activeDeepTab === "radar" && targetRole?.jdAnalysis && (
              <JdAnalysisViewer
                data={targetRole.jdAnalysis}
                skillGap={targetRole.jdAnalysis.skillGap}
                sourceName={targetRole.jdAnalysis.fileName || "Job Specification"}
              />
            )}

            {/* Tab 3: Resume Graph */}
            {activeDeepTab === "resume" && profile?.resumeAnalysis && (
              <ResumeAnalysisViewer
                data={profile.resumeAnalysis}
                sourceName={profile.resumeAnalysis.fileName || "Candidate Resume"}
              />
            )}
          </div>
        )}
      </div>
    </PageContainer>
  );
}
