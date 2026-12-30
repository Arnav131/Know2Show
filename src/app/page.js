"use client";

import React from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import {
  Mic,
  PlayCircle,
  SlidersHorizontal,
  AudioWaveform,
  CheckCircle2,
} from "lucide-react";

export default function HomePage() {
  const { data: session } = useSession();

  const primaryCtaHref = session ? "/dashboard" : "/interview/setup";

  return (
    <div className="w-full bg-[#F7F5F0] text-[#211A16] font-editorial-body selection:bg-[#A64B2A] selection:text-[#FFFFFF]">
      {/* Asymmetric 12-Column Split Hero */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 lg:pt-16 lg:pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left 6 Columns: Left-Aligned Editorial Copy + CTAs + Key Metrics */}
          <div className="lg:col-span-6 flex flex-col items-start gap-6">
            <span className="anim-mono font-mono text-xs text-[#A64B2A] tracking-wide uppercase">
              Adaptive technical interview studio
            </span>

            <h1 className="anim-mono anim-m1 font-editorial-display text-[36px] sm:text-[48px] lg:text-[56px] font-bold leading-[1.07] tracking-[-1.2px] text-[#211A16] text-balance">
              Practice the interview. Replay every answer.
            </h1>

            <p className="anim-mono anim-m2 text-base sm:text-lg leading-relaxed text-[#5C544C] max-w-xl text-pretty">
              An uncompromising practice environment for Staff and Principal
              engineers. Defend your architecture under live probing, then
              dissect your full transcript against structured hiring rubrics.
            </p>

            <div className="anim-mono anim-m3 flex flex-wrap items-center gap-4 pt-1">
              <Link
                href={primaryCtaHref}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#211A16] text-[#F7F5F0] px-6 py-3 text-[14px] font-medium transition-colors duration-150 hover:bg-[#352B25] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#211A16] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F7F5F0]"
              >
                <Mic className="w-4 h-4" strokeWidth={1.6} />
                <span>{session ? "Open studio cockpit" : "Start Staff session"}</span>
              </Link>

              <Link
                href="#replay-audit"
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#FFFFFF] text-[#211A16] border border-[#E2DDD3] px-6 py-3 text-[14px] font-medium transition-colors duration-150 hover:bg-[#EFECE4] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#211A16] focus-visible:ring-offset-2 focus-visible:ring-offset-[#F7F5F0]"
              >
                <PlayCircle className="w-4 h-4" strokeWidth={1.6} />
                <span>Watch sample replay</span>
              </Link>
            </div>

            {/* Inline Telemetry Strip */}
            <div className="anim-mono anim-m3 w-full grid grid-cols-3 gap-4 pt-6 mt-2 border-t border-[#E2DDD3]">
              <div className="flex flex-col gap-1">
                <span className="font-mono text-[13px] font-medium text-[#211A16] tabular-nums">
                  45:00
                </span>
                <span className="text-[13px] text-[#766E65]">
                  Timed mock loop
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="font-mono text-[13px] font-medium text-[#211A16] tabular-nums">
                  L5 – L7
                </span>
                <span className="text-[13px] text-[#766E65]">
                  Rubric calibration
                </span>
              </div>
              <div className="flex flex-col gap-1">
                <span className="font-mono text-[13px] font-medium text-[#211A16] tabular-nums">
                  100%
                </span>
                <span className="text-[13px] text-[#766E65]">
                  Timestamped audit
                </span>
              </div>
            </div>
          </div>

          {/* Right 6 Columns: Live Virtual Interview Session Frame */}
          <div className="lg:col-span-6 anim-mono anim-m2">
            <div className="rounded-2xl bg-[#FFFFFF] border border-[#E2DDD3] p-5 md:p-6 flex flex-col gap-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="w-2 h-2 rounded-full bg-[#A64B2A]"
                    aria-hidden="true"
                  />
                  <span className="font-mono text-xs text-[#766E65] tabular-nums">
                    LIVE ROOM · SESSION #402
                  </span>
                </div>
                <span
                  role="status"
                  className="inline-flex items-center justify-center rounded-full bg-[#2A6A4E] text-[#FFFFFF] px-3 py-1 font-mono text-xs tabular-nums"
                >
                  Strong Hire · 93
                </span>
              </div>

              <div className="relative overflow-hidden rounded-xl border border-[#EDE8DF] bg-[#EFECE4]">
                <img
                  src="/images/editorial_virtual_interview.jpg"
                  alt="Software engineer speaking thoughtfully during a virtual technical interview at a warm oak desk"
                  className="w-full h-72 object-cover object-center"
                />
              </div>

              <div className="rounded-xl bg-[#FAF9F5] border border-[#EDE8DF] p-4 flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs text-[#A64B2A] tabular-nums">
                    31:10 · CONSENSUS PROBE
                  </span>
                  <span className="font-mono text-xs text-[#766E65] tabular-nums">
                    TURN 08
                  </span>
                </div>
                <p className="text-[15px] leading-relaxed text-[#211A16] text-pretty">
                  &ldquo;How do you prevent split-brain writes when a leader
                  lease expires under heavy garbage-collection pauses?&rdquo;
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works: Full-Width 3-Column Editorial Grid */}
      <section
        id="methodology"
        className="border-t border-[#E2DDD3] bg-[#FAF9F5] py-16 lg:py-20"
      >
        <div
          id="tracks"
          className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col gap-10"
        >
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="flex flex-col gap-2 max-w-2xl">
              <span className="font-mono text-xs text-[#A64B2A] uppercase">
                How it works
              </span>
              <h2 className="font-editorial-display text-[28px] md:text-[36px] font-semibold leading-[1.16] tracking-[-0.6px] text-[#211A16] text-balance">
                Rigorous calibration from first prompt to final score.
              </h2>
            </div>
            <span className="font-mono text-xs text-[#766E65] tabular-nums">
              3-PHASE STUDIO PROTOCOL
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <article className="rounded-xl bg-[#FFFFFF] border border-[#E2DDD3] p-6 flex flex-col justify-between gap-6">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs text-[#A64B2A] tabular-nums">
                    01 · BENCH
                  </span>
                  <SlidersHorizontal
                    className="w-5 h-5 text-[#766E65]"
                    strokeWidth={1.5}
                  />
                </div>
                <h3 className="text-[20px] font-semibold leading-snug text-[#211A16] text-balance">
                  Define scope &amp; seniority
                </h3>
                <p className="text-[15px] leading-relaxed text-[#5C544C] text-pretty">
                  Select L5, Staff, or Principal expectations so ambiguity,
                  scale constraints, and grading criteria match your target
                  loop.
                </p>
              </div>
              <div className="pt-4 border-t border-[#EDE8DF] flex items-center justify-between font-mono text-xs text-[#766E65]">
                <span>Role calibration</span>
                <span>~2 min setup</span>
              </div>
            </article>

            <article className="rounded-xl bg-[#FFFFFF] border border-[#E2DDD3] p-6 flex flex-col justify-between gap-6">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs text-[#A64B2A] tabular-nums">
                    02 · DEFEND
                  </span>
                  <AudioWaveform
                    className="w-5 h-5 text-[#766E65]"
                    strokeWidth={1.5}
                  />
                </div>
                <h3 className="text-[20px] font-semibold leading-snug text-[#211A16] text-balance">
                  Withstand live scrutiny
                </h3>
                <p className="text-[15px] leading-relaxed text-[#5C544C] text-pretty">
                  Respond to targeted follow-ups on fencing tokens, replication
                  lag, and tail latency inside a calm, distraction-free room.
                </p>
              </div>
              <div className="pt-4 border-t border-[#EDE8DF] flex items-center justify-between font-mono text-xs text-[#766E65]">
                <span>Adaptive interviewer</span>
                <span>45 min live</span>
              </div>
            </article>

            <article className="rounded-xl bg-[#FFFFFF] border border-[#E2DDD3] p-6 flex flex-col justify-between gap-6">
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between">
                  <span className="font-mono text-xs text-[#A64B2A] tabular-nums">
                    03 · AUDIT
                  </span>
                  <CheckCircle2
                    className="w-5 h-5 text-[#766E65]"
                    strokeWidth={1.5}
                  />
                </div>
                <h3 className="text-[20px] font-semibold leading-snug text-[#211A16] text-balance">
                  Inspect the graded record
                </h3>
                <p className="text-[15px] leading-relaxed text-[#5C544C] text-pretty">
                  Replay every turning point with synchronized audio, rubric
                  scores, and concrete phrasing improvements.
                </p>
              </div>
              <div className="pt-4 border-t border-[#EDE8DF] flex items-center justify-between font-mono text-xs text-[#766E65]">
                <span>Turn-by-turn replay</span>
                <span>Instant report</span>
              </div>
            </article>
          </div>
        </div>
      </section>

      {/* Wide Replay & Grading Matrix Breakdown */}
      <section
        id="replay-audit"
        className="border-t border-[#E2DDD3] bg-[#F7F5F0] py-16"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-5 flex flex-col gap-4">
            <span className="font-mono text-xs text-[#A64B2A] uppercase">
              POST-SESSION RUBRIC
            </span>
            <h2 className="font-editorial-display text-[28px] md:text-[36px] font-semibold leading-[1.16] tracking-[-0.6px] text-[#211A16] text-balance">
              See exactly where conviction rose or slipped.
            </h2>
            <p className="text-[15px] leading-relaxed text-[#5C544C] text-pretty">
              Every session produces a structured rubric breakdown tied directly
              to timestamps in your audio transcript.
            </p>
          </div>

          <div className="lg:col-span-7 rounded-2xl bg-[#FFFFFF] border border-[#E2DDD3] p-6 grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl bg-[#FAF9F5] border border-[#EDE8DF] flex flex-col gap-2">
              <span className="font-mono text-xs text-[#766E65]">
                CORRECTNESS
              </span>
              <span className="font-editorial-display text-[36px] font-semibold leading-none text-[#211A16] tabular-nums">
                95%
              </span>
              <span className="text-[13px] text-[#5C544C]">
                Fencing tokens &amp; monotonic leases
              </span>
            </div>
            <div className="p-4 rounded-xl bg-[#FAF9F5] border border-[#EDE8DF] flex flex-col gap-2">
              <span className="font-mono text-xs text-[#766E65]">
                OPERATIONS
              </span>
              <span className="font-editorial-display text-[36px] font-semibold leading-none text-[#211A16] tabular-nums">
                91%
              </span>
              <span className="text-[13px] text-[#5C544C]">
                Failure modes &amp; backpressure
              </span>
            </div>
            <div className="p-4 rounded-xl bg-[#FAF9F5] border border-[#EDE8DF] flex flex-col gap-2">
              <span className="font-mono text-xs text-[#766E65]">
                SYNTHESIS
              </span>
              <span className="font-editorial-display text-[36px] font-semibold leading-none text-[#211A16] tabular-nums">
                93%
              </span>
              <span className="text-[13px] text-[#5C544C]">
                Concise trade-off framing
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Public Shell: Full-Width Editorial Footer */}
      <footer className="border-t border-[#E2DDD3] bg-[#F7F5F0] py-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-[16px] font-semibold text-[#211A16]">
              Know2Show
            </span>
            <span className="font-mono text-xs text-[#766E65]">
              Adaptive Interview Studio
            </span>
          </div>
          <div className="flex items-center gap-6 text-[13px] text-[#5C544C]">
            <Link
              href="#methodology"
              className="hover:text-[#211A16] transition-colors duration-150"
            >
              Methodology
            </Link>
            <Link
              href="#replay-audit"
              className="hover:text-[#211A16] transition-colors duration-150"
            >
              Audit log
            </Link>
            <Link
              href="/auth/signin"
              className="hover:text-[#211A16] transition-colors duration-150"
            >
              Sign in
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
