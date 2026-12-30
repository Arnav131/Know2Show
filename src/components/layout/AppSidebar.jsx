"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Mic,
  SlidersHorizontal,
  History,
  ArrowRight,
} from "lucide-react";
import { useWorkspace } from "./WorkspaceContext";

const NAV_ITEMS = [
  { label: "Dashboard", shortLabel: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
  { label: "Onboarding", shortLabel: "Onboarding", href: "/onboarding", icon: SlidersHorizontal },
  { label: "Interview Setup", shortLabel: "Interview Setup", href: "/interview/setup", icon: Mic },
  { label: "Session History", shortLabel: "Session History", href: "/history", icon: History },
];

export function AppSidebar() {
  const pathname = usePathname();
  const { targetRoleSummary } = useWorkspace();

  const roleTitle = targetRoleSummary?.roleTitle || "Role calibration";
  const roleMeta = targetRoleSummary?.companyType
    ? `${targetRoleSummary.companyType} · ${targetRoleSummary.difficulty || "MEDIUM"}`
    : "Configure target role & skills";

  return (
    <>
      {/* Compact Mobile & Tablet Top Bar (<1024px) */}
      <div className="flex lg:hidden flex-col gap-3 rounded-2xl bg-[#FAF9F5] border border-[#E2DDD3] p-4">
        <div className="flex items-center justify-between">
          <Link
            href="/dashboard"
            className="flex items-center gap-2.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A64B2A] focus-visible:ring-offset-2"
          >
            <span className="w-7 h-7 rounded bg-[#211A16] text-[#F7F5F0] flex items-center justify-center font-mono text-xs font-medium">
              K2
            </span>
            <span className="text-[16px] font-semibold tracking-tight text-[#211A16]">
              Know2Show
            </span>
          </Link>
          <span className="rounded-full bg-[#EFECE4] px-2.5 py-0.5 font-mono text-xs text-[#A64B2A] truncate max-w-[160px]">
            {targetRoleSummary?.roleTitle || "Studio"}
          </span>
        </div>
        <nav aria-label="Mobile navigation" className="flex items-center gap-2 overflow-x-auto pb-0.5">
          {NAV_ITEMS.map((item) => {
            const isActive =
              pathname === item.href ||
              (item.href !== "/dashboard" && pathname?.startsWith(item.href));
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                className={`whitespace-nowrap rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A64B2A] focus-visible:ring-offset-2 ${
                  isActive
                    ? "bg-[#211A16] text-[#F7F5F0]"
                    : "bg-[#FFFFFF] border border-[#E2DDD3] text-[#5C544C] hover:bg-[#EFECE4] hover:text-[#211A16]"
                }`}
              >
                {item.shortLabel}
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Floating Warm Alabaster Card Sidebar (Desktop >=1024px) */}
      <aside
        aria-label="Workspace navigation"
        className="hidden lg:flex w-64 shrink-0 rounded-2xl bg-[#FAF9F5] border border-[#E2DDD3] p-4 flex-col justify-between select-none"
      >
        <div className="flex flex-col gap-5">
          {/* Brand Header */}
          <div className="flex items-center justify-between px-1">
            <Link
              href="/dashboard"
              className="flex items-center gap-2.5 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A64B2A] focus-visible:ring-offset-2"
            >
              <span className="w-7 h-7 rounded bg-[#211A16] text-[#F7F5F0] flex items-center justify-center font-mono text-xs font-medium shrink-0">
                K2
              </span>
              <span className="text-[16px] font-semibold tracking-tight text-[#211A16]">
                Know2Show
              </span>
            </Link>
            <span className="rounded bg-[#EFECE4] border border-[#E2DDD3] px-2 py-0.5 font-mono text-[11px] text-[#5C544C]">
              ⌘K
            </span>
          </div>

          {/* Navigation Links */}
          <nav className="flex flex-col gap-1">
            <span className="px-2 pb-1 font-mono text-[11px] text-[#766E65] uppercase tracking-wider">
              Studio
            </span>
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive =
                pathname === item.href ||
                (item.href !== "/dashboard" && pathname?.startsWith(item.href));

              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={`flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#A64B2A] focus-visible:ring-offset-2 ${
                    isActive
                      ? "bg-[#211A16] text-[#F7F5F0]"
                      : "text-[#5C544C] hover:bg-[#EFECE4] hover:text-[#211A16]"
                  }`}
                >
                  <span className="flex items-center gap-3">
                    <Icon className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                    <span>{item.label}</span>
                  </span>
                  {isActive && (
                    <span className="rounded-full bg-[#A64B2A] text-[#FFFFFF] px-2 py-0.5 font-mono text-[10px]">
                      Active
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>

        {/* Bottom Target Role Utility Card */}
        <div className="rounded-xl bg-[#FFFFFF] border border-[#EDE8DF] p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between font-mono text-[11px]">
            <span className="text-[#5C544C] uppercase">Target bar</span>
            <span className="text-[#A64B2A] tabular-nums">
              {targetRoleSummary?.difficulty || "CALIBRATED"}
            </span>
          </div>
          <div className="space-y-0.5">
            <p className="text-[13px] font-medium text-[#211A16] leading-snug truncate">
              {roleTitle}
            </p>
            <p className="text-[12px] text-[#5C544C] truncate">{roleMeta}</p>
          </div>
          <Link
            href="/onboarding"
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#EFECE4] hover:bg-[#EAE6DC] border border-[#E2DDD3] text-[#211A16] text-xs font-medium py-1.5 px-3 transition-colors duration-150"
          >
            <span>Configure role</span>
            <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
          </Link>
        </div>
      </aside>
    </>
  );
}

export default AppSidebar;
