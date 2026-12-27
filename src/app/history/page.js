"use client";

import React, { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { Loader2, AlertCircle } from "lucide-react";
import { PageContainer, useWorkspace } from "@/components/layout";
import { Button } from "@/components/ui/Button";
import InterviewHistoryProgress from "@/components/history/InterviewHistoryProgress";

export default function HistoryPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const { setTargetRoleSummary } = useWorkspace();

  const [profile, setProfile] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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
          console.error("History fetch error:", err);
          setError("Failed to load interview history records.");
        })
        .finally(() => setLoading(false));
    }
  }, [status, router, setTargetRoleSummary]);

  if (status === "loading" || loading) {
    return (
      <div className="py-24 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="w-6 h-6 animate-spin text-[#211A16]" strokeWidth={1.5} />
          <span className="text-xs font-mono text-[#766E65]">
            Loading history &amp; progress...
          </span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-[#F7F5F0] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-[#FFFFFF] border border-[#E2DDD3] rounded-xl p-6 text-center space-y-4">
          <AlertCircle className="w-7 h-7 text-[#9B2C2C] mx-auto" strokeWidth={1.5} />
          <div className="space-y-1">
            <h2 className="text-base font-medium text-[#211A16]">
              Unable to retrieve history
            </h2>
            <p className="text-xs text-[#5C544C]">{error}</p>
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => window.location.reload()}
          >
            Retry connection
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="pb-16">
      <PageContainer size="wide">
        <InterviewHistoryProgress
          sessions={sessions}
          profile={profile}
          loading={loading}
          error={error}
        />
      </PageContainer>
    </div>
  );
}
