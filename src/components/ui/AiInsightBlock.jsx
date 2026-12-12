"use client";

import React from "react";
export function AiInsightBlock({
  title = "Insight",
  context,
  children,
  action,
  className = "",
  showIcon = false,
}) {
  return (
    <div
      className={`bg-[#EFECE4] border border-[#E2DDD3] border-l-2 border-l-[#211A16] rounded-xl p-4 sm:px-5 sm:py-4 ${className}`}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          {showIcon && (
            <span className="w-1.5 h-1.5 rounded-full bg-[#A64B2A]" aria-hidden="true" />
          )}
          <span className="text-xs font-medium text-[#5C544C]">
            {title}
          </span>
          {context && (
            <span className="text-xs text-[#766E65]">
              — {context}
            </span>
          )}
        </div>
        {action && <div>{action}</div>}
      </div>
      <div className="text-sm leading-relaxed text-[#211A16] font-normal">
        {children}
      </div>
    </div>
  );
}

export default AiInsightBlock;
