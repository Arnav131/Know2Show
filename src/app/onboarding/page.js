"use client";

import React, { useState, useEffect } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import PageContainer from "@/components/layout/PageContainer";
import StepIndicator from "@/components/onboarding/StepIndicator";
import CandidateProfileForm from "@/components/onboarding/CandidateProfileForm";
import TargetRoleForm from "@/components/onboarding/TargetRoleForm";
import OnboardingSummaryCard from "@/components/onboarding/OnboardingSummaryCard";
import { candidateProfileSchema, targetRoleSchema } from "@/lib/validations/onboarding";
import { Loader2 } from "lucide-react";

const STEPS = [
  { id: 1, title: "Background", description: "Experience & Skills" },
  { id: 2, title: "Target Role", description: "Goal & Focus Topics" },
  { id: 3, title: "Review", description: "Confirm & Launch" },
];

const STEP_TITLES = {
  1: {
    title: "Candidate Background & Experience",
    description:
      "Define your technical profile and experience baseline, or upload your resume to auto-fill with AI.",
  },
  2: {
    title: "Target Role & Interview Strategy",
    description:
      "Configure your target role, company type, and focus areas, or analyze a job description for skill-gap targeting.",
  },
  3: {
    title: "Review & Confirm Profile",
    description:
      "Double-check your candidate details and interview focus areas before launching your preparation cockpit.",
  },
};

