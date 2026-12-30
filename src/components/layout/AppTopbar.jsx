"use client";

import React, { useState, useRef, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession, signOut } from "next-auth/react";
import {
  Menu,
  Search,
  Plus,
  LogOut,
  User as UserIcon,
  Target,
  Calendar,
  X,
} from "lucide-react";
import { useWorkspace } from "./WorkspaceContext";

export function AppTopbar() {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const {
    searchQuery,
    setSearchQuery,
    setMobileSidebarOpen,
    targetRoleSummary,
  } = useWorkspace();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(event) {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const userName = session?.user?.name || session?.user?.email || "Candidate";
  const userInitials = userName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .substring(0, 2)
    .toUpperCase();

  const formattedDate = new Date().toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });

  const showSearch = pathname === "/dashboard" || pathname === "/history";

  const PAGE_TITLES = {
    "/dashboard": "Preparation Cockpit",
    "/onboarding": "Candidate Profile & Role Calibration",
    "/interview/setup": "Pre-Flight Studio Configuration",
    "/history": "Interview History & Progress",
  };

  const pageTitle = PAGE_TITLES[pathname] || "Know2Show Studio";

  return (
    <header className="sticky top-0 z-30 bg-[#FFFFFF]/95 backdrop-blur-sm border-b border-[#EDE8DF] px-6 md:px-8 h-16 flex items-center justify-between gap-4">
      {/* Left: Page Title + Role Pill + Optional Search */}
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <h1 className="text-[18px] sm:text-[20px] font-semibold tracking-tight text-[#211A16] truncate">
          {pageTitle}
        </h1>
        {targetRoleSummary?.roleTitle && (
          <span className="hidden xl:inline-flex rounded-full bg-[#EFECE4] px-3 py-0.5 font-mono text-xs text-[#5C544C] truncate max-w-[220px]">
            {targetRoleSummary.roleTitle}
            {targetRoleSummary.companyType ? ` · ${targetRoleSummary.companyType}` : ""}
          </span>
        )}
        {showSearch && (
          <div className="relative hidden md:block w-56 lg:w-64 ml-2">
            <Search
              className="w-3.5 h-3.5 text-[#766E65] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              strokeWidth={1.5}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter sessions..."
              className="w-full h-8 pl-8 pr-7 rounded-lg bg-[#FAF9F5] border border-[#E2DDD3] text-xs text-[#211A16] placeholder-[#766E65] focus:outline-none focus:border-[#211A16] transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#766E65] hover:text-[#211A16]"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" strokeWidth={1.5} />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Right: Date/Context Pill + New Session CTA + Profile */}
      <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
        <div className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-[#FAF9F5] border border-[#EDE8DF] px-3 py-1 font-mono text-xs text-[#5C544C]">
          <span className="w-1.5 h-1.5 rounded-full bg-[#2A6A4E]" />
          <span>{formattedDate}</span>
        </div>

        <Link
          href="/interview/setup"
          className="inline-flex items-center gap-1.5 bg-[#211A16] hover:bg-[#352B25] text-[#F7F5F0] text-xs font-medium px-3.5 py-2 rounded-lg transition-[background-color,transform] duration-150 active:scale-[0.98]"
        >
          <Plus className="w-3.5 h-3.5" strokeWidth={1.5} />
          <span>New session</span>
        </Link>

        {status === "authenticated" && (
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setDropdownOpen(!dropdownOpen)}
              className="w-9 h-9 rounded-lg bg-[#EFECE4] border border-[#E2DDD3] text-[#211A16] hover:border-[#211A16] text-xs font-mono font-medium flex items-center justify-center transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#211A16]/30"
              aria-label="User menu"
            >
              {userInitials}
            </button>

            {dropdownOpen && (
              <div className="absolute right-0 mt-2 w-56 bg-[#FAF9F5] border border-[#E2DDD3] rounded-xl shadow-lg py-1.5 z-50">
                <div className="px-3.5 py-2 border-b border-[#E2DDD3]">
                  <p className="text-xs font-medium text-[#211A16] truncate">
                    {session?.user?.name || "Candidate"}
                  </p>
                  <p className="text-[11px] font-mono text-[#766E65] truncate mt-0.5">
                    {session?.user?.email}
                  </p>
                </div>

                <Link
                  href="/dashboard"
                  onClick={() => setDropdownOpen(false)}
                  className="flex items-center gap-2 px-3.5 py-2 text-xs text-[#211A16] hover:bg-[#EFECE4] transition-colors"
                >
                  <UserIcon className="w-3.5 h-3.5 text-[#5C544C]" strokeWidth={1.5} />
                  <span>Dashboard</span>
                </Link>

                <Link
                  href="/onboarding"
                  onClick={() => setDropdownOpen(false)}
                  className="flex items-center gap-2 px-3.5 py-2 text-xs text-[#211A16] hover:bg-[#EFECE4] transition-colors"
                >
                  <Target className="w-3.5 h-3.5 text-[#5C544C]" strokeWidth={1.5} />
                  <span>Target role &amp; skills</span>
                </Link>

                <div className="border-t border-[#E2DDD3] my-1" />

                <button
                  type="button"
                  onClick={() => signOut({ callbackUrl: "/auth/signin" })}
                  className="w-full flex items-center gap-2 px-3.5 py-2 text-xs text-[#9B2C2C] hover:bg-[#F9ECEC] transition-colors text-left"
                >
                  <LogOut className="w-3.5 h-3.5 text-current" strokeWidth={1.5} />
                  <span>Sign out</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
}

export default AppTopbar;
