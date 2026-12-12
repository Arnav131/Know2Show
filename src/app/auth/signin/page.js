"use client";

import React, { useState, Suspense } from "react";
import Link from "next/link";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { Mail, Lock, User, AlertCircle, Loader2, ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { registerSchema, loginSchema } from "@/lib/validations/auth";

function AuthContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl") || "/onboarding";

  const [mode, setMode] = useState("signup"); // "signin" | "signup"
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
  });

  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  const handleInputChange = (field, value) => {
    setFormData((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
    setServerError("");
  };

  const handleSignIn = async (e) => {
    e.preventDefault();
    setServerError("");

    const validation = loginSchema.safeParse({
      email: formData.email,
      password: formData.password,
    });

    if (!validation.success) {
      const fieldErrors = validation.error.flatten().fieldErrors;
      setErrors({
        email: fieldErrors.email?.[0],
        password: fieldErrors.password?.[0],
      });
      return;
    }

    setIsLoading(true);

    try {
      const res = await signIn("credentials", {
        redirect: false,
        email: formData.email,
        password: formData.password,
      });

      if (res?.error) {
        setServerError("Invalid email or password. Please try again.");
      } else {
        router.push(callbackUrl);
      }
    } catch (err) {
      setServerError("An unexpected error occurred. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  const handleSignUp = async (e) => {
    e.preventDefault();
    setServerError("");

    const validation = registerSchema.safeParse(formData);

    if (!validation.success) {
      const fieldErrors = validation.error.flatten().fieldErrors;
      setErrors({
        name: fieldErrors.name?.[0],
        email: fieldErrors.email?.[0],
        password: fieldErrors.password?.[0],
      });
      return;
    }

    setIsLoading(true);

    try {
      // 1. Call Register API
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to create account.");
      }

      // 2. Auto Sign-In after successful registration
      const loginRes = await signIn("credentials", {
        redirect: false,
        email: formData.email,
        password: formData.password,
      });

      if (loginRes?.error) {
        setServerError("Account created! Please sign in using your credentials.");
        setMode("signin");
      } else {
        router.push("/onboarding");
      }
    } catch (err) {
      setServerError(err.message || "Failed to create account.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#F7F5F0] text-[#211A16] flex flex-col justify-between p-4 sm:p-6 py-10 sm:py-14 selection:bg-[#211A16] selection:text-[#F7F5F0]">
      {/* Top Header / Branding */}
      <div className="flex justify-center">
        <Link
          href="/"
          className="flex items-center gap-2.5 group select-none"
        >
          <div className="w-6 h-5 rounded-[4px] bg-[#211A16] flex items-center justify-center gap-1 shrink-0 group-hover:bg-[#352B25] transition-colors duration-150">
            <span className="w-1 h-1 rounded-full bg-[#F7F5F0]" />
            <span className="w-1 h-1 rounded-full bg-[#F7F5F0]" />
          </div>
          <div className="flex flex-col text-left">
            <span className="text-[15px] font-medium text-[#211A16] leading-none">
              Know2Show
            </span>
            <span className="text-[11px] text-[#766E65] leading-tight mt-0.5">
              Interview studio
            </span>
          </div>
        </Link>
      </div>

      {/* Main Form Center Box */}
      <div className="max-w-md w-full mx-auto my-auto space-y-6 pt-6 pb-6">
        {/* Header Text */}
        <div className="text-center space-y-2">
          <h1 className="text-2xl sm:text-3xl font-medium tracking-tight text-[#211A16]">
            {mode === "signup" ? "Create your account" : "Sign in to Know2Show"}
          </h1>
          <p className="text-sm text-[#5C544C] max-w-sm mx-auto leading-relaxed">
            {mode === "signup"
              ? "Set up your candidate profile and start turn-by-turn interview replay."
              : "Access your readiness dashboard, past recordings, and skill metrics."}
          </p>
        </div>

        {/* Auth Card */}
        <div className="bg-[#FFFFFF] border border-[#E2DDD3] rounded-xl p-6 sm:p-8 space-y-5">
          {/* Mode Switcher Tabs */}
          <div className="grid grid-cols-2 p-1 bg-[#EFECE4] border border-[#E2DDD3] rounded-lg">
            <button
              type="button"
              onClick={() => {
                setMode("signup");
                setServerError("");
                setErrors({});
              }}
              className={`py-2 text-xs font-medium rounded-md transition-colors duration-150 cursor-pointer ${
                mode === "signup"
                  ? "bg-[#211A16] text-[#F7F5F0]"
                  : "text-[#5C544C] hover:text-[#211A16]"
              }`}
            >
              Sign up
            </button>
            <button
              type="button"
              onClick={() => {
                setMode("signin");
                setServerError("");
                setErrors({});
              }}
              className={`py-2 text-xs font-medium rounded-md transition-colors duration-150 cursor-pointer ${
                mode === "signin"
                  ? "bg-[#211A16] text-[#F7F5F0]"
                  : "text-[#5C544C] hover:text-[#211A16]"
              }`}
            >
              Sign in
            </button>
          </div>

          {/* Global Server Error Alert */}
          {serverError && (
            <div className="flex items-start gap-2.5 p-3.5 bg-[#F9ECEC] border border-[#ECC8C8] rounded-lg text-[#9B2C2C] text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#9B2C2C]" strokeWidth={1.5} />
              <span className="leading-relaxed">{serverError}</span>
            </div>
          )}

          {/* Form */}
          <form onSubmit={mode === "signup" ? handleSignUp : handleSignIn} className="space-y-4">
            {mode === "signup" && (
              <Input
                label="Full name"
                type="text"
                leftIcon={User}
                value={formData.name}
                onChange={(e) => handleInputChange("name", e.target.value)}
                placeholder="Alex Johnson"
                disabled={isLoading}
                error={errors.name}
              />
            )}

            <Input
              label="Email address"
              type="email"
              leftIcon={Mail}
              value={formData.email}
              onChange={(e) => handleInputChange("email", e.target.value)}
              placeholder="alex@example.com"
              disabled={isLoading}
              error={errors.email}
            />

            <Input
              label="Password"
              type="password"
              leftIcon={Lock}
              value={formData.password}
              onChange={(e) => handleInputChange("password", e.target.value)}
              placeholder="••••••••"
              disabled={isLoading}
              error={errors.password}
            />

            <Button
              type="submit"
              variant="primary"
              size="full"
              isLoading={isLoading}
              rightIcon={ArrowRight}
              className="mt-2"
            >
              {isLoading
                ? mode === "signup"
                  ? "Creating account..."
                  : "Signing in..."
                : mode === "signup"
                  ? "Create account & continue"
                  : "Sign in"}
            </Button>
          </form>

          {/* Bottom Switch Link */}
          <p className="text-center text-xs text-[#5C544C] pt-3 border-t border-[#E2DDD3]">
            {mode === "signup" ? "Already have an account?" : "Don't have an account?"}{" "}
            <button
              type="button"
              onClick={() => {
                setMode(mode === "signup" ? "signin" : "signup");
                setServerError("");
                setErrors({});
              }}
              className="text-[#211A16] hover:text-[#A64B2A] font-medium underline underline-offset-4 decoration-[#D8D2C5] hover:decoration-[#A64B2A] transition-colors ml-1 cursor-pointer"
            >
              {mode === "signup" ? "Sign in" : "Sign up"}
            </button>
          </p>
        </div>
      </div>

      {/* Subtle Footer Caption */}
      <div className="text-center">
        <p className="text-xs text-[#766E65]">
          Know2Show · Adaptive interview rehearsal & replay
        </p>
      </div>
    </main>
  );
}

export default function AuthPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F7F5F0] flex items-center justify-center text-[#6B635B]">
          <Loader2 className="w-6 h-6 animate-spin text-[#211A16]" />
        </div>
      }
    >
      <AuthContent />
    </Suspense>
  );
}
