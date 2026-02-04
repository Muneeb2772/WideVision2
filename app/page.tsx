"use client";

import React, { useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Components } from "react-markdown";

type Role = "system" | "user" | "assistant";

type ChatMessage = {
  role: Role;
  content: string;
};

const MODEL = "openai/gpt-oss-120b:free"; // single model, no switching

function TerminalBlock({ code, language }: { code: string; language?: string }) {
  const label = language ? language.toUpperCase() : "TERMINAL";

  return (
    <div className="rounded-2xl border border-neutral-800 bg-neutral-950 text-neutral-100 overflow-hidden">
      <div className="flex items-center justify-between px-4 py-2 border-b border-neutral-800">
        <div className="text-xs tracking-wide text-neutral-300">{label}</div>
        <button
          type="button"
          className="text-xs text-neutral-300 hover:text-white"
          onClick={() => navigator.clipboard?.writeText(code)}
        >
          Copy
        </button>
      </div>
      <pre className="p-4 overflow-x-auto text-sm leading-relaxed font-mono">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function MarkdownNice({ text }: { text: string }) {
  const components: Components = {
  // Block code: react-markdown renders fenced blocks as <pre><code class="language-...">...</code></pre>
  pre({ children }) {
    // children is usually a <code> element
    const child = children as any;
    const codeEl = Array.isArray(child) ? child[0] : child;

    const className: string = codeEl?.props?.className || "";
    const match = /language-(\w+)/.exec(className);
    const language = match?.[1];

    const raw = String(codeEl?.props?.children ?? "").replace(/\n$/, "");

    return <TerminalBlock code={raw} language={language} />;
  },

  // Inline code: keep it simple and always inline-safe
  code({ children }) {
    const raw = String(children ?? "");
    return (
      <code className="px-1 py-0.5 rounded bg-neutral-200 text-neutral-900 font-mono text-[0.95em]">
        {raw}
      </code>
    );
  },

  ul({ children }) {
    return <ul className="list-disc pl-6 space-y-1">{children}</ul>;
  },

  ol({ children }) {
    return <ol className="list-decimal pl-6 space-y-1">{children}</ol>;
  },

  // Use div to avoid hydration nesting issues
  p({ children }) {
    return <div className="leading-7">{children}</div>;
  },
};



  return (
    <div className="text-[15px] leading-7 space-y-3">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
}



export default function Page() {
  const [input, setInput] = useState("");
  const [pending, setPending] = useState(false);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "system",
      content:
        "You are WideVision, a helpful assistant. Be concise, format nicely in Markdown, and put code in fenced blocks.",
    },
  ]);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const visibleMessages = useMemo(
    () => messages.filter((m) => m.role !== "system"),
    [messages]
  );

  const isSendDisabled = pending || input.trim().length === 0;

  function scrollToBottom() {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }

  // ✅ Auto-resize textarea up to 10 lines
  function autoResizeTextarea() {
    const el = textareaRef.current;
    if (!el) return;

    el.style.height = "0px";
    const lineHeight = 24; // approximate for text-sm + padding
    const maxHeight = lineHeight * 10; // 10 lines
    const next = Math.min(el.scrollHeight, maxHeight);

    el.style.height = `${next}px`;
    el.style.overflowY = el.scrollHeight > maxHeight ? "auto" : "hidden";
  }

  React.useEffect(() => {
    autoResizeTextarea();
  }, [input]);

  function stopGenerating() {
    abortRef.current?.abort();
    abortRef.current = null;
    setPending(false);
  }

  async function send() {
    if (pending) return;

    const trimmed = input.trim();
    if (!trimmed) return;

    setPending(true);

    // Setup AbortController for this request
    const controller = new AbortController();
    abortRef.current = controller;

    const nextMessages: ChatMessage[] = [
      ...messages,
      { role: "user", content: trimmed },
      { role: "assistant", content: "" }, // placeholder for streaming
    ];

    setMessages(nextMessages);
    setInput("");
    setTimeout(scrollToBottom, 50);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal, // ✅ allows abort
        body: JSON.stringify({
          model: MODEL,
          messages: nextMessages.slice(0, -1),
        }),
      });

      if (!res.ok || !res.body) {
        const err = await res.text().catch(() => "Request failed");
        throw new Error(err);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";
      let assistantText = "";

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split("\n\n");
        buffer = events.pop() || "";

        for (const evt of events) {
          const line = evt
            .split("\n")
            .find((l) => l.startsWith("data: "));
          if (!line) continue;

          const data = line.replace("data: ", "").trim();
          if (data === "[DONE]") continue;

          try {
            const json = JSON.parse(data);
            const delta = json?.choices?.[0]?.delta?.content ?? "";
            if (!delta) continue;

            assistantText += delta;

            setMessages((prev) => {
              const copy = [...prev];
              const last = copy[copy.length - 1];
              if (last?.role === "assistant") last.content = assistantText;
              return copy;
            });

            setTimeout(scrollToBottom, 10);
          } catch {
            // ignore malformed chunks
          }
        }
      }
    } catch (e: any) {
      // If aborted, don't show error (just stop)
      if (e?.name === "AbortError") return;

      setMessages((prev) => {
        const copy = [...prev];
        const last = copy[copy.length - 1];
        if (last?.role === "assistant") {
          last.content =
            "⚠️ Sorry — I couldn’t complete that request.\n\n```text\n" +
            String(e?.message || e) +
            "\n```";
        }
        return copy;
      });
    } finally {
      setPending(false);
      abortRef.current = null;
      setTimeout(scrollToBottom, 50);
    }
  }

  function MessageBubble({ m }: { m: ChatMessage }) {
    const isUser = m.role === "user";
    const isAssistant = m.role === "assistant";

    const isStreamingThisBubble =
      pending && isAssistant && m.content.trim().length === 0;

    return (
      <div className={`w-full flex ${isUser ? "justify-end" : "justify-start"}`}>
        <div
          className={[
            "max-w-[820px] w-full rounded-2xl border px-5 py-4 shadow-sm",
            isUser
              ? "bg-neutral-900 text-white border-neutral-800"
              : "bg-white text-neutral-900 border-neutral-200",
          ].join(" ")}
        >
          {isStreamingThisBubble ? (
            <div className="flex items-center gap-2 text-neutral-500">
              <span className="inline-flex gap-1">
                <span className="w-2 h-2 rounded-full bg-neutral-400 animate-bounce [animation-delay:-0.2s]" />
                <span className="w-2 h-2 rounded-full bg-neutral-400 animate-bounce [animation-delay:-0.1s]" />
                <span className="w-2 h-2 rounded-full bg-neutral-400 animate-bounce" />
              </span>
              <span className="text-sm">Thinking…</span>
            </div>
          ) : (
            <MarkdownNice text={m.content} />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-neutral-50">
      <div className="mx-auto max-w-5xl px-4 py-6">
        {/* Header */}
        <div className="flex flex-col items-center justify-center py-4 gap-1">
          <div className="text-3xl font-semibold text-neutral-900 tracking-tight">
            WideVision
          </div>
          <div className="text-xs text-neutral-500">
            <span className="font-mono">{MODEL}</span>
          </div>
        </div>

        {/* Chat */}
        <div className="mt-6 space-y-4">
          {visibleMessages.map((m, i) => (
            <MessageBubble key={i} m={m} />
          ))}
          <div ref={bottomRef} />
        </div>

        {/* Composer */}
        <div className="sticky bottom-0 mt-6 bg-neutral-50 pt-4">
          <div className="rounded-2xl border border-neutral-200 bg-white p-3 shadow-sm">
            <div className="flex items-end gap-3">
              <textarea
                ref={textareaRef}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Message WideVision…"
                className="flex-1 resize-none rounded-xl border border-neutral-200 px-3 py-3 text-sm text-neutral-900 placeholder:text-neutral-400 outline-none focus:ring-2 focus:ring-neutral-200"
                style={{ height: "48px", overflowY: "hidden" }}
                onKeyDown={(e) => {
                  // ✅ Enter = newline
                  // ✅ Ctrl+Enter = send
                  if (e.key === "Enter" && e.ctrlKey) {
                    e.preventDefault();
                    send();
                  }
                }}
              />

              <button
  type="button"
  onClick={pending ? stopGenerating : send}
  disabled={pending ? false : input.trim().length === 0}
  aria-label={pending ? "Stop generating" : "Send message"}
  title={pending ? "Stop generating" : "Send (Ctrl+Enter)"}
  className={[
    "rounded-xl border px-3 py-2 text-sm flex items-center justify-center",
    pending
      ? "border-neutral-300 text-neutral-900 hover:bg-neutral-50"
      : input.trim().length === 0
        ? "border-neutral-200 text-neutral-400 cursor-not-allowed"
        : "border-neutral-200 text-neutral-900 hover:bg-neutral-50",
  ].join(" ")}
>
  {pending ? (
    // STOP ICON
    <span className="block w-3 h-3 bg-neutral-900 rounded-sm" />
  ) : (
    // SEND ARROW
    <span className="text-lg leading-none">➤</span>
  )}
</button>

            </div>

            <div className="mt-2 text-xs text-neutral-500">
              Enter = new line · <span className="font-mono">Ctrl+Enter</span> =
              send · You can stop generation anytime
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

