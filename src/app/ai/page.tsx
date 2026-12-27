"use client";

import { useState, useRef, useEffect, useCallback, useMemo } from "react";
import Link from "next/link";
import { createAutocompleteClient, type ChatMessage } from "@hyperwrite/autocomplete";
import { Autocomplete } from "@hyperwrite/autocomplete/react";
import { toast } from "@/lib/toast";
import { getCachedUser, supabase } from "@/lib/supabase";
import { providerLabel, providerShortLabel, type AiProviderId } from "@/lib/ai-provider-catalog";
import type { AiProviderPublic } from "@/lib/ai-settings";
import {
  Loader2,
  Send,
  Sparkles,
  Bot,
  User,
  RefreshCw,
  ArrowLeft,
  Cpu,
  Zap,
  Activity,
  MessageSquare,
  Bell,
  ChevronDown,
  AlertTriangle,
  PackageX,
  CalendarClock,
  UserCheck,
  Wallet,
} from "lucide-react";

type DbRow = ReturnType<typeof JSON.parse>;
type NotificationItem = DbRow;
type AlertGroup = { type: string; severity: string; title: string; items: NotificationItem[] };
type AlertsResponse = { count: number; alerts: AlertGroup[]; note?: string; generated_at?: string };

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  timestamp: Date;
  isNew?: boolean;
};

