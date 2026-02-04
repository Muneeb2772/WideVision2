import { NextRequest } from "next/server";

export const runtime = "nodejs"; 

type ClientMessage = {
  role: "system" | "user" | "assistant";
  content:
    | string
    | Array<
        | { type: "text"; text: string }
        | {
            type: "file";
            file: {
              filename: string;
              file_data: string; 
            };
          }
      >;
};

export async function POST(req: NextRequest) {
  const body = await req.json();
  const model: string = body.model;
  const messages: ClientMessage[] = body.messages;

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return new Response("Missing OPENROUTER_API_KEY", { status: 500 });
  }

  const plugins = body.plugins ?? undefined;

  const upstream = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      "HTTP-Referer": process.env.NEXT_PUBLIC_SITE_URL || "",
      "X-Title": process.env.NEXT_PUBLIC_APP_NAME || "WideVision",
    },
    body: JSON.stringify({
      model,
      messages,
      plugins,
      stream: true,
    }),
  });

  if (!upstream.ok || !upstream.body) {
    const errText = await upstream.text().catch(() => "");
    return new Response(
      `OpenRouter error (${upstream.status}): ${errText || upstream.statusText}`,
      { status: 500 }
    );
  }

  // Pass-through SSE stream (OpenAI-compatible streaming format)
  return new Response(upstream.body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
