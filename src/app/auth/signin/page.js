"use client";

import React, { useState, Suspense } from "react";
import Link from "next/link";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import { AlertCircle, Loader2, Eye, EyeOff } from "lucide-react";
import { registerSchema, loginSchema } from "@/lib/validations/auth";

function AuthContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const callbackUrl = searchParams.get("callbackUrl") || "/onboarding";

  const [mode, setMode] = useState("signin"); // "signin" | "signup"
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    password: "",
  });
  const [showPassword, setShowPassword] = useState(false);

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
      const res = await fetch("/api/auth/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Failed to create account.");
      }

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
    <div className="min-h-[calc(100vh-4rem)] flex flex-col justify-between bg-[#F7F5F0] text-[#211A16] font-editorial-body selection:bg-[#A64B2A] selection:text-[#FFFFFF]">
      <main className="flex-1 flex items-center justify-center px-4 sm:px-6 lg:px-8 py-12">
        <section className="w-full max-w-md">
          <div className="rounded-2xl bg-[#FFFFFF] border border-[#E2DDD3] p-6 md:p-8 flex flex-col gap-6">
            {/* Segmented Toggle: Sign In / Create Account */}
            <div
              className="rounded-xl bg-[#EFECE4] p-1 grid grid-cols-2 gap-1"
              role="tablist"
              aria-label="Authentication mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signin"}
                onClick={() => {
                  setMode("signin");
                  setErrors({});
                  setServerError("");
                }}
                className={`rounded-lg px-4 py-2.5 text-[14px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#211A16] ${
                  mode === "signin"
                    ? "bg-[#211A16] text-[#F7F5F0]"
                    : "text-[#5C544C] hover:text-[#211A16]"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signup"}
                onClick={() => {
                  setMode("signup");
                  setErrors({});
                  setServerError("");
                }}
                className={`rounded-lg px-4 py-2.5 text-[14px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#211A16] ${
                  mode === "signup"
                    ? "bg-[#211A16] text-[#F7F5F0]"
                    : "text-[#5C544C] hover:text-[#211A16]"
                }`}
              >
                Create Account
              </button>
            </div>

            {/* Card Header */}
            <div className="flex flex-col gap-1.5">
              <h1 className="font-editorial-display text-[26px] font-semibold leading-tight text-[#211A16]">
                {mode === "signin"
                  ? "Sign in to Know2Show"
                  : "Create your studio account"}
              </h1>
              <p className="text-[15px] text-[#5C544C]">
                {mode === "signin"
                  ? "Enter your workspace email and password to resume your sessions."
                  : "Set up your candidate dossier and start calibrating your interview loops."}
              </p>
            </div>

            {/* Server Error Banner */}
            {serverError && (
              <div
                role="status"
                aria-live="polite"
                className="rounded-xl border border-[#9B2C2C]/30 bg-[#9B2C2C]/5 p-3.5 flex items-start gap-3"
              >
                <AlertCircle
                  className="w-4 h-4 text-[#9B2C2C] shrink-0 mt-0.5"
                  strokeWidth={1.6}
                />
                <p className="text-[13px] text-[#9B2C2C]">{serverError}</p>
              </div>
            )}

            {/* Auth Form */}
            <form
              onSubmit={mode === "signin" ? handleSignIn : handleSignUp}
              className="flex flex-col gap-5"
              noValidate
            >
              {mode === "signup" && (
                <div className="flex flex-col gap-1.5">
                  <label
                    htmlFor="input-name"
                    className="text-[13px] font-medium text-[#211A16]"
                  >
                    Full name
                  </label>
                  <input
                    id="input-name"
                    name="name"
                    type="text"
                    autoComplete="name"
                    placeholder="Maya Lin"
                    value={formData.name}
                    onChange={(e) => handleInputChange("name", e.target.value)}
                    className="w-full rounded-lg bg-[#FAF9F5] border border-[#E2DDD3] px-3.5 py-2.5 text-[15px] text-[#211A16] placeholder:text-[#766E65] focus:border-[#211A16] focus:outline-none focus:ring-1 focus:ring-[#211A16]"
                  />
                  {errors.name && (
                    <p className="text-[13px] text-[#9B2C2C]">{errors.name}</p>
                  )}
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor="input-email"
                  className="text-[13px] font-medium text-[#211A16]"
                >
                  Work or personal email
                </label>
                <input
                  id="input-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  placeholder="maya@systems-eng.io"
                  value={formData.email}
                  onChange={(e) => handleInputChange("email", e.target.value)}
                  className="w-full rounded-lg bg-[#FAF9F5] border border-[#E2DDD3] px-3.5 py-2.5 text-[15px] text-[#211A16] placeholder:text-[#766E65] focus:border-[#211A16] focus:outline-none focus:ring-1 focus:ring-[#211A16]"
                />
                {errors.email && (
                  <p className="text-[13px] text-[#9B2C2C]">{errors.email}</p>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="input-password"
                    className="text-[13px] font-medium text-[#211A16]"
                  >
                    Password
                  </label>
                </div>
                <div className="relative">
                  <input
                    id="input-password"
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={
                      mode === "signin" ? "current-password" : "new-password"
                    }
                    placeholder="Minimum 8 characters"
                    value={formData.password}
                    onChange={(e) =>
                      handleInputChange("password", e.target.value)
                    }
                    className="w-full rounded-lg bg-[#FAF9F5] border border-[#E2DDD3] px-3.5 py-2.5 pr-11 text-[15px] text-[#211A16] placeholder:text-[#766E65] focus:border-[#211A16] focus:outline-none focus:ring-1 focus:ring-[#211A16]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#766E65] hover:text-[#211A16] rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#211A16]"
                  >
                    {showPassword ? (
                      <EyeOff className="w-4 h-4" strokeWidth={1.6} />
                    ) : (
                      <Eye className="w-4 h-4" strokeWidth={1.6} />
                    )}
                  </button>
                </div>
                {errors.password && (
                  <p className="text-[13px] text-[#9B2C2C]">{errors.password}</p>
                )}
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#211A16] text-[#F7F5F0] px-6 py-3 text-[14px] font-medium transition-colors duration-150 hover:bg-[#352B25] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#211A16] focus-visible:ring-offset-2 focus-visible:ring-offset-[#FFFFFF]"
              >
                {isLoading && (
                  <Loader2 className="w-4 h-4 animate-spin" strokeWidth={1.8} />
                )}
                <span>
                  {isLoading
                    ? mode === "signin"
                      ? "Signing in..."
                      : "Creating account..."
                    : mode === "signin"
                    ? "Sign in to studio"
                    : "Create studio account"}
                </span>
              </button>
            </form>

            <div className="pt-4 border-t border-[#EDE8DF] flex items-center justify-between font-mono text-xs text-[#766E65]">
              <span>ENCRYPTED SESSION</span>
              <span>K2 STUDIO</span>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E2DDD3] bg-[#F7F5F0] py-6">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="text-[15px] font-semibold text-[#211A16]">
              Know2Show
            </span>
            <span className="font-mono text-xs text-[#766E65]">
              Adaptive Interview Studio
            </span>
          </div>
          <div className="flex items-center gap-6 text-[13px] text-[#5C544C]">
            <Link
              href="/#methodology"
              className="hover:text-[#211A16] transition-colors"
            >
              Methodology
            </Link>
            <Link
              href="/#replay-audit"
              className="hover:text-[#211A16] transition-colors"
            >
              Audit log
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F7F5F0] flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[#211A16]" />
        </div>
      }
    >
      <AuthContent />
    </Suspense>
  );
}
