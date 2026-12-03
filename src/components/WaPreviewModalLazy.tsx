"use client";

import dynamic from "next/dynamic";

// PERF (audit 1 Dec 2026): WhatsApp preview sirf button click par khulta hai.
// Static import har route ke initial chunk me extra JS le jata tha.
const WaPreviewModalLazy = dynamic(() => import("@/components/WaPreviewModal"), {
  ssr: false,
});

export { WaPreviewModalLazy };
