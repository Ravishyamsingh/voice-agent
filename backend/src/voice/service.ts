import type { Agent, Call, CallStatus, Tenant, TranscriptMessage } from "@rapida/shared";
import { buildSystemPrompt } from "@rapida/shared";
import type { Logger } from "../logger";
import type { Store } from "../data/store";
import type { LlmClient, LlmMessage } from "../services/llm";
import { localTimeOfDay, localWeekday } from "../time";
import { VoiceToolbox } from "./tools";
import { redactSensitiveText } from "./privacy";
import { gatherResponse, hangupResponse, transferResponse, unavailableResponse } from "./twiml";

export interface VoiceServiceDependencies {
  store: Store;
  llm: LlmClient | null;
  logger: Logger;
  now: () => Date;
  publicApiUrl: string;
}

const TERMINAL_STATUSES: CallStatus[] = ["completed", "failed", "no_answer", "busy"];

const STATUS_MAP: Record<string, CallStatus> = {
  queued: "ringing",
  ringing: "ringing",
  "in-progress": "in_progress",
  in_progress: "in_progress",
  completed: "completed",
  busy: "busy",
  failed: "failed",
  "no-answer": "no_answer",
  no_answer: "no_answer",
  canceled: "failed",
  cancelled: "failed",
};

function isTerminal(status: CallStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

function statusRank(status: CallStatus): number {
  switch (status) {
    case "ringing":
      return 1;
    case "in_progress":
      return 2;
    case "completed":
    case "failed":
    case "no_answer":
    case "busy":
      return 3;
  }
}

function voiceOptions(agent: Agent) {
  return { voice: agent.voice, language: agent.language };
}

function isOpenNow(agent: Agent, tenant: Tenant, now: Date): boolean {
  const weekday = localWeekday(now, tenant.timezone);
  const schedule = agent.businessHours[weekday];
  if (schedule.closed) return false;
  const time = localTimeOfDay(now, tenant.timezone);
  return time >= schedule.open && time < schedule.close;
}

export class VoiceService {
  private readonly toolbox: VoiceToolbox;

  constructor(private readonly deps: VoiceServiceDependencies) {
    this.toolbox = new VoiceToolbox(deps.store, deps.now);
  }

  async handleIncoming(input: {
    callSid: string;
    from: string;
    to: string;
    publicApiUrl?: string;
  }): Promise<string> {
    const publicApiUrl = (input.publicApiUrl ?? this.deps.publicApiUrl).replace(/\/+$/, "");
    const { store, logger } = this.deps;
    const phone = await store.getPhoneNumber(input.to.trim());

    if (!phone) {
      logger.warn("voice.phone.unknown", { to: input.to });
      return unavailableResponse(
        "This number is not currently configured to receive calls. Please try another number.",
      );
    }

    const tenant = await store.getTenant(phone.tenantId);
    const agent = tenant ? await store.getAgent(tenant.id, phone.agentId) : null;
    if (!tenant || !agent || tenant.status !== "active" || !agent.enabled) {
      logger.warn("voice.line.unavailable", {
        tenantId: phone.tenantId,
        agentId: phone.agentId,
        tenantStatus: tenant?.status ?? "missing",
        agentEnabled: agent?.enabled ?? false,
      });
      return unavailableResponse(
        "This line is not accepting calls right now. Please try again later.",
        agent ? voiceOptions(agent) : undefined,
      );
    }

    const existing = await store.getCall(input.callSid);
    if (existing) {
      logger.info("voice.call.replayed", { callId: existing.id, tenantId: tenant.id });
      const lastAssistant = [...existing.transcript]
        .reverse()
        .find((entry) => entry.role === "assistant");
      if (isTerminal(existing.status)) {
        return hangupResponse(
          lastAssistant?.text ?? "This call has ended. Goodbye.",
          voiceOptions(agent),
        );
      }
      return gatherResponse(
        lastAssistant?.text ?? agent.greeting,
        `${publicApiUrl}/webhooks/twilio/turn`,
        voiceOptions(agent),
      );
    }

    const now = this.deps.now();
    const greeting = isOpenNow(agent, tenant, now) ? agent.greeting : agent.afterHoursMessage;
    const startedAt = now.toISOString();
    const call: Call = {
      id: input.callSid,
      tenantId: tenant.id,
      agentId: agent.id,
      direction: "inbound",
      from: input.from,
      to: input.to,
      status: "in_progress",
      startedAt,
      endedAt: null,
      durationSeconds: 0,
      transcript: [{ role: "assistant", text: greeting, at: startedAt }],
      outcome: null,
      bookingId: null,
      messageId: null,
    };

    try {
      await store.createCall(call);
    } catch (error) {
      const raced = await store.getCall(input.callSid);
      if (!raced) throw error;
    }

    logger.info("voice.call.started", {
      callId: call.id,
      tenantId: tenant.id,
      agentId: agent.id,
    });

    return gatherResponse(
      greeting,
      `${publicApiUrl}/webhooks/twilio/turn`,
      voiceOptions(agent),
    );
  }

  async handleTurn(input: {
    callSid: string;
    speech: string;
    publicApiUrl?: string;
  }): Promise<string> {
    const publicApiUrl = (input.publicApiUrl ?? this.deps.publicApiUrl).replace(/\/+$/, "");
    const { store, logger, llm, now } = this.deps;
    const call = await store.getCall(input.callSid);
    if (!call) {
      logger.warn("voice.call.missing", { callId: input.callSid });
      return unavailableResponse(
        "I'm sorry, this call could not be found. Please call back and we'll help you.",
      );
    }

    const tenant = await store.getTenant(call.tenantId);
    const agent = call.agentId ? await store.getAgent(call.tenantId, call.agentId) : null;
    if (!tenant || !agent || tenant.status !== "active" || !agent.enabled) {
      return unavailableResponse(
        "This line is not accepting calls right now. Please try again later.",
      );
    }
    if (isTerminal(call.status)) {
      const lastAssistant = [...call.transcript]
        .reverse()
        .find((entry) => entry.role === "assistant");
      return hangupResponse(
        lastAssistant?.text ?? "This call has ended. Goodbye.",
        voiceOptions(agent),
      );
    }

    const turnAt = now().toISOString();
    const transcript: TranscriptMessage[] = [...call.transcript];
    const speech = redactSensitiveText(input.speech.trim().slice(0, 1200));

    if (!speech) {
      const recentPrompts = transcript
        .slice(-3)
        .filter(
          (entry) => entry.role === "assistant" && entry.text.startsWith("Are you still there?"),
        ).length;
      if (recentPrompts >= 2) {
        transcript.push({
          role: "assistant",
          text: "I'll end the call for now. Please call back whenever you're ready.",
          at: turnAt,
        });
        await store.updateCall(call.id, { transcript });
        return hangupResponse(
          "I'll end the call for now. Please call back whenever you're ready.",
          voiceOptions(agent),
        );
      }
      const prompt =
        "Are you still there? I can help with an appointment or take a message for the team.";
      transcript.push({ role: "assistant", text: prompt, at: turnAt });
      await store.updateCall(call.id, { transcript });
      return gatherResponse(
        prompt,
        `${publicApiUrl}/webhooks/twilio/turn`,
        voiceOptions(agent),
      );
    }

    transcript.push({ role: "caller", text: speech, at: turnAt });

    if (!llm) {
      logger.error("voice.llm.missing", { callId: call.id, tenantId: tenant.id });
      return this.failCall(call, agent, transcript, "The AI provider is not configured");
    }

    const history: LlmMessage[] = transcript
      .slice(-16)
      .filter((entry) => entry.role === "caller" || entry.role === "assistant")
      .map((entry) =>
        entry.role === "caller"
          ? { role: "user" as const, content: entry.text }
          : { role: "assistant" as const, content: entry.text },
      );

    const [menuItems, providers] = await Promise.all([
      tenant.vertical === "restaurant" ? store.listMenuItems(tenant.id) : Promise.resolve([]),
      tenant.vertical === "clinic" ? store.listProviders(tenant.id) : Promise.resolve([]),
    ]);

    const messages: LlmMessage[] = [
      {
        role: "system",
        content: buildSystemPrompt({
          tenantName: tenant.name,
          vertical: tenant.vertical,
          agentName: agent.name,
          persona: agent.persona,
          timezone: tenant.timezone,
          businessHours: agent.businessHours,
          afterHoursMessage: agent.afterHoursMessage,
          callerPhone: call.from,
          now: now(),
          tenantDescription: tenant.description,
          serviceMode: tenant.serviceMode,
          knowledgeBaseText: tenant.knowledgeBaseText ?? undefined,
          menuItems,
          providers,
        }),
      },
      ...history,
    ];

    const tools = this.toolbox.definitionsForTenant(tenant, Boolean(agent.transferNumber));

    let finalText = "";
    let endCall = false;
    let transfer = false;
    let outcome = call.outcome;
    let bookingId = call.bookingId;
    let messageId = call.messageId;
    let orderId: string | null = null;

    try {
      for (let round = 0; round < 2; round += 1) {
        const completion = await llm.complete({
          messages,
          tools,
          temperature: 0.3,
          maxTokens: 280,
        });

        if (completion.toolCalls.length === 0) {
          finalText = completion.content ?? "";
          break;
        }

        messages.push({
          role: "assistant",
          content: completion.content ?? "",
          toolCalls: completion.toolCalls,
        });

        for (const toolCall of completion.toolCalls) {
          const result = await this.toolbox.execute(toolCall.name, toolCall.arguments, {
            tenant,
            agent,
            call,
            callerPhone: call.from,
          });
          messages.push({
            role: "tool",
            content: result.content,
            toolCallId: toolCall.id,
            name: toolCall.name,
          });
          transcript.push({
            role: "tool",
            text: `${toolCall.name}: ${result.content}`,
            at: now().toISOString(),
          });

          if (result.success) {
            if (result.bookingId) {
              bookingId = result.bookingId;
              outcome = result.outcome ?? outcome;
            }
            if (result.messageId) {
              messageId = result.messageId;
              outcome = result.outcome ?? outcome;
            }
            if (result.orderId) {
              orderId = result.orderId;
              outcome = result.outcome ?? outcome;
            }
            if (result.transfer) {
              transfer = true;
              outcome = result.outcome ?? outcome;
            }
            if (result.endCall) {
              endCall = true;
            }
          }
        }

        if (endCall || transfer) {
          continue;
        }
      }

      if (!finalText) {
        if (transfer) {
          finalText = "One moment, I'll connect you with the team.";
        } else if (endCall) {
          finalText = "Thank you for calling. Goodbye.";
        } else {
          finalText = "I'm sorry, could you say that again?";
        }
      }
    } catch (error) {
      logger.error("voice.llm.failed", {
        callId: call.id,
        tenantId: tenant.id,
        error,
      });
      return this.failCall(call, agent, transcript, "The AI provider failed");
    }

    const safeFinalText = redactSensitiveText(finalText).slice(0, 1200);
    transcript.push({
      role: "assistant",
      text: safeFinalText,
      at: now().toISOString(),
    });
    await store.updateCall(call.id, {
      transcript,
      ...(outcome ? { outcome } : {}),
      ...(bookingId ? { bookingId } : {}),
      ...(messageId ? { messageId } : {}),
    });

    logger.info("voice.turn.completed", {
      callId: call.id,
      tenantId: tenant.id,
      endCall,
      transfer,
      orderId,
      tools: messages.filter((message) => message.role === "tool").length,
    });

    if (transfer && agent.transferNumber) {
      return transferResponse(safeFinalText, agent.transferNumber, call.to, voiceOptions(agent));
    }
    if (endCall) {
      return hangupResponse(safeFinalText, voiceOptions(agent));
    }
    return gatherResponse(
      safeFinalText,
      `${publicApiUrl}/webhooks/twilio/turn`,
      voiceOptions(agent),
    );
  }

  async handleStatus(input: {
    callSid: string;
    status: string;
    durationSeconds: number;
  }): Promise<void> {
    const { store, logger } = this.deps;
    const call = await store.getCall(input.callSid);
    if (!call) {
      logger.warn("voice.status.unknown_call", { callId: input.callSid });
      return;
    }

    const mapped = STATUS_MAP[input.status.trim().toLowerCase()] ?? "failed";
    const duration = Number.isFinite(input.durationSeconds)
      ? Math.min(Math.max(Math.round(input.durationSeconds), 0), 86400)
      : 0;
    const terminal = isTerminal(mapped);
    const wasTerminal = isTerminal(call.status);
    const shouldAdvance =
      !wasTerminal && (terminal || statusRank(mapped) > statusRank(call.status));

    await store.updateCall(call.id, {
      ...(shouldAdvance ? { status: mapped } : {}),
      durationSeconds: Math.max(call.durationSeconds, duration),
      ...(shouldAdvance && terminal ? { endedAt: this.deps.now().toISOString() } : {}),
    });

    if (terminal && !wasTerminal) {
      await store.addTenantUsage(call.tenantId, {
        calls: 1,
        minutes: mapped === "completed" ? Math.ceil(duration / 60) : 0,
      });
    }

    logger.info("voice.status.updated", {
      callId: call.id,
      tenantId: call.tenantId,
      status: mapped,
      duration,
    });
  }

  private async failCall(
    call: Call,
    agent: Agent,
    transcript: TranscriptMessage[],
    reason: string,
  ): Promise<string> {
    const fallback = agent.transferNumber
      ? "I'm sorry, I'm having a technical issue. Let me connect you with the team."
      : "I'm sorry, I'm having a technical issue right now. Please call back in a few minutes.";

    transcript.push({
      role: "assistant",
      text: fallback,
      at: this.deps.now().toISOString(),
    });
    await this.deps.store.updateCall(call.id, {
      transcript,
      outcome: call.outcome ?? reason,
    });

    if (agent.transferNumber) {
      return transferResponse(fallback, agent.transferNumber, call.to, voiceOptions(agent));
    }
    return hangupResponse(fallback, voiceOptions(agent));
  }
}
