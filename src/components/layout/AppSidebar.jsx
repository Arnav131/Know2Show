"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  Play,
  Target,
  History,
  ArrowRight,
  X,
} from "lucide-react";
import { useWorkspace } from "./WorkspaceContext";

const NAV_ITEMS = [
  { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
  { label: "Practice", href: "/interview/setup", icon: Play },
  { label: "Skills & Role", href: "/onboarding", icon: Target },
  { label: "History", href: "/history", icon: History },
];

export function AppSidebar() {
  const pathname = usePathname();
  const { mobileSidebarOpen, setMobileSidebarOpen, targetRoleSummary } =
    useWorkspace();

  const roleTitle = targetRoleSummary?.roleTitle || "Role calibration";
  const roleMeta = targetRoleSummary?.companyType
    ? `${targetRoleSummary.companyType} · ${targetRoleSummary.difficulty || "MEDIUM"}`
    : "Configure target role & skills";

  const sidebarBody = (
    <div className="flex h-full flex-col justify-between bg-[#211A16] text-[#F7F5F0] px-4 py-5 select-none">
      <div className="space-y-6">
        {/* Brand Header */}
        <div className="flex items-center justify-between px-2">
          <Link
            href="/dashboard"
            onClick={() => setMobileSidebarOpen(false)}
            className="flex items-center gap-2.5 group"
          >
            <div className="w-7 h-6 rounded-md bg-[#F7F5F0] flex items-center justify-center gap-1 shrink-0 group-hover:bg-[#EFECE4] transition-colors">
              <span className="w-1 h-1 rounded-full bg-[#211A16]" />
              <span className="w-1 h-1 rounded-full bg-[#211A16]" />
            </div>
            <div className="flex flex-col">
              <span className="text-[15px] font-medium text-[#F7F5F0] leading-none">
                Know2Show
              </span>
              <span className="text-[11px] text-[#B8AFA6] leading-tight mt-0.5">
                Interview studio
              </span>
            </div>
          </Link>

          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            className="lg:hidden p-1.5 rounded-lg text-[#B8AFA6] hover:text-[#F7F5F0] hover:bg-[#352B25] transition-colors"
            aria-label="Close navigation"
          >
            <X className="w-4 h-4" strokeWidth={1.5} />
          </button>
        </div>

        {/* Navigation Links */}
        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive =
              pathname === item.href ||
              (item.href !== "/dashboard" && pathname?.startsWith(item.href));

            return (
              <Link
                key={item.href}
                href={item.href}
                onClick={() => setMobileSidebarOpen(false)}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13px] transition-colors duration-150 ${
                  isActive
                    ? "bg-[#352B25] text-[#F7F5F0] font-medium"
                    : "text-[#B8AFA6] hover:text-[#F7F5F0] hover:bg-[#2B221D]"
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    isActive ? "text-[#A64B2A]" : "text-current"
                  }`}
                  strokeWidth={1.5}
                />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
      </div>

      {/* Bottom Target Role Utility Card */}
      <div className="rounded-xl bg-[#2B221D] border border-[#3B302A] p-4 space-y-3">
        <div className="space-y-1">
          <span className="text-[11px] font-mono text-[#B8AFA6]">
            Active target
          </span>
          <p className="text-sm font-medium text-[#F7F5F0] leading-snug truncate">
            {roleTitle}
          </p>
          <p className="text-xs font-mono text-[#B8AFA6] truncate">
            {roleMeta}
          </p>
        </div>

        <Link
          href="/onboarding"
          onClick={() => setMobileSidebarOpen(false)}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#A64B2A] hover:bg-[#8C3D21] text-[#F7F5F0] text-xs font-medium py-2 px-3 transition-colors duration-150"
        >
          <span>Configure role</span>
          <ArrowRight className="w-3.5 h-3.5" strokeWidth={1.5} />
        </Link>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0">{sidebarBody}</aside>

      {/* Mobile Slide-Over Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#211A16]/50 backdrop-blur-[1px]"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] h-full z-10 shadow-xl">
            {sidebarBody}
          </aside>
        </div>
      )}
    </>
  );
}

export default AppSidebar;
