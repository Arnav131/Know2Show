"use client";

import React from "react";

export function Card({
  children,
  variant = "base",
  className = "",
  onClick,
  ...props
}) {
  const baseStyles = "rounded-xl border transition-[background-color,border-color,opacity,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]";

  const variants = {
    base: "bg-[#FAF9F5] border-[#E2DDD3]",
    white: "bg-white border-[#E2DDD3]",
    tinted: "bg-[#EFECE4] border-[#E2DDD3]",
    interactive:
      "bg-[#FAF9F5] border-[#E2DDD3] hover:border-[#211A16] hover:bg-[#FAF8F3] cursor-pointer active:scale-[0.995]",
  };

  return (
    <div
      onClick={onClick}
      className={`${baseStyles} ${variants[variant] || variants.base} ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardHeader({ children, className = "" }) {
  return (
    <div className={`p-4 sm:p-5 border-b border-[#E2DDD3]/60 flex items-center justify-between gap-4 ${className}`}>
      {children}
    </div>
  );
}

export function CardTitle({ children, className = "" }) {
  return (
    <h3 className={`text-sm sm:text-base font-medium text-[#211A16] tracking-tight ${className}`}>
      {children}
    </h3>
  );
}

export function CardDescription({ children, className = "" }) {
  return (
    <p className={`text-xs text-[#5C544C] mt-0.5 leading-relaxed ${className}`}>
      {children}
    </p>
  );
}

export function CardContent({ children, className = "" }) {
  return <div className={`p-4 sm:p-5 ${className}`}>{children}</div>;
}

export function CardFooter({ children, className = "" }) {
  return (
    <div className={`p-4 border-t border-[#E2DDD3]/60 bg-[#EFECE4]/30 rounded-b-xl flex items-center justify-between gap-4 ${className}`}>
      {children}
    </div>
  );
}

export default Card;
