"use client";

import React from "react";
import { usePathname } from "next/navigation";
import AppNavbar from "./AppNavbar";
import AppSidebar from "./AppSidebar";
import AppTopbar from "./AppTopbar";
import { WorkspaceProvider } from "./WorkspaceContext";

const WORKSPACE_ROUTES = ["/dashboard", "/history", "/interview/setup", "/onboarding"];

export function AppShell({ children, hideNavbar = false, className = "" }) {
  const pathname = usePathname();

  const isLiveInterview =
    pathname?.startsWith("/interview/") && pathname !== "/interview/setup";

  const isWorkspaceRoute = WORKSPACE_ROUTES.some(
    (route) => pathname === route || pathname?.startsWith(`${route}/`)
  );

  if (isLiveInterview || hideNavbar) {
    return (
      <WorkspaceProvider>
        <div className="min-h-screen bg-[#F7F5F0] text-[#211A16] flex flex-col selection:bg-[#211A16] selection:text-[#F7F5F0]">
          <main className={`flex-1 w-full ${className}`}>{children}</main>
        </div>
      </WorkspaceProvider>
    );
  }

  if (isWorkspaceRoute) {
    return (
      <WorkspaceProvider>
        <div className="min-h-screen bg-[#EFECE4] text-[#211A16] p-4 md:p-5 flex flex-col lg:flex-row gap-5 selection:bg-[#A64B2A] selection:text-[#FFFFFF] font-studio-body">
          <AppSidebar />
          <div className="flex-1 min-w-0 rounded-2xl bg-[#FFFFFF] border border-[#E2DDD3] flex flex-col overflow-hidden">
            <AppTopbar />
            <main className={`flex-1 w-full ${className}`}>{children}</main>
          </div>
        </div>
      </WorkspaceProvider>
    );
  }

  // Public routes (Landing, Auth)
  return (
    <WorkspaceProvider>
      <div className="min-h-screen bg-[#F7F5F0] text-[#211A16] flex flex-col selection:bg-[#211A16] selection:text-[#F7F5F0]">
        <AppNavbar />
        <main className={`flex-1 w-full ${className}`}>{children}</main>
      </div>
    </WorkspaceProvider>
  );
}

export default AppShell;