// Fancy Markdown Parser without dependencies
function FormattedMessage({ content }: { content: string }) {
  const parts = content.split(/(```[\s\S]*?```)/g);

  return (
    <div className="space-y-3 leading-relaxed text-[15px] sm:text-[16px] text-app-2">
      {parts.map((part, index) => {
        if (part.startsWith("```") && part.endsWith("```")) {
          const match = part.match(/```([a-z0-9]*)\n([\s\S]*?)```/);
          const lang = match?.[1] || "code";
          const code = match?.[2] || part.slice(3, -3);

          return (
            <div
              key={index}
              className="my-5 bg-app border border-app rounded-2xl overflow-hidden shadow-2xl"
            >
              <div className="flex items-center px-4 py-3 bg-panel-2 border-b border-app/50">
                <div className="flex gap-2">
                  <div className="w-3 h-3 rounded-full bg-red-500/20 shadow-[0_0_8px_rgba(239,68,68,0.2)]"></div>
                  <div className="w-3 h-3 rounded-full bg-amber-500/20 shadow-[0_0_8px_rgba(245,158,11,0.2)]"></div>
                  <div className="w-3 h-3 rounded-full bg-emerald-500/20 shadow-[0_0_8px_rgba(16,185,129,0.2)]"></div>
                </div>
                <span className="ml-4 text-[10px] font-black text-muted uppercase tracking-widest">
                  {lang}
                </span>
              </div>
              <div className="p-5 overflow-x-auto text-[13px] font-mono text-emerald-400 scrollbar-thin scrollbar-thumb-[#21293d] scrollbar-track-transparent">
                <pre>
                  <code>{code}</code>
                </pre>
              </div>
            </div>
          );
        }

        const lines = part.split("\n");
        let currentP: React.ReactNode[] = [];
        const result: React.ReactNode[] = [];

        const pushP = () => {
          if (currentP.length > 0) {
            result.push(
              <p key={`p-${result.length}`} className="mb-3">
                {currentP}
              </p>
            );
            currentP = [];
          }
        };

        lines.forEach((line, i) => {
          if (line.match(/^#{1,3}\s/)) {
            pushP();
            const level = line.match(/^(#{1,3})\s/)?.[1].length || 3;
            const text = line.replace(/^#{1,3}\s/, "");
            const Tag = `h${level}` as React.ElementType;
            const sizes = {
              1: "text-2xl font-black mt-8 mb-4 ai-gradient-text",
              2: "text-xl font-bold mt-6 mb-3 text-app-2",
              3: "text-lg font-bold mt-5 mb-2 text-app-2",
            };
            result.push(
              <Tag
                key={`h-${i}`}
                className={`${sizes[level as keyof typeof sizes]} tracking-tight`}
              >
                {parseInline(text)}
              </Tag>
            );
          } else if (line.match(/^[\-\*]\s/)) {
            pushP();
            result.push(
              <li
                key={`li-${i}`}
                className="ml-5 list-none relative mb-2 pl-2 before:content-['•'] before:absolute before:-left-5 before:text-purple-500 before:text-lg before:leading-none"
              >
                {parseInline(line.substring(2))}
              </li>
            );
          } else if (line.match(/^\d+\.\s/)) {
            pushP();
            const num = line.match(/^(\d+)\.\s/)?.[1];
            result.push(
              <li key={`ol-${i}`} className="ml-5 list-none relative mb-2 pl-2">
                <span className="absolute -left-6 top-0 font-bold text-blue-500 text-sm">
                  {num}.
                </span>
                {parseInline(line.replace(/^\d+\.\s/, ""))}
              </li>
            );
          } else if (line.trim() === "") {
            pushP();
          } else {
            if (currentP.length > 0) currentP.push(" ");
            currentP.push(<span key={`span-${i}`}>{parseInline(line)}</span>);
          }
        });
        pushP();

        return <div key={index}>{result}</div>;
      })}
    </div>
  );
}

function parseInline(text: string) {
  const parts = text.split(/(\[[^\[\]]*\]\([^()]*\)|\*\*.*?\*\*|\*.*?\*|`.*?`)/g);
  return parts.map((part, i) => {
    const linkMatch = part.match(/^\[([^\[\]]*)\]\(([^()]*)\)$/);
    if (linkMatch) {
      const label = linkMatch[1];
      const href = linkMatch[2].trim();
      if (/^(https?:)?\/\//.test(href)) {
        return (
          <a
            key={i}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 underline underline-offset-2 font-semibold"
          >
            {label}
          </a>
        );
      }
      return (
        <Link
          key={i}
          href={href}
          className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 underline underline-offset-2 font-semibold"
        >
          {label}
        </Link>
      );
    }
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={i} className="font-extrabold text-app-2">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*")) {
      return (
        <em key={i} className="text-muted not-italic font-medium">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith("`") && part.endsWith("`")) {
      return (
        <code
          key={i}
          className="bg-panel-2 text-blue-600 dark:text-blue-400 px-1.5 py-0.5 rounded leading-none font-mono text-[13px] border border-app mx-0.5"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

const INIT_MESSAGE =
  "Namaste! 🙏\n\nMain **V-Technologies** ka AI Assistant hoon. Aap mujhe business ke baare mein kuch bhi poochh sakte hain:\n\n* **Profits & Loss:** Is month ka total profit kya hai?\n* **Clients:** Kaunsa customer sabse zyada balance ka hai?\n* **Workload:** Is week kitne jobs huye?\n* **Staff:** Staff ka performance kaisa hai?\n\nAapka sawaal likhein, aur main turant data analyse karke bataunga!";

/** Staff ka provider selection sirf is browser me (global active provider admin badalta hai). */
const SESSION_PROVIDER_KEY = "vtech.ai.sessionProvider";

export default function AIChatPage() {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "1",
      role: "assistant",
      content: INIT_MESSAGE,
      timestamp: new Date(),
      isNew: true,
    },
  ]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  /**
   * `aiProvider` = aakhri jawab dene wala provider (display ke liye).
   * `sessionProvider` = staff ka apna selection ("auto" = Settings ka active).
   * Ye sirf is browser me lagta hai — global active provider admin hi badalta hai.
   */
  const [aiProvider, setAiProvider] = useState("");
  const [providerOptions, setProviderOptions] = useState<AiProviderPublic[]>([]);
  const [sessionProvider, setSessionProvider] = useState<"auto" | AiProviderId>("auto");
  const [role, setRole] = useState<string>("");
  const [notifs, setNotifs] = useState<AlertsResponse | null>(null);
  /**
   * Alerts banner default collapsed: chat surface hai — 300px+ ka banner
   * messages ke liye jagah kha jata tha (mobile par to header hi bachta tha).
   * Header row me count dikhta hai, ek click par khul jata hai.
   */
  const [showNotifs, setShowNotifs] = useState(false);
  /** Drawer (iframe) me chal raha hai? Wahan X/refresh parent header me hai. */
  const [embedded, setEmbedded] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const messagesBoxRef = useRef<HTMLDivElement>(null);
  /** Chal rahi request ko reset par cancel karne ke liye. */
  const abortRef = useRef<AbortController | null>(null);
  /** Reset ke baad purani request ka jawab message list me na aaye. */
  const runIdRef = useRef(0);
  /** Signed-in user — autocomplete session aur context scoping ke liye. */
  const [userId, setUserId] = useState<string | null>(null);
  /** Har conversation ka apna context key; nayi chat par badalta hai. */
  const [chatId, setChatId] = useState(
    () => `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );

  useEffect(() => {
    let active = true;
    getCachedUser()
      .then(({ data }) => {
        if (!active) return;
        const user = data.user;
        setUserId(user && !user.is_anonymous ? user.id : null);
      })
      .catch(() => {
        if (active) setUserId(null);
      });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      const user = session?.user;
      setUserId(user && !user.is_anonymous ? user.id : null);
    });

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  const autocompleteClient = useMemo(
    () =>
      createAutocompleteClient({
        baseUrl: "https://autocomplete.dev",
        async getSession() {
          if (!userId) throw new Error("signed out");
          const response = await fetch("/api/autocomplete-session", {
            method: "POST",
            credentials: "same-origin",
            cache: "no-store",
          });
          if (!response.ok) throw new Error("no session");
          return response.json();
        },
      }),
    [userId]
  );

  useEffect(() => {
    if (!userId) return;
    void autocompleteClient.warmSession().catch(() => {});
    return () => autocompleteClient.resetSession();
  }, [autocompleteClient, userId]);

  const autocompleteTurns = useMemo<ChatMessage[]>(
    () => messages.map((message) => ({ role: message.role, content: message.content })),
    [messages]
  );

  const loadAlerts = useCallback(async () => {
    try {
      const res = await fetch("/api/ai/alerts", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.role) setRole(data.role);
      if (data?.alerts?.alerts) setNotifs(data.alerts);
    } catch {
      /* network issue — banner purana hi rahega */
    }
  }, []);

  const loadProviders = useCallback(async () => {
    try {
      const res = await fetch("/api/ai/providers", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      const list: AiProviderPublic[] = data?.providers ?? [];
      setProviderOptions(list);
      const active = list.find((p) => p.isActive);
      if (active) setAiProvider(active.provider);
    } catch {
      /* ignore */
    }
  }, []);

  useEffect(() => {
    const isEmbedded = window.self !== window.top;
    setEmbedded(isEmbedded);
    // Drawer (parent) ko batao ki reset messages receive kar sakte hain
    if (isEmbedded) {
      window.parent.postMessage({ type: "vtech:ai-ready" }, window.location.origin);
    }
    // Mobile/drawer me alerts banner collapsed — warna chat ke liye jagah nahi
    // bachti (banner khud 300px+ le leta tha).
    loadAlerts();
    loadProviders();

    // is browser ka saved provider selection
    try {
      const saved = localStorage.getItem(SESSION_PROVIDER_KEY);
      if (saved === "groq" || saved === "gemini") setSessionProvider(saved);
    } catch {
      /* localStorage blocked — auto hi rahega */
    }
  }, [loadAlerts, loadProviders]);

  /** Session selection badlo (sirf is browser ke liye). */
  const changeSessionProvider = (value: string) => {
    const next: "auto" | AiProviderId = value === "groq" || value === "gemini" ? value : "auto";
    setSessionProvider(next);
    try {
      if (next === "auto") localStorage.removeItem(SESSION_PROVIDER_KEY);
      else localStorage.setItem(SESSION_PROVIDER_KEY, next);
    } catch {
      /* ignore */
    }
  };

  const scrollToBottom = () => {
    const box = messagesBoxRef.current;
    // `scrollIntoView` document ko bhi scroll kar deta tha (drawer/iframe me
    // header upar chhup jata tha) — isliye sirf messages container scroll karo.
    if (box) box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  };

  /**
   * Nayi chat — conversation reset + chal rahi request cancel + fresh data.
   * Drawer ka refresh button isi ko `postMessage` se trigger karta hai, isliye
   * logic yahan ek jagah hai (do copy nahi).
   */
  const resetChat = useCallback(() => {
    runIdRef.current += 1; // purani request ka jawab ignore
    abortRef.current?.abort();
    abortRef.current = null;
    setMessages([
      {
        id: "1",
        role: "assistant",
        content: INIT_MESSAGE,
        timestamp: new Date(),
        isNew: true,
      },
    ]);
    setInput("");
    setChatId(`chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    setLoading(false);
    if (messagesBoxRef.current) messagesBoxRef.current.scrollTop = 0;
    loadAlerts();
    loadProviders();
    requestAnimationFrame(() => textareaRef.current?.focus());
  }, [loadAlerts, loadProviders]);

  // Drawer (RootClient) se reset trigger — `postMessage` same-origin check ke saath
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type !== "vtech:ai-reset") return;
      resetChat();
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [resetChat]);

  useEffect(() => {
    // Pehla (welcome) message par scroll nahi — warna chhoti screen / drawer
    // me intro ka upar wala hissa kat jata tha.
    if (messages.length > 1) scrollToBottom();
  }, [messages]);

  // Make textarea auto-resize
  useEffect(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(textareaRef.current.scrollHeight, 200)}px`;
    }
  }, [input]);

  const handleSend = async () => {
    if (!input.trim() || loading) return;

    const runId = ++runIdRef.current;
    const userMessage: Message = {
      id: Date.now().toString(),
      role: "user",
      content: input.trim(),
      timestamp: new Date(),
      isNew: true,
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setLoading(true);

    try {
      const allMessages = [...messages, userMessage];
      const controller = new AbortController();
      abortRef.current = controller;
      const timeoutId = setTimeout(() => controller.abort(), 120000);

      let response: Response;
      try {
        response = await fetch("/api/chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            message: input.trim(),
            messages: allMessages,
            type: "chat",
            // "auto" par kuch nahi bhejte — server Settings ka active provider le lega
            ...(sessionProvider !== "auto" ? { provider: sessionProvider } : {}),
          }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timeoutId);
      }

      const text = await response.text();
      let data: {
        response?: string;
        error?: string;
        details?: string;
        provider?: string;
        failoverFrom?: string;
      } = {};
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = {};
        }
      }

      // Server ne kaunsa provider jawab diya (failover ho sakta hai)
      if (data.provider) setAiProvider(data.provider);
      if (data.failoverFrom && data.provider) {
        toast.info(
          `${providerLabel(data.failoverFrom)} se jawab nahi aaya — ${providerLabel(data.provider)} se aa gaya.`
        );
      }
      let content: string;
      if (!response.ok) {
        content = data.error
          ? `AI server error (HTTP ${response.status}): ${data.details || data.error} — thodi der baad phir se try karein.`
          : `AI server sahi jawab nahi de paya (HTTP ${response.status}). Thodi der baad phir se try karein.`;
      } else if (data.response) {
        content = data.response;
      } else {
        content = "Mafi chahunga, main abhi ye data process nahi kar pa raha. Phir se try karein.";
      }

      const assistantMessage: Message = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content,
        timestamp: new Date(),
        isNew: true,
      };

      // Reset ho gaya to purana jawab list me na aaye
      if (runId !== runIdRef.current) return;
      setMessages((prev) => [...prev, assistantMessage]);
    } catch (err) {
      if (runId !== runIdRef.current) return;
      const isAbort = err instanceof DOMException && err.name === "AbortError";
      const errorMessage: Message = {
        id: (Date.now() + 1).toString(),
        role: "assistant",
        content: isAbort
          ? "AI server ko jawab dene me bahut time lag raha hai (timeout). Thodi der baad phir se try karein."
          : "Network issue lag raha hai. Kripya apna internet connection check karein.",
        timestamp: new Date(),
        isNew: true,
      };
      setMessages((prev) => [...prev, errorMessage]);
    } finally {
      if (runId === runIdRef.current) {
        setLoading(false);
        abortRef.current = null;
      }
    }
  };

  useEffect(() => {
    // Bottom tab bar /ai par nahi hai, par `globals.css` body ko mobile par
    // 56px padding deta hai — usse page 100vh se lamba ho kar scroll ho jata tha
    // (drawer ke andar header upar chhup jata tha). Sirf is page par reset.
    // Mobile par chat drag/scroll karte waqt pull-to-refresh na trigger ho isliye
    // html/body par overscrollBehaviorY bhi "none" rakhte hain.
    const prevPadding = document.body.style.paddingBottom;
    const prevBodyOverscroll = document.body.style.overscrollBehaviorY;
    const prevHtmlOverscroll = document.documentElement.style.overscrollBehaviorY;
    document.body.style.paddingBottom = "0px";
    document.body.style.overscrollBehaviorY = "none";
    document.documentElement.style.overscrollBehaviorY = "none";
    return () => {
      document.body.style.paddingBottom = prevPadding;
      document.body.style.overscrollBehaviorY = prevBodyOverscroll;
      document.documentElement.style.overscrollBehaviorY = prevHtmlOverscroll;
    };
  }, []);

  const quickQuestions = [
    {
      title: "Dashboard Stats",
      q: "Is month ka total profit aur revenue kya hai?",
      icon: <Activity size={14} />,
    },
    {
      title: "Client Dues",
      q: "Top 5 customers with maximum pending balance?",
      icon: <User size={14} />,
    },
    {
      title: "Weekly Report",
      q: "Please summarize this week's jobs and attendance.",
      icon: <MessageSquare size={14} />,
    },
    { title: "Notifications", q: "Aaj ke notifications kya hain?", icon: <Bell size={14} /> },
  ];

  return (
    // h-[100dvh]: mobile browser ki address bar ke saath bhi composer screen ke
    // andar rahe. Pehle `min-h-screen` + 76px padding tha → page scroll hota tha
    // aur sticky header upar chhup jata tha (drawer/iframe me).
    <div className="h-[100dvh] bg-app flex flex-col font-sans overflow-hidden pattern-bg">
      <style
        dangerouslySetInnerHTML={{
          __html: `
        .pattern-bg {
           background-image: radial-gradient(circle at center, var(--ai-glow, #1b213b) 0%, var(--ai-bg, #090b10) 100%);
        }
        @keyframes message-appear {
          0% { opacity: 0; transform: translateY(15px) scale(0.98); }
          100% { opacity: 1; transform: translateY(0) scale(1); }
        }
        .msg-enter {
          animation: message-appear 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .glass-panel {
          background: var(--ai-glass, rgba(22, 27, 39, 0.6));
          backdrop-filter: blur(12px);
          -webkit-backdrop-filter: blur(12px);
          border: 1px solid var(--ai-glass-border, rgba(255, 255, 255, 0.05));
        }
        html[data-theme="light"] {
          --ai-bg: #f8f9fc;
          --ai-glow: #e0e7ef;
          --ai-glass: rgba(255, 255, 255, 0.8);
          --ai-glass-border: rgba(15, 23, 42, 0.1);
        }
        .typing-dot {
          animation: typing-dot 1.4s infinite ease-in-out both;
        }
        .typing-dot:nth-child(1) { animation-delay: -0.32s; }
        .typing-dot:nth-child(2) { animation-delay: -0.16s; }
        @keyframes typing-dot {
          0%, 80%, 100% { transform: scale(0); opacity: 0.3; }
          40% { transform: scale(1); opacity: 1; }
        }
      `,
        }}
      />

      {/* Header */}
      <div className="glass-panel border-b border-app/50 px-3 sm:px-6 py-2.5 sm:py-4 sticky top-0 z-20">
        <div className="flex items-center justify-between gap-2 sm:gap-3 max-w-5xl mx-auto">
          <div className="flex items-center gap-2 sm:gap-4 min-w-0">
            {/* Full-page AI par app ka topbar nahi hota — back affordance zaroori.
                Drawer (iframe) me parent header ka X kaafi hai. */}
            {!embedded && (
              <Link
                href="/dashboard"
                aria-label="Back to dashboard"
                title="Back"
                className="w-8 h-8 sm:w-9 sm:h-9 shrink-0 rounded-xl bg-app border border-app flex items-center justify-center text-muted hover:text-app-2 transition-colors"
              >
                <ArrowLeft size={15} />
              </Link>
            )}
            {!embedded && (
              <div className="relative shrink-0">
                {/* Light theme me glow halka — warna title ke peeche bhi dhundhla lagta hai */}
                <div className="absolute inset-0 bg-gradient-to-br from-purple-500 to-blue-500 rounded-xl blur-[10px] opacity-30 dark:opacity-50"></div>
                <div className="relative w-9 h-9 sm:w-11 sm:h-11 rounded-xl bg-gradient-to-br from-purple-500 to-blue-500 flex items-center justify-center border border-white/20 shadow-lg">
                  <Sparkles className="text-white" size={20} strokeWidth={2.5} />
                </div>
              </div>
            )}
            <div className="min-w-0">
              {/*
                Drawer me brand duplicate na ho — parent header me "AI Assistant"
                already hai, isliye wahan sirf provider/badge row rehti hai.
                `bg-gradient-to-r` + `bg-clip-text` use nahi kiya — legacy CSS
                `[class*="bg-grad-"] { color: #fff !important }` use match karke
                light theme me white-on-white kar deta tha (`.ai-gradient-text`).
              */}
              {!embedded && (
                <h1 className="text-base sm:text-xl font-black ai-gradient-text truncate">
                  V-Tech Copilot
                </h1>
              )}
              <div className="flex items-center mt-0.5 gap-1.5 sm:gap-2 flex-nowrap min-w-0">
                <div className="flex items-center gap-1 pl-1.5 sm:pl-2 pr-1 sm:pr-1.5 py-0.5 rounded-md bg-app border border-app shadow-inner min-w-0">
                  <Cpu
                    size={10}
                    className="text-purple-500 dark:text-purple-400 shrink-0 hidden sm:block"
                  />
                  <div className="relative flex items-center min-w-0">
                    <select
                      value={sessionProvider}
                      onChange={(e) => changeSessionProvider(e.target.value)}
                      className="ai-provider-select font-bold text-app-2 bg-transparent outline-none appearance-none cursor-pointer w-[7.25rem] sm:w-auto sm:max-w-none truncate"
                      title="Sirf is browser ke liye — default provider Settings page se admin set karta hai"
                    >
                      <option value="auto">
                        Auto{aiProvider ? ` (${providerShortLabel(aiProvider)})` : ""}
                      </option>
                      {providerOptions
                        .filter((p) => p.hasKey)
                        .map((p) => (
                          <option key={p.provider} value={p.provider}>
                            {p.label}
                          </option>
                        ))}
                    </select>
                    <ChevronDown
                      size={10}
                      className="pointer-events-none absolute right-0 text-muted"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {role && (
                    <span
                      // amber-500/sky-500 light theme me washed out the — 700 shade
                      // light ke liye, purana shade dark ke liye.
                      className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-widest border ${
                        role === "admin"
                          ? "bg-amber-500/10 text-amber-700 border-amber-500/40 dark:text-amber-400"
                          : "bg-sky-500/10 text-sky-700 border-sky-500/40 dark:text-sky-400"
                      }`}
                    >
                      {role === "admin" ? "Admin" : "Staff"}
                    </span>
                  )}
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]"></span>
                  {/* Mobile par sirf dot — text jagah kha raha tha */}
                  <span className="hidden sm:inline text-[10px] font-bold text-muted uppercase tracking-widest">
                    Online
                  </span>
                </div>
              </div>
            </div>
          </div>
          {/* Drawer (iframe) me ye actions parent header me hain — duplicate na ho */}
          {!embedded && (
            <button
              onClick={resetChat}
              disabled={loading}
              className="p-2.5 shrink-0 rounded-xl bg-app border border-app hover:bg-panel-2 hover:border-purple-500/40 text-muted hover:text-purple-500 dark:hover:text-purple-400 transition-all shadow-sm group disabled:opacity-50"
              title="Nayi chat (conversation reset)"
              aria-label="Reset conversation"
            >
              <RefreshCw
                size={18}
                className={`transition-transform ${loading ? "animate-spin" : "group-hover:rotate-90"}`}
              />
            </button>
          )}
        </div>
      </div>

      {/* Notifications Banner */}
      {notifs && notifs.alerts && notifs.alerts.length > 0 && (
        <div className="max-w-4xl mx-auto w-full px-4 md:px-6 pt-4 shrink-0 z-10">
          <div
            className={`glass-panel rounded-2xl overflow-hidden border ${notifs.alerts.some((a) => a.severity === "warning") ? "border-amber-500/30" : "border-sky-500/30"}`}
          >
            <button
              onClick={() => setShowNotifs((v) => !v)}
              className="w-full flex items-center justify-between px-5 py-3.5 hover:bg-app-hover transition-colors"
            >
              <div className="flex items-center gap-3">
                <div className="relative">
                  <Bell size={18} className="text-amber-400" />
                  <span className="absolute -top-1.5 -right-2 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-black flex items-center justify-center">
                    {notifs.alerts.reduce((a, g) => a + (g.items?.length || 0), 0)}
                  </span>
                </div>
                <span className="text-sm font-black text-app-2">Notifications & Alerts</span>
                <span className="text-[10px] font-bold text-muted uppercase tracking-widest">
                  {notifs.count} groups
                </span>
              </div>
              <ChevronDown
                size={16}
                className={`text-muted transition-transform ${showNotifs ? "rotate-180" : ""}`}
              />
            </button>

            {showNotifs && (
              <div className="px-5 pb-4 space-y-3 max-h-48 sm:max-h-80 overflow-y-auto scrollbar-thin scrollbar-thumb-[#21293d]">
                {notifs.alerts.map((group, gi) => {
                  const isWarn = group.severity === "warning";
                  const Icon =
                    group.type === "low_stock"
                      ? PackageX
                      : group.type === "pending_jobs"
                        ? CalendarClock
                        : group.type === "attendance_missing"
                          ? UserCheck
                          : group.type === "high_outstanding" || group.type === "active_loans"
                            ? Wallet
                            : AlertTriangle;
                  return (
                    <div key={gi} className="rounded-xl bg-app border border-app p-3">
                      <div className="flex items-center gap-2 mb-2">
                        <Icon size={14} className={isWarn ? "text-amber-400" : "text-sky-400"} />
                        <span className="text-xs font-bold text-app-2">{group.title}</span>
                        <span className="ml-auto text-[10px] font-black text-muted">
                          {group.items.length}
                        </span>
                      </div>
                      <div className="space-y-1">
                        {group.items.slice(0, 4).map((it, ii) => {
                          const label =
                            it.name ||
                            `${it.firstname || ""} ${it.lastname || ""}`.trim() ||
                            it.job_id ||
                            it.item ||
                            `#${it.product_id || it.mechanic_id || it.client_id || it.loan_id || ""}`;
                          const sub =
                            it.quantity !== undefined
                              ? `Qty ${it.quantity} (alert ${it.alert_quantity})`
                              : it.days_pending !== undefined
                                ? `${it.days_pending}d`
                                : it.outstanding !== undefined
                                  ? `₹${Number(it.outstanding).toLocaleString("en-IN")}`
                                  : it.due_date ||
                                    it.contact ||
                                    (it.opening_balance !== undefined
                                      ? `₹${Number(it.opening_balance).toLocaleString("en-IN")}`
                                      : it.total_payable !== undefined
                                        ? `₹${Number(it.total_payable).toLocaleString("en-IN")}`
                                        : "");
                          return (
                            <div
                              key={ii}
                              className="flex items-center justify-between gap-2 text-xs text-muted"
                            >
                              <span className="truncate">{label}</span>
                              {sub && <span className="shrink-0 font-bold text-muted">{sub}</span>}
                            </div>
                          );
                        })}
                        {group.items.length > 4 && (
                          <div className="text-[10px] font-bold text-muted">
                            +{group.items.length - 4} more...
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
                {notifs.note && <div className="text-[10px] text-muted italic">{notifs.note}</div>}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Messages */}
      <div
        ref={messagesBoxRef}
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 md:p-6 scroll-smooth"
      >
        <div className="max-w-4xl mx-auto space-y-8 pb-10">
          {messages.map((msg, i) => (
            <div
              key={msg.id}
              className={`flex gap-4 ${msg.role === "user" ? "justify-end" : "justify-start"} ${msg.isNew ? "msg-enter" : ""}`}
              style={{ animationDelay: `${0.05 * i}s` }}
            >
              {msg.role === "assistant" && (
                <div className="relative flex-shrink-0 mt-1">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-purple-500/20 to-blue-500/20 border border-purple-500/30 flex items-center justify-center shadow-lg backdrop-blur-md">
                    <Bot className="text-purple-400" size={20} />
                  </div>
                </div>
              )}

              <div
                className={`max-w-[85%] sm:max-w-[75%] rounded-3xl px-6 py-4 shadow-xl ${
                  msg.role === "user"
                    ? "bg-gradient-to-br from-blue-600 to-indigo-700 text-white rounded-tr-sm border border-blue-500/50"
                    : "glass-panel text-app-2 rounded-tl-sm"
                }`}
              >
                {msg.role === "user" ? (
                  <p className="text-[15px] sm:text-[16px] whitespace-pre-wrap leading-relaxed">
                    {msg.content}
                  </p>
                ) : (
                  <FormattedMessage content={msg.content} />
                )}
                <div
                  className={`flex items-center gap-2 mt-3 pt-2 border-t text-[10px] uppercase font-bold tracking-widest ${msg.role === "user" ? "text-blue-100/90 border-blue-400/30 font-medium" : "text-muted border-app"}`}
                >
                  <span>
                    {msg.timestamp.toLocaleTimeString("en-IN", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </span>
                  {msg.role === "assistant" && (
                    <>
                      <span>•</span>
                      <span className="flex items-center gap-1">
                        <Zap size={10} className="text-amber-500/70" /> Generated by{" "}
                        {aiProvider ? aiProvider.toUpperCase() : "AI"}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {msg.role === "user" && (
                <div className="flex-shrink-0 mt-1">
                  <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-blue-600 flex items-center justify-center shadow-lg border border-white/10">
                    <User className="text-white" size={18} />
                  </div>
                </div>
              )}
            </div>
          ))}

          {loading && (
            <div className="flex gap-4 justify-start msg-enter">
              <div className="relative flex-shrink-0 mt-1">
                <div className="absolute inset-0 bg-gradient-to-br from-purple-500 to-blue-500 rounded-xl blur-[8px] animate-pulse opacity-60"></div>
                <div className="relative w-9 h-9 rounded-xl bg-gradient-to-br from-purple-500/80 to-blue-500/80 flex items-center justify-center shadow-lg border border-white/20">
                  <Bot className="text-white" size={20} />
                </div>
              </div>
              <div className="glass-panel border border-app/50 rounded-3xl rounded-tl-sm px-6 py-5 shadow-xl flex items-center gap-2">
                <div className="flex gap-1.5 pt-1">
                  <div className="w-2.5 h-2.5 bg-purple-500 rounded-full typing-dot"></div>
                  <div className="w-2.5 h-2.5 bg-blue-500 rounded-full typing-dot"></div>
                  <div className="w-2.5 h-2.5 bg-cyan-500 rounded-full typing-dot"></div>
                </div>
                <span className="ml-3 text-xs font-bold text-muted uppercase tracking-widest">
                  Analysing Data...
                </span>
              </div>
            </div>
          )}
          <div ref={messagesEndRef} className="h-4" />
        </div>
      </div>

      {/* Input Area */}
      <div className="glass-panel border-t border-app/50 px-4 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))] shrink-0 relative z-20">
        <div className="max-w-4xl mx-auto">
          {/* Quick Questions Chips */}
          {messages.length <= 1 && (
            <div className="flex flex-wrap gap-2 mb-4 animate-in fade-in slide-in-from-bottom-2 duration-500">
              {quickQuestions.map((q, i) => (
                <button
                  key={i}
                  onClick={() => {
                    setInput(q.q);
                    textareaRef.current?.focus();
                  }}
                  className="group flex items-center gap-2 px-4 py-2.5 rounded-xl bg-app border border-app hover:border-purple-500/50 transition-all shadow-sm hover:shadow-[0_0_15px_rgba(168,85,247,0.15)]"
                >
                  <span className="text-purple-400 group-hover:text-purple-300">{q.icon}</span>
                  <span className="text-xs font-bold text-app-2 group-hover:text-app-2">
                    {q.title}
                  </span>
                </button>
              ))}
            </div>
          )}

          <div className="relative group">
            <div className="absolute -inset-0.5 bg-gradient-to-r from-purple-500/30 to-blue-500/30 rounded-2xl blur opacity-0 group-focus-within:opacity-100 transition duration-500"></div>
            <div className="relative flex items-end gap-2 bg-app border border-app rounded-2xl p-2 shadow-inner">
              <Autocomplete
                value={input}
                onValueChange={setInput}
                contextKey={`${userId ?? "signed-out"}:${chatId}`}
                messages={autocompleteTurns}
                getSuggestions={autocompleteClient.getSuggestions}
                getAvailability={autocompleteClient.getAvailability}
                enabled={Boolean(userId)}
              >
                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      handleSend();
                    }
                  }}
                  placeholder="Ask your AI Assistant anything about the business..."
                  className="flex-1 max-h-48 px-4 py-3 bg-transparent text-app-2 placeholder-slate-500 outline-none resize-none overflow-y-auto scrollbar-thin scrollbar-thumb-[#21293d] text-[15px] sm:text-[16px] leading-relaxed"
                  rows={1}
                  disabled={loading}
                />
              </Autocomplete>
              <button
                onClick={handleSend}
                disabled={!input.trim() || loading}
                className="p-3.5 mb-0.5 shrink-0 bg-gradient-to-br from-purple-600 to-blue-600 rounded-xl text-white shadow-lg shadow-blue-900/20 disabled:opacity-50 disabled:cursor-not-allowed hover:from-purple-500 hover:to-blue-500 transition-all group/btn"
              >
                {loading ? (
                  <Loader2 className="animate-spin" size={20} />
                ) : (
                  <Send
                    size={20}
                    className="group-hover/btn:translate-x-0.5 group-hover/btn:-translate-y-0.5 transition-transform"
                  />
                )}
              </button>
            </div>
          </div>
          <div className="text-center mt-3 text-[10px] font-bold uppercase tracking-widest text-muted-2">
            AI can make mistakes. Always verify critical business metrics.
          </div>
        </div>
      </div>
    </div>
  );
}
