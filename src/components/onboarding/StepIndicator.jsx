"use client";

import React from "react";
import { Check } from "lucide-react";

export default function StepIndicator({ steps, currentStep, onStepClick }) {
  return (
    <nav aria-label="Onboarding steps" className="grid grid-cols-1 sm:grid-cols-3 gap-3">
      {steps.map((step, idx) => {
        const stepNumber = idx + 1;
        const isCompleted = currentStep > stepNumber;
        const isCurrent = currentStep === stepNumber;
        const isClickable = isCompleted && Boolean(onStepClick);

        return (
          <button
            key={step.id}
            type="button"
            disabled={!isClickable && !isCurrent}
            onClick={() => isClickable && onStepClick(stepNumber)}
            className={`text-left rounded-xl p-3.5 flex items-center gap-3 transition-colors duration-150 ${
              isCurrent
                ? "border-2 border-[#211A16] bg-[#FAF9F5]"
                : isCompleted
                ? "border border-[#E2DDD3] bg-[#FFFFFF] hover:bg-[#FAF9F5] cursor-pointer"
                : "border border-[#E2DDD3] bg-[#FFFFFF] opacity-75 cursor-default"
            }`}
          >
            <span
              className={`w-8 h-8 rounded-lg flex items-center justify-center font-mono text-xs shrink-0 ${
                isCurrent
                  ? "bg-[#211A16] text-[#F7F5F0]"
                  : isCompleted
                  ? "bg-[#EFECE4] text-[#2A6A4E]"
                  : "bg-[#EFECE4] text-[#5C544C]"
              }`}
            >
              {isCompleted ? (
                <Check className="w-4 h-4 stroke-[2.2]" />
              ) : (
                `0${stepNumber}`
              )}
            </span>
            <span className="flex flex-col min-w-0">
              <span className="text-[13px] font-medium text-[#211A16] truncate">
                {step.title}
              </span>
              <span className="text-[12px] text-[#5C544C] truncate">
                {step.description}
              </span>
            </span>
          </button>
        );
      })}
    </nav>
  );
}