export default function OnboardingPage() {
  const { data: session, status } = useSession();
  const router = useRouter();

  const [currentStep, setCurrentStep] = useState(1);
  const [profileData, setProfileData] = useState({
    headline: "",
    bio: "",
    experienceYears: 2,
    seniorityLevel: "MID",
    skills: [],
    githubUrl: "",
    linkedinUrl: "",
  });

  const [targetRoleData, setTargetRoleData] = useState({
    roleTitle: "",
    companyType: "FAANG",
    jobDescription: "",
    focusTopics: [],
    difficulty: "MEDIUM",
  });

  const [resumeAnalysisData, setResumeAnalysisData] = useState(null);
  const [jdAnalysisData, setJdAnalysisData] = useState(null);

  const [errors, setErrors] = useState({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  // Redirect if user is not authenticated
  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/api/auth/signin");
    }
  }, [status, router]);

  // Handle Step 1 -> Step 2 transition with Zod validation
  const handleStep1Next = () => {
    const validation = candidateProfileSchema.safeParse(profileData);
    if (!validation.success) {
      const formattedErrors = {};
      validation.error.issues.forEach((issue) => {
        const fieldName = issue.path[0];
        formattedErrors[fieldName] = issue.message;
      });
      setErrors(formattedErrors);
      return;
    }
    setErrors({});
    setCurrentStep(2);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Handle Step 2 -> Step 3 transition with Zod validation
  const handleStep2Next = () => {
    const validation = targetRoleSchema.safeParse(targetRoleData);
    if (!validation.success) {
      const formattedErrors = {};
      validation.error.issues.forEach((issue) => {
        const fieldName = issue.path[0];
        formattedErrors[fieldName] = issue.message;
      });
      setErrors(formattedErrors);
      return;
    }
    setErrors({});
    setCurrentStep(3);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Final Form Submission
  const handleFinalSubmit = async () => {
    setIsSubmitting(true);
    setSubmitError("");

    try {
      const payload = {
        profile: profileData,
        targetRole: targetRoleData,
        resumeAnalysis: resumeAnalysisData,
        jdAnalysis: jdAnalysisData,
      };

      const response = await fetch("/api/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.error || "Failed to save onboarding details.");
      }

      // Success - Redirect to dashboard
      router.push("/dashboard");
    } catch (err) {
      console.error("Onboarding submission error:", err);
      setSubmitError(err.message || "An unexpected error occurred. Please try again.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (status === "loading") {
    return (
      <PageContainer size="narrow">
        <div className="min-h-[60vh] flex flex-col items-center justify-center text-[#6B635B]">
          <Loader2 className="w-8 h-8 animate-spin text-[#211A16] mb-3" />
          <p className="text-xs font-mono tracking-widest uppercase text-[#968E85]">Loading session...</p>
        </div>
      </PageContainer>
    );
  }

  const currentStepMeta = STEP_TITLES[currentStep] || STEP_TITLES[1];

  return (
    <div className="w-full max-w-4xl mx-auto p-6 md:p-8 flex flex-col gap-6">
      {/* Horizontal 3-Tab Step Bar */}
      <StepIndicator
        steps={STEPS}
        currentStep={currentStep}
        onStepClick={(step) => {
          if (step < currentStep) {
            setCurrentStep(step);
            setErrors({});
          }
        }}
      />

      {/* Centered Header & Step Hierarchy */}
      <div className="text-center space-y-1.5">
        <p className="font-mono text-xs text-[#A64B2A] uppercase tracking-wide tabular-nums">
          Step 0{currentStep} of 0{STEPS.length} · {STEPS[currentStep - 1]?.title}
        </p>

        <h2 className="font-studio-display text-[28px] sm:text-[34px] font-semibold leading-tight text-[#211A16]">
          {currentStepMeta.title}
        </h2>

        <p className="text-[15px] text-[#5C544C] leading-relaxed max-w-2xl mx-auto">
          {currentStepMeta.description}
        </p>
      </div>

      {/* Dynamic Form Step Content */}
      <div>
        {currentStep === 1 && (
          <CandidateProfileForm
            data={profileData}
            onChange={setProfileData}
            onResumeParsed={setResumeAnalysisData}
            errors={errors}
            onNext={handleStep1Next}
          />
        )}

        {currentStep === 2 && (
          <TargetRoleForm
            data={targetRoleData}
            onChange={setTargetRoleData}
            onJdParsed={setJdAnalysisData}
            errors={errors}
            onBack={() => {
              setCurrentStep(1);
              setErrors({});
            }}
            onNext={handleStep2Next}
          />
        )}

        {currentStep === 3 && (
          <OnboardingSummaryCard
            profileData={profileData}
            targetRoleData={targetRoleData}
            onGoToStep={(step) => {
              setCurrentStep(step);
              setErrors({});
            }}
            onBack={() => setCurrentStep(2)}
            onSubmit={handleFinalSubmit}
            isSubmitting={isSubmitting}
            submitError={submitError}
          />
        )}
      </div>

      {/* Bottom-Stacked Live Dossier Inspector */}
      <section
        aria-label="Live dossier inspector"
        className="rounded-xl bg-[#FAF9F5] border border-[#E2DDD3] p-5 flex flex-col gap-4"
      >
        <div className="flex items-center justify-between border-b border-[#EDE8DF] pb-3">
          <span className="font-mono text-xs text-[#A64B2A] uppercase tracking-wide">
            Live Dossier
          </span>
          <span className="rounded-full bg-[#2A6A4E] text-[#FFFFFF] px-2.5 py-0.5 font-mono text-[11px]">
            Syncing
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-[13px]">
          <div className="flex flex-col gap-1">
            <span className="text-[#5C544C]">Experience</span>
            <span className="font-mono text-[#211A16] tabular-nums">
              {profileData.experienceYears ?? 0} yrs
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[#5C544C]">Seniority</span>
            <span className="font-mono text-[#211A16]">
              {profileData.seniorityLevel || "MID"}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[#5C544C]">Target &amp; Bar</span>
            <span className="font-mono text-[#211A16] truncate">
              {targetRoleData.roleTitle || "Not set"} · {targetRoleData.companyType || "FAANG"}
            </span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-[#5C544C]">Skills &amp; Resume</span>
            <span className="font-mono text-[#2A6A4E]">
              {profileData.skills?.length || 0} skills
              {resumeAnalysisData ? " · Verified" : ""}
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}

