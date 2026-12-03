import { createSerwistRoute } from "@serwist/turbopack";

// Generates + serves the service worker at /serwist/sw.js.
// The Service-Worker-Allowed: / header (set by createSerwistRoute) lets the
// worker control the whole site even though it lives under /serwist/.
export const { dynamic, dynamicParams, revalidate, generateStaticParams, GET } = createSerwistRoute(
  {
    swSrc: "src/app/sw.ts",
    // Force native esbuild everywhere (Vercel/Linux otherwise defaults to
    // esbuild-wasm, which is not installed).
    useNativeEsbuild: true,
    // PERF (audit 1 Dec 2026): default 2MB cap bade lazy chunks (Sentry ~507KB)
    // aur marketing PNGs ko bhi precache kar leta tha. 400KB cap global CSS
    // (~380KB) ko rakhta hai (offline shell ke liye critical) par Sentry jaise
    // bade lazy SDK ko bahar rakhta hai.
    maximumFileSizeToCacheInBytes: 400 * 1024,
    globIgnores: [
      "**/node_modules/**/*",
      // Raw marketing images next/image se optimize ho kar aate hain; inka
      // original precache karna har install par ~2.3MB waste tha.
      "public/ev_charger_repair.png",
      "public/komaki_ev_charger_1.png",
      "public/komaki_ev_charger_2.png",
      // Internal, rarely-used HTML tools — offline app shell ke liye zaruri nahi.
      "public/tools/**",
    ],
  }
);
