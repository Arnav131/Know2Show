"use client";

import { useState } from "react";
import { AdaptiveSlider } from "@/components/ui/AdaptiveSlider";

export default function AdaptiveSliderDemoPage() {
  const [value, setValue] = useState(300);

  return (
    <div className="min-h-[calc(100vh-3.5rem)] flex flex-col items-center justify-center gap-6 p-6">
      <AdaptiveSlider
        min={100}
        max={800}
        step={50}
        value={value}
        onChange={setValue}
      />
      <p className="text-sm font-mono text-[#5C544C]">
        Selected value: <span className="text-[#211A16] font-medium">{value}</span>
      </p>
    </div>
  );
}

