import { useId } from "react";

interface FindUrDrLogoProps {
  variant?: "on-dark" | "on-light";
  size?: "sm" | "md";
}

export function FindUrDrLogo({
  variant = "on-light",
  size = "md",
}: FindUrDrLogoProps) {
  const gradId = useId();
  const isDarkBg = variant === "on-dark";
  const boxSize = size === "sm" ? "h-8 w-8" : "h-9 w-9";
  const textSize = size === "sm" ? "text-lg" : "text-xl";

  return (
    <span className="inline-flex items-center gap-2.5 select-none">
      <svg
        viewBox="0 0 36 36"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className={`${boxSize} shrink-0 drop-shadow-xs`}
      >
        <defs>
          <linearGradient id={gradId} x1="2" y1="2" x2="34" y2="34" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#1D4ED8" />
            <stop offset="100%" stopColor="#0D9488" />
          </linearGradient>
        </defs>
        <rect
          width="36"
          height="36"
          rx="10"
          fill={isDarkBg ? "#FFFFFF" : `url(#${gradId})`}
        />
        {/* Modern clinical pin + cross aperture */}
        <path
          d="M18 7.5C13.86 7.5 10.5 10.76 10.5 14.8C10.5 19.65 15.85 25.18 17.43 26.72C17.75 27.03 18.25 27.03 18.57 26.72C20.15 25.18 25.5 19.65 25.5 14.8C25.5 10.76 22.14 7.5 18 7.5Z"
          stroke={isDarkBg ? "#1D4ED8" : "#FFFFFF"}
          strokeWidth="2.1"
          strokeLinejoin="round"
        />
        <path
          d="M18 11.75V17.75M15 14.75H21"
          stroke={isDarkBg ? "#0D9488" : "#FFFFFF"}
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </svg>

      <span
        className={`font-display ${textSize} font-extrabold tracking-tight ${
          isDarkBg ? "text-white" : "text-[#0F172A]"
        }`}
      >
        Find<span className={isDarkBg ? "text-[#93C5FD]" : "text-[#1D4ED8]"}>Ur</span>Dr
        <span className={isDarkBg ? "text-[#34D399]" : "text-[#059669]"}>.</span>
      </span>
    </span>
  );
}
