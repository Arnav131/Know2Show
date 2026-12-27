"use client";

import React from "react";

export function PageContainer({
  children,
  size = "default", // 'default' | 'wide' | 'narrow' | 'full'
  className = "",
  noPadding = false,
}) {
  const sizeClasses = {
    narrow: "max-w-3xl",
    default: "max-w-7xl",
    wide: "max-w-7xl",
    full: "max-w-full",
  };

  return (
    <div
      className={`mx-auto w-full ${sizeClasses[size] || sizeClasses.default} ${
        noPadding ? "" : "px-4 sm:px-6 lg:px-8 py-6 sm:py-7"
      } ${className}`}
    >
      {children}
    </div>
  );
}

export function PageHeader({
  title,
  description,
  date,
  badge,
  action,
  className = "",
}) {
  return (
    <div className={`mb-6 sm:mb-7 ${className}`}>
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            {badge && <div>{badge}</div>}
            {title && (
              <h1 className="text-xl sm:text-2xl font-medium text-[#211A16] tracking-tight">
                {title}
              </h1>
            )}
          </div>
          {description && (
            <p className="text-xs sm:text-sm text-[#5C544C] leading-relaxed">
              {description}
            </p>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {date && (
            <span className="text-xs font-mono text-[#766E65]">
              {date}
            </span>
          )}
          {action && <div>{action}</div>}
        </div>
      </div>
    </div>
  );
}

export default PageContainer;
