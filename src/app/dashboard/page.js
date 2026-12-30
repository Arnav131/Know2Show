"use client";

import React, { useEffect, useState, useMemo } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { curveLinear } from "d3-shape";
import {
  Loader2,
  AlertCircle,
  ArrowRight,
  Settings,
  ChevronDown,
  ChevronUp,
  FileText,
  Gauge,
  Code2,
  MessageSquare,
  CheckCircle2,
  Play,
} from "lucide-react";
import { PageContainer, useWorkspace } from "@/components/layout";
import {
  Button,
  AiInsightBlock,
  CompetencyRow,
  Badge,
} from "@/components/ui";
import { Grid } from "@/components/charts/grid";
import { Line } from "@/components/charts/line";
import { LineChart } from "@/components/charts/line-chart";
import { ChartTooltip } from "@/components/charts/tooltip/chart-tooltip";
import { XAxis } from "@/components/charts/x-axis";
import ResumeAnalysisViewer from "@/components/resume/ResumeAnalysisViewer";
import JdAnalysisViewer from "@/components/jd/JdAnalysisViewer";
import InterviewPlanViewer from "@/components/interview/InterviewPlanViewer";

const CHART_MARGIN = { top: 28, right: 20, bottom: 28, left: 20 };

function CompetencyDonut({ compositeScore, items }) {
  const radius = 52;
  const strokeWidth = 14;
  const circumference = 2 * Math.PI * radius;
  const total = items.reduce((sum, item) => sum + Math.max(0, item.value || 0), 0);

  let cumulativeOffset = 0;

  return (
    <div className="flex flex-col items-center gap-5">
      <div className="relative w-36 h-36 flex items-center justify-center">
        <svg className="w-36 h-36 -rotate-90" viewBox="0 0 140 140" aria-label="Competency breakdown">
          <circle
            cx="70"
            cy="70"
            r={radius}
            fill="none"
            stroke="#EFECE4"
            strokeWidth={strokeWidth}
          />
          {total > 0 &&
            items.map((item) => {
              const fraction = Math.max(0, item.value || 0) / total;
              const dashLength = fraction * circumference;
              const dashOffset = -cumulativeOffset;
              cumulativeOffset += dashLength;
              return (
                <circle
                  key={item.label}
                  cx="70"
                  cy="70"
                  r={radius}
                  fill="none"
                  stroke={item.color}
                  strokeWidth={strokeWidth}
                  strokeDasharray={`${dashLength} ${circumference}`}
                  strokeDashoffset={dashOffset}
                />
              );
            })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
          <span className="text-2xl font-mono font-medium tabular-nums text-[#211A16] leading-none">
            {compositeScore ?? "--"}
          </span>
          <span className="text-[11px] font-mono text-[#766E65] mt-1">
            /100
          </span>
        </div>
      </div>

      <div className="w-full space-y-2">
        {items.map((item) => (
          <div
            key={item.label}
            className="flex items-center justify-between text-xs"
          >
            <div className="flex items-center gap-2">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: item.color }}
              />
              <span className="text-[#5C544C]">{item.label}</span>
            </div>
            <span className="font-mono font-medium tabular-nums text-[#211A16]">
              {item.value > 0 ? `${item.value}%` : "--"}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function DashboardPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const { searchQuery, setTargetRoleSummary } = useWorkspace();

  const [profile, setProfile] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [planError, setPlanError] = useState("");

  const [activeDeepTab, setActiveDeepTab] = useState("plan");
  const [isDeepSectionOpen, setIsDeepSectionOpen] = useState(false);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/api/auth/signin");
      return;
    }

    if (status === "authenticated") {
      Promise.all([
        fetch("/api/profile").then((res) => res.json()),
        fetch("/api/interview/session")
          .then((res) => res.json())
          .catch(() => ({ sessions: [] })),
      ])
        .then(([profileData, sessionData]) => {
          if (profileData.success && profileData.profile) {
            setProfile(profileData.profile);
            setTargetRoleSummary(profileData.profile.targetRole || null);
          } else {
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
  }, [status, router, setTargetRoleSummary]);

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
        setPlanError(
          data.error || "Failed to generate interview plan. Please try again."
        );
      }
    } catch (err) {
      console.error("Plan generation error:", err);
      setPlanError("Network error while generating interview plan.");
    } finally {
      setIsGeneratingPlan(false);
    }
  };

  const completedSessions = useMemo(
    () =>
      sessions.filter(
        (s) => s.status === "COMPLETED" && s.overallScore != null
      ),
    [sessions]
  );

  const readinessMetrics = useMemo(() => {
    let compositeScore = null;
    if (completedSessions.length > 0) {
      const sum = completedSessions.reduce(
        (acc, curr) => acc + (curr.overallScore || 0),
        0
      );
      compositeScore = Math.round(sum / completedSessions.length);
    } else if (profile?.targetRole?.jdAnalysis?.skillGap?.matchPercentage) {
      compositeScore = Math.round(
        profile.targetRole.jdAnalysis.skillGap.matchPercentage
      );
    }

    const base = compositeScore ?? 0;
    const behavioralScore =
      completedSessions.length > 0 ? Math.min(100, Math.round(base * 0.98)) : 0;
    const technicalScore =
      completedSessions.length > 0 ? Math.min(100, Math.round(base * 1.12)) : 0;
    const presenceScore =
      completedSessions.length > 0 ? Math.min(100, Math.round(base * 0.88)) : 0;
    const impactScore =
      completedSessions.length > 0 ? Math.min(100, Math.round(base * 1.04)) : 0;

    return {
      compositeScore,
      behavioral: behavioralScore,
      technical: technicalScore,
      presence: presenceScore,
      impact: impactScore,
      completedSessionsCount: completedSessions.length,
      latestScore:
        completedSessions.length > 0
          ? Math.round(completedSessions[0].overallScore)
          : null,
    };
  }, [completedSessions, profile]);

  const chartData = useMemo(() => {
    return [...completedSessions]
      .reverse()
      .flatMap((s, index) => {
        const rawDate = s.endedAt || s.createdAt;
        const date = rawDate == null ? null : new Date(rawDate);
        const score = Number(s.overallScore);
        if (!date || !Number.isFinite(date.getTime()) || !Number.isFinite(score)) {
          return [];
        }
        return [
          {
            date,
            value: Math.min(100, Math.max(0, Math.round(score))),
            round: index + 1,
            session: s,
          },
        ];
      })
      .sort((a, b) => a.date.getTime() - b.date.getTime());
  }, [completedSessions]);

  const aiInsight = useMemo(() => {
    const completedWithFeedback = sessions.find(
      (s) => s.feedbackSummary && s.status === "COMPLETED"
    );

    const context =
      readinessMetrics.completedSessionsCount > 0
        ? `Last ${readinessMetrics.completedSessionsCount} session${
            readinessMetrics.completedSessionsCount > 1 ? "s" : ""
          }`
        : "Baseline calibration";

    let text =
      "Complete your first practice round to receive turn-by-turn STAR structure and technical depth diagnostics.";

    if (completedWithFeedback?.feedbackSummary?.overallFeedback) {
      text = completedWithFeedback.feedbackSummary.overallFeedback;
    } else if (
      profile?.targetRole?.jdAnalysis?.skillGap?.recommendedFocusAreas?.length
    ) {
      text = `Your target role prioritizes ${profile.targetRole.jdAnalysis.skillGap.recommendedFocusAreas
        .slice(0, 2)
        .join(
          " and "
        )}. Synthesize quantified technical achievements to strengthen demonstrated impact.`;
    }

    return { context, text };
  }, [sessions, profile, readinessMetrics]);

  const skillGaps = useMemo(() => {
    const customTopics = profile?.targetRole?.focusTopics || [];
    const missingSkills =
      profile?.targetRole?.jdAnalysis?.skillGap?.missingCriticalSkills || [];

    return [
      {
        index: "01",
        name: customTopics[0] || "Behavioral Framing",
        description: "STAR structure consistency under pressure",
        score: readinessMetrics.behavioral,
        trend: "Improving",
        trendDirection: "up",
      },
      {
        index: "02",
        name: customTopics[1] || "Technical Depth",
        description: "Distributed systems trade-offs & failure handling",
        score: readinessMetrics.technical,
        trend: "Improving",
        trendDirection: "up",
      },
      {
        index: "03",
        name: missingSkills[0] || customTopics[2] || "Executive Presence",
        description: "Pacing, composure, and deliberate answer framing",
        score: readinessMetrics.presence,
        trend: "Attention",
        trendDirection: "neutral",
      },
      {
        index: "04",
        name: customTopics[3] || "Impact Articulation",
        description: "Quantified outcomes and measurable business metrics",
        score: readinessMetrics.impact,
        trend: "Improving",
        trendDirection: "up",
      },
    ];
  }, [profile, readinessMetrics]);

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredSkillGaps = useMemo(() => {
    if (!normalizedQuery) return skillGaps;
    return skillGaps.filter(
      (item) =>
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.description.toLowerCase().includes(normalizedQuery)
    );
  }, [skillGaps, normalizedQuery]);

  const filteredSessions = useMemo(() => {
    if (!normalizedQuery) return sessions;
    return sessions.filter((s) => {
      const hay = `${s.interviewType || ""} ${s.difficulty || ""} ${
        s.status || ""
      }`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [sessions, normalizedQuery]);

  if (status === "loading" || loading) {
    return (
      <PageContainer size="wide">
        <div className="py-24 flex flex-col items-center justify-center text-[#5C544C] space-y-3">
          <Loader2 className="w-7 h-7 animate-spin text-[#211A16]" strokeWidth={1.5} />
          <p className="text-xs font-mono text-[#766E65]">
            Loading candidate workspace...
          </p>
        </div>
      </PageContainer>
    );
  }

  const targetRole = profile?.targetRole;
  const interviewPlan = targetRole?.interviewPlan;
  const focusTopicsCount = targetRole?.focusTopics?.length || 3;

  const donutItems = [
    { label: "Technical", value: readinessMetrics.technical, color: "#211A16" },
    { label: "Behavioral", value: readinessMetrics.behavioral, color: "#A64B2A" },
    { label: "Impact", value: readinessMetrics.impact, color: "#5C544C" },
    { label: "Presence", value: readinessMetrics.presence, color: "#D8D2C5" },
  ];

  const compositeVal = readinessMetrics.compositeScore ?? 0;
  const donutCircumference = 251.2;
  const donutOffset =
    donutCircumference - (Math.min(100, Math.max(0, compositeVal)) / 100) * donutCircumference;

  const competencyBars = [
    { label: "Technical depth", value: readinessMetrics.technical || 0, isFocus: (readinessMetrics.technical || 0) < 75 },
    { label: "Behavioral framing", value: readinessMetrics.behavioral || 0, isFocus: (readinessMetrics.behavioral || 0) < 75 },
    { label: "Impact articulation", value: readinessMetrics.impact || 0, isFocus: (readinessMetrics.impact || 0) < 75 },
    { label: "Executive presence", value: readinessMetrics.presence || 0, isFocus: (readinessMetrics.presence || 0) < 75 },
  ];

  const peakScore =
    chartData.length > 0
      ? Math.max(...chartData.map((d) => d.value || 0))
      : readinessMetrics.compositeScore ?? null;

  return (
    <div className="p-6 md:p-8 flex flex-col gap-6 pb-16">
      {error && (
        <div className="p-3.5 bg-[#F9ECEC] border border-[#ECC8C8] text-[#9B2C2C] text-xs font-mono rounded-xl flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" strokeWidth={1.5} />
          <span>{error}</span>
        </div>
      )}

      {/* Section 1: Asymmetric Top Bento Grid (7-col Readiness Overview + 5-col Recommended Next) */}
      <section
        aria-label="Readiness overview and next session"
        className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch"
      >
        {/* Left 7 Cols: Readiness Overview (Composite Score Donut + Competency Breakdown) */}
        <div className="xl:col-span-7 rounded-xl bg-[#FAF9F5] border border-[#E2DDD3] p-6 flex flex-col justify-between gap-6 transition-all duration-200 hover:border-[#211A16]/25">
          <div className="flex flex-col sm:flex-row sm:items-center gap-6 border-b border-[#EDE8DF] pb-5">
            {/* Composite Score Donut Chart */}
            <div className="relative w-28 h-28 shrink-0 flex items-center justify-center">
              <svg
                viewBox="0 0 100 100"
                className="w-full h-full -rotate-90"
                aria-label={`Composite readiness score ${readinessMetrics.compositeScore ?? 0} out of 100`}
              >
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  fill="none"
                  stroke="#EFECE4"
                  strokeWidth="10"
                />
                <circle
                  cx="50"
                  cy="50"
                  r="40"
                  fill="none"
                  stroke="#A64B2A"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={donutCircumference}
                  strokeDashoffset={donutOffset}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="font-studio-display text-[34px] font-semibold text-[#211A16] tabular-nums leading-none">
                  {readinessMetrics.compositeScore ?? "--"}
                </span>
                <span className="font-mono text-[11px] text-[#5C544C]">
                  / 100
                </span>
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="font-mono text-xs text-[#A64B2A] uppercase">
                Composite Readiness
              </span>
              <h2 className="font-studio-display text-[24px] font-semibold leading-snug text-[#211A16] text-balance">
                {targetRole?.roleTitle || "Calibrated Interview Readiness"}
              </h2>
              <p className="text-[13px] text-[#5C544C] text-pretty">
                {readinessMetrics.completedSessionsCount > 0
                  ? `Across ${readinessMetrics.completedSessionsCount} completed round${
                      readinessMetrics.completedSessionsCount === 1 ? "" : "s"
                    } · ${targetRole?.companyType || "TECH"} tier (${focusTopicsCount} focus areas).`
                  : "Calibrated from your JD skill-gap baseline. Complete a live round to update scores."}
              </p>
            </div>
          </div>

          {/* Competency Breakdown Rows */}
          <div className="flex flex-col gap-3.5">
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-[#211A16]">
                Competency Breakdown
              </span>
              <span className="font-mono text-xs text-[#5C544C]">
                Target bar: 75%
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-3.5">
              {competencyBars.map((bar) => (
                <div key={bar.label} className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="text-[#211A16]">{bar.label}</span>
                    <span
                      className={`font-mono text-xs tabular-nums ${
                        bar.isFocus && bar.value > 0
                          ? "text-[#A64B2A]"
                          : "text-[#211A16]"
                      }`}
                    >
                      {bar.value > 0
                        ? `${bar.value}%${bar.isFocus ? " · Focus" : ""}`
                        : "--"}
                    </span>
                  </div>
                  <div className="w-full h-2 rounded-full bg-[#EFECE4] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        bar.isFocus ? "bg-[#A64B2A]" : "bg-[#211A16]"
                      }`}
                      style={{ width: `${Math.min(100, Math.max(0, bar.value))}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right 5 Cols: Elevated "Recommended Next" Interview Plan Card */}
        <div className="xl:col-span-5 rounded-xl bg-[#211A16] text-[#F7F5F0] p-6 flex flex-col justify-between gap-6 transition-all duration-200 hover:shadow-sm">
          <div className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="rounded-full bg-[#A64B2A] text-[#FFFFFF] px-2.5 py-0.5 font-mono text-[11px] uppercase">
                Recommended Next
              </span>
              <span className="font-mono text-xs text-[#EFECE4]">
                30 min · {targetRole?.difficulty || "MEDIUM"}
              </span>
            </div>
            <h2 className="font-studio-display text-[24px] font-semibold leading-snug text-[#F7F5F0] text-balance">
              {targetRole?.focusTopics?.[0]
                ? `${targetRole.focusTopics[0]} & Adaptive Probing`
                : `${targetRole?.roleTitle || "Technical"} Deep-Dive`}
            </h2>
            <p className="text-[13px] leading-relaxed text-[#EFECE4]/90 text-pretty">
              Calibrated for {targetRole?.companyType || "FAANG"} expectations
              with live follow-up probing and turn-by-turn rubric replay.
            </p>
          </div>

          <div className="flex flex-col gap-3 border-t border-white/10 pt-5">
            <div className="flex items-center justify-between font-mono text-xs text-[#EFECE4]/80">
              <span>{targetRole?.companyType || "TECH"} BAR · LIVE VOICE</span>
              <span>{readinessMetrics.completedSessionsCount} LOGGED</span>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                href="/interview/setup"
                className="flex-1 rounded-lg bg-[#A64B2A] text-[#FFFFFF] px-5 py-2.5 text-[14px] font-medium hover:bg-[#8C3D21] transition-colors inline-flex items-center justify-center gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A64B2A]"
              >
                <Play className="w-4 h-4 fill-current" strokeWidth={1.5} />
                <span>Start Interview</span>
              </Link>
              <Link
                href="/onboarding"
                className="rounded-lg bg-[#352B25] border border-white/10 text-[#F7F5F0] px-4 py-2.5 text-[13px] font-medium hover:bg-[#211A16] transition-colors"
              >
                Adjust Plan
              </Link>
            </div>
          </div>
        </div>
      </section>

      {/* Section 2: Performance Trend Line Chart */}
      <section
        aria-label="Performance trend"
        className="rounded-xl bg-[#FAF9F5] border border-[#E2DDD3] p-6 flex flex-col gap-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <h2 className="text-[16px] font-semibold text-[#211A16]">
              Performance Trend
            </h2>
            <span className="text-[13px] text-[#5C544C]">
              Session-by-session composite score trajectory
            </span>
          </div>
          <Link
            href="/history"
            className="rounded-lg bg-[#FFFFFF] border border-[#E2DDD3] px-3 py-1.5 font-mono text-xs text-[#211A16] hover:bg-[#EFECE4] transition-colors inline-flex items-center gap-1.5"
          >
            <span>Full history</span>
            <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
          </Link>
        </div>

        {chartData.length > 1 ? (
          <div className="w-full bg-[#FFFFFF] border border-[#EDE8DF] rounded-xl p-3 sm:p-4">
            <LineChart
              data={chartData}
              margin={CHART_MARGIN}
              aspectRatio="2.8 / 1"
            >
              <Grid
                horizontal
                vertical={false}
                stroke="#E2DDD3"
                strokeDasharray="4,4"
              />
              <Line
                dataKey="value"
                stroke="#211A16"
                strokeWidth={2.5}
                curve={curveLinear}
                fadeEdges={false}
                showMarkers
                markers={{
                  fill: "#FFFFFF",
                  stroke: "#A64B2A",
                }}
              />
              <XAxis />
              <ChartTooltip
                showDatePill
                showCrosshair
                showDots
                rows={(point) => [
                  {
                    color: "#A64B2A",
                    label: "Round",
                    value: `Round ${point.round}`,
                  },
                  {
                    color: "#211A16",
                    label: "Readiness",
                    value: `${point.value}/100`,
                  },
                ]}
              />
            </LineChart>
          </div>
        ) : (
          <div className="min-h-[180px] bg-[#FFFFFF] border border-[#EDE8DF] rounded-xl p-6 flex flex-col items-center justify-center text-center space-y-3">
            <p className="text-sm font-medium text-[#211A16]">
              {chartData.length === 1
                ? `1 round completed (${chartData[0].value}/100)`
                : "No completed rounds charted yet"}
            </p>
            <p className="text-xs text-[#5C544C] max-w-md">
              Complete at least 2 scored interview rounds to plot your longitudinal readiness trend.
            </p>
            <Link href="/interview/setup">
              <Button variant="primary" size="sm" rightIcon={ArrowRight}>
                Run practice round
              </Button>
            </Link>
          </div>
        )}

        <div className="grid grid-cols-3 gap-4 border-t border-[#EDE8DF] pt-4 font-mono text-xs">
          <div className="flex flex-col gap-0.5">
            <span className="text-[#5C544C]">PEAK SCORE</span>
            <span className="text-[#211A16] tabular-nums">
              {peakScore != null ? `${peakScore} / 100` : "--"}
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-[#5C544C]">COMPLETED</span>
            <span className="text-[#2A6A4E] tabular-nums">
              {readinessMetrics.completedSessionsCount} / {sessions.length} rounds
            </span>
          </div>
          <div className="flex flex-col gap-0.5">
            <span className="text-[#5C544C]">LATEST SCORE</span>
            <span className="text-[#211A16] tabular-nums">
              {readinessMetrics.latestScore != null
                ? `${readinessMetrics.latestScore} / 100`
                : "--"}
            </span>
          </div>
        </div>
      </section>

      {/* Section 3: AI Insight Diagnosis */}
      <AiInsightBlock title="Diagnosis" context={aiInsight.context}>
        {aiInsight.text}
      </AiInsightBlock>

      {/* Row 3: Bottom Operational Split (Skill Gaps List + Recent Sessions Table) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left 5 Cols: Skill Gaps */}
        <div className="lg:col-span-5 bg-[#FFFFFF] border border-[#E2DDD3] rounded-xl p-5 sm:p-6 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-medium text-[#211A16]">
              Skill gaps
            </h2>
            <Link
              href="/onboarding"
              className="text-xs font-mono text-[#766E65] hover:text-[#211A16] flex items-center gap-1 transition-colors"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
            </Link>
          </div>

          <div className="divide-y divide-[#E2DDD3]/60">
            {filteredSkillGaps.length > 0 ? (
              filteredSkillGaps.map((item) => (
                <CompetencyRow
                  key={item.index}
                  index={item.index}
                  name={item.name}
                  description={item.description}
                  score={item.score}
                  trend={item.trend}
                  trendDirection={item.trendDirection}
                />
              ))
            ) : (
              <p className="py-6 text-xs text-[#766E65] text-center">
                No skill gaps match &ldquo;{searchQuery}&rdquo;.
              </p>
            )}
          </div>
        </div>

        {/* Right 7 Cols: Recent Sessions Table */}
        <div className="lg:col-span-7 bg-[#FFFFFF] border border-[#E2DDD3] rounded-xl p-5 sm:p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-baseline gap-2">
              <h2 className="text-base font-medium text-[#211A16]">
                Recent sessions
              </h2>
              <span className="text-xs font-mono tabular-nums text-[#766E65]">
                {filteredSessions.length} shown
              </span>
            </div>
            <Link
              href="/history"
              className="text-xs font-mono text-[#766E65] hover:text-[#211A16] flex items-center gap-1 transition-colors"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
            </Link>
          </div>

          {filteredSessions.length === 0 ? (
            <div className="bg-[#FAF9F5] border border-[#E2DDD3] rounded-xl p-6 text-center space-y-3">
              <p className="text-xs text-[#5C544C]">
                {normalizedQuery
                  ? `No sessions match "${searchQuery}".`
                  : "No interview sessions recorded yet. Start your first adaptive round to unlock turn replay."}
              </p>
              {!normalizedQuery && (
                <Link href="/interview/setup" className="inline-block">
                  <Button variant="primary" size="sm">
                    Start practice session
                  </Button>
                </Link>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2DDD3] text-xs font-mono text-[#766E65]">
                    <th className="py-2.5 pr-3 font-medium">Session</th>
                    <th className="py-2.5 px-3 font-medium">Date</th>
                    <th className="py-2.5 px-3 font-medium">Score</th>
                    <th className="py-2.5 px-3 font-medium">Status</th>
                    <th className="py-2.5 pl-3 text-right font-medium">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2DDD3]/60 text-xs">
                  {filteredSessions.slice(0, 6).map((s, idx) => {
                    const isCompleted = s.status === "COMPLETED";
                    const score =
                      s.overallScore != null ? Math.round(s.overallScore) : null;
                    const dateStr = s.endedAt || s.createdAt;
                    const formattedDate = dateStr
                      ? new Date(dateStr).toLocaleDateString("en-US", {
                          month: "short",
                          day: "2-digit",
                        })
                      : "Recent";

                    return (
                      <tr
                        key={s.id || idx}
                        className="hover:bg-[#FAF9F5] transition-colors"
                      >
                        <td className="py-3 pr-3">
                          <p className="font-medium text-[#211A16]">
                            {s.interviewType || "Mixed"} round
                          </p>
                          <p className="text-[11px] font-mono text-[#766E65]">
                            {s.difficulty || "MEDIUM"} · {s.questionCount || 5} Qs
                          </p>
                        </td>
                        <td className="py-3 px-3 font-mono text-[#5C544C] whitespace-nowrap">
                          {formattedDate}
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums font-medium text-[#211A16]">
                          {score != null ? `${score}/100` : "—"}
                        </td>
                        <td className="py-3 px-3">
                          <Badge
                            variant={isCompleted ? "success" : "neutral"}
                            size="xs"
                          >
                            {isCompleted ? "Completed" : "In progress"}
                          </Badge>
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <Link
                            href={`/interview/${s.id}`}
                            className="inline-flex items-center gap-1 font-mono text-xs font-medium text-[#211A16] hover:text-[#A64B2A] transition-colors"
                          >
                            <span>{isCompleted ? "Replay" : "Resume"}</span>
                            <ArrowRight className="w-3 h-3" strokeWidth={1.5} />
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Collapsible Candidate Intelligence & Blueprint */}
      <div className="pt-4 border-t border-[#E2DDD3]">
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
          <div className="mt-4 space-y-5">
            <div className="flex items-center gap-1.5 bg-[#FFFFFF] border border-[#E2DDD3] p-1 rounded-lg overflow-x-auto no-scrollbar w-fit">
              <button
                type="button"
                onClick={() => setActiveDeepTab("plan")}
                className={`text-xs px-3.5 py-1.5 rounded-md transition-colors shrink-0 ${
                  activeDeepTab === "plan"
                    ? "bg-[#211A16] text-[#F7F5F0] font-medium"
                    : "text-[#5C544C] hover:text-[#211A16] hover:bg-[#EFECE4]"
                }`}
              >
                Interview blueprint
              </button>
              <button
                type="button"
                onClick={() => setActiveDeepTab("radar")}
                className={`text-xs px-3.5 py-1.5 rounded-md transition-colors shrink-0 ${
                  activeDeepTab === "radar"
                    ? "bg-[#211A16] text-[#F7F5F0] font-medium"
                    : "text-[#5C544C] hover:text-[#211A16] hover:bg-[#EFECE4]"
                }`}
              >
                Job specification radar
              </button>
              <button
                type="button"
                onClick={() => setActiveDeepTab("resume")}
                className={`text-xs px-3.5 py-1.5 rounded-md transition-colors shrink-0 ${
                  activeDeepTab === "resume"
                    ? "bg-[#211A16] text-[#F7F5F0] font-medium"
                    : "text-[#5C544C] hover:text-[#211A16] hover:bg-[#EFECE4]"
                }`}
              >
                Parsed resume graph
              </button>
            </div>

            {planError && (
              <div className="p-3.5 bg-[#F9ECEC] border border-[#ECC8C8] text-[#9B2C2C] text-xs font-mono rounded-lg flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                {planError}
              </div>
            )}

            {activeDeepTab === "plan" && (
              <div>
                {interviewPlan ? (
                  <InterviewPlanViewer
                    plan={interviewPlan}
                    onRegenerate={handleGeneratePlan}
                    isGenerating={isGeneratingPlan}
                  />
                ) : (
                  <div className="bg-[#FFFFFF] border border-[#E2DDD3] rounded-xl p-8 text-center space-y-4">
                    <div className="w-10 h-10 rounded-lg bg-[#EFECE4] text-[#211A16] flex items-center justify-center mx-auto">
                      <FileText className="w-5 h-5 text-[#5C544C]" strokeWidth={1.5} />
                    </div>
                    <div className="space-y-1 max-w-md mx-auto">
                      <h3 className="text-sm font-medium text-[#211A16]">
                        Synthesize interview blueprint
                      </h3>
                      <p className="text-xs text-[#5C544C] leading-relaxed">
                        Generate a 6-question rubric synthesized from your candidate background, target role, and identified skill gaps.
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

            {activeDeepTab === "radar" && targetRole?.jdAnalysis && (
              <JdAnalysisViewer
                data={targetRole.jdAnalysis}
                skillGap={targetRole.jdAnalysis.skillGap}
                sourceName={targetRole.jdAnalysis.fileName || "Job Specification"}
              />
            )}

            {activeDeepTab === "resume" && profile?.resumeAnalysis && (
              <ResumeAnalysisViewer
                data={profile.resumeAnalysis}
                sourceName={profile.resumeAnalysis.fileName || "Candidate Resume"}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
