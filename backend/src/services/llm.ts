import type { AppConfig } from "../config";

export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmToolCall {
  id: string;
  name: string;
  arguments: string;
}

export type LlmMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; toolCalls?: LlmToolCall[] }
  | { role: "tool"; content: string; toolCallId: string; name: string };

export interface LlmCompletionRequest {
  messages: LlmMessage[];
  tools: LlmToolDefinition[];
  temperature?: number;
  maxTokens?: number;
}

export interface LlmCompletion {
  content: string | null;
  toolCalls: LlmToolCall[];
}

export interface LlmClient {
  complete(request: LlmCompletionRequest): Promise<LlmCompletion>;
  generateJson?(prompt: string, temperature?: number): Promise<string>;
}

export class LlmError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "LlmError";
  }
}

interface GeminiPart {
  text?: string;
  functionCall?: { name?: string; args?: Record<string, unknown> };
  functionResponse?: { name?: string; response?: Record<string, unknown> };
}

interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

interface GeminiCandidate {
  content?: { parts?: GeminiPart[] };
  finishReason?: string;
}

interface GeminiResponse {
  candidates?: GeminiCandidate[];
  error?: { message?: string; status?: string };
}

function stripUnsupportedSchema(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripUnsupportedSchema);
  if (typeof value !== "object" || value === null) return value;
  const result: Record<string, unknown> = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === "additionalProperties" || key === "$schema") continue;
    result[key] = stripUnsupportedSchema(child);
  }
  return result;
}

function parseArguments(value: string): Record<string, unknown> {
  if (!value.trim()) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    return typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function toGeminiContents(messages: LlmMessage[]): {
  systemInstruction?: { parts: Array<{ text: string }> };
  contents: GeminiContent[];
} {
  const system = messages
    .filter((message) => message.role === "system")
    .map((message) => message.content)
    .join("\n\n");
  const contents: GeminiContent[] = [];

  for (const message of messages) {
    if (message.role === "system") continue;

    if (message.role === "user") {
      contents.push({ role: "user", parts: [{ text: message.content }] });
      continue;
    }

    if (message.role === "assistant") {
      const parts: GeminiPart[] = [];
      if (message.content) parts.push({ text: message.content });
      for (const toolCall of message.toolCalls ?? []) {
        parts.push({
          functionCall: {
            name: toolCall.name,
            args: parseArguments(toolCall.arguments),
          },
        });
      }
      if (parts.length > 0) contents.push({ role: "model", parts });
      continue;
    }

    if (message.role !== "tool") continue;
    const part: GeminiPart = {
      functionResponse: {
        name: message.name,
        response: { result: message.content },
      },
    };
    const previous = contents.at(-1);
    if (previous?.role === "user" && previous.parts.every((item) => item.functionResponse)) {
      previous.parts.push(part);
    } else {
      contents.push({ role: "user", parts: [part] });
    }
  }

  return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents,
  };
}

export class GeminiClient implements LlmClient {
  constructor(
    private readonly apiKey: string,
    private readonly model: string,
  ) {}

  async complete(request: LlmCompletionRequest): Promise<LlmCompletion> {
    const { systemInstruction, contents } = toGeminiContents(request.messages);
    const payload = await this.request({
      ...(systemInstruction ? { systemInstruction } : {}),
      contents,
      ...(request.tools.length > 0
        ? {
            tools: [
              {
                functionDeclarations: request.tools.map((tool) => ({
                  name: tool.name,
                  description: tool.description,
                  parameters: stripUnsupportedSchema(tool.parameters),
                })),
              },
            ],
          }
        : {}),
      generationConfig: {
        temperature: request.temperature ?? 0.3,
        maxOutputTokens: request.maxTokens ?? 300,
      },
    });

    const candidate = payload.candidates?.[0];
    const parts = candidate?.content?.parts ?? [];
    const text = parts
      .map((part) => part.text ?? "")
      .join("")
      .trim();
    const toolCalls: LlmToolCall[] = [];
    let index = 0;
    for (const part of parts) {
      if (!part.functionCall?.name) continue;
      index += 1;
      toolCalls.push({
        id: `gemini_${index}_${crypto.randomUUID().slice(0, 8)}`,
        name: part.functionCall.name,
        arguments: JSON.stringify(part.functionCall.args ?? {}),
      });
    }

    return {
      content: text || null,
      toolCalls,
    };
  }

  async generateJson(prompt: string, temperature = 0.1): Promise<string> {
    const payload = await this.request({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: {
        temperature,
        maxOutputTokens: 4096,
        responseMimeType: "application/json",
      },
    });

    const text = (payload.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? "")
      .join("")
      .trim();
    if (!text) throw new LlmError("Gemini returned no JSON content");
    return text;
  }

  private async request(body: Record<string, unknown>): Promise<GeminiResponse> {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": this.apiKey,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20000),
      },
    );

    if (!response.ok) {
      const responseBody = await response.text().catch(() => "");
      throw new LlmError(
        `Gemini request failed with ${response.status}: ${responseBody.slice(0, 500)}`,
        response.status,
      );
    }

    const payload = (await response.json()) as GeminiResponse;
    if (payload.error?.message) throw new LlmError(payload.error.message);
    if (!payload.candidates?.[0]) {
      throw new LlmError("Gemini returned no candidates");
    }
    return payload;
  }
}

export function createLlmClient(config: AppConfig): LlmClient | null {
  if (!config.geminiApiKey) return null;
  return new GeminiClient(config.geminiApiKey, config.geminiModel);
}
