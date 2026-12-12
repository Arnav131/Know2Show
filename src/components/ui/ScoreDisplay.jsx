"use client";

import React from "react";

export function ScoreDisplay({
  score,
  label = "Readiness index",
  unit = "/100",
  subUnit = "Composite",
  className = "",
}) {
  return (
    <div className={`flex flex-col select-none ${className}`}>
      {label && (
        <span className="text-xs font-medium text-[#766E65] mb-2">
          {label}
        </span>
      )}
      <div className="flex items-baseline gap-2">
        <span className="text-5xl sm:text-[56px] font-normal tracking-tight text-[#211A16] font-mono tabular-nums leading-none">
          {score ?? "--"}
        </span>
        <div className="flex flex-col justify-end text-xs text-[#766E65] leading-tight pb-1">
          {unit && <span className="font-mono tabular-nums">{unit}</span>}
          {subUnit && <span>{subUnit}</span>}
        </div>
      </div>
    </div>
  );
}

export default ScoreDisplay;
