"use client";

import React from "react";

export function ProgressBar({
  label,
  value,
  max = 100,
  showValue = true,
  className = "",
}) {
  const percentage = Math.min(100, Math.max(0, Math.round((value / max) * 100)));

  return (
    <div className={`space-y-1.5 ${className}`}>
      {(label || showValue) && (
        <div className="flex items-center justify-between text-xs font-mono leading-none">
          {label && (
            <span className="text-[#5C544C] font-medium font-sans">
              {label}
            </span>
          )}
          {showValue && (
            <span className="text-[#211A16] font-medium tabular-nums">{value}</span>
          )}
        </div>
      )}
      <div className="w-full h-1 bg-[#E2DDD3] rounded-full overflow-hidden">
        <div
          className="h-full bg-[#211A16] rounded-full transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{ width: `${percentage}%` }}
        />
      </div>
    </div>
  );
}

export default ProgressBar;
