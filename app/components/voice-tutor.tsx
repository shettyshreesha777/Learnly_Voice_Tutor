"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Mic, MicOff, PhoneOff, Volume2, Loader2, MessageCircle, AlertCircle } from "lucide-react";
import {
  AgentState,
  BrowserAudioInterface,
  ConversationAgent,
  InteractionType,
} from "sarvam-conv-ai-sdk/browser";

import { AudioDrain } from "@/lib/voice/audio-drain";
import { TutorReply } from "./tutor-reply";
import type { MathTurn } from "@/lib/math-display";

type Language = "English" | "Hindi" | "Kannada";
type Props = { settings: { board: string; grade: string; subject: string; language: Language; studentName: string } };
type ChatItem = { id: string; role: "user" | "agent"; text: string; turns: MathTurn[] };
type RuntimeConfig = {
  orgId: string;
  workspaceId: string;
  appId: string;
};

function cleanMessage(text: string) {
  return text
    .replace(/<\/?(?:female|male|warm|encouraging|friendly|teacher|calm|patient)[^>]*>/gi, "")
    .replace(/\[(?:female|male|warm|encouraging|friendly|teacher|calm|patient)[^\]]*\]/gi, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\S\n]+/g, " ")
    .trim();
}

const languageName: Record<Language, string> = {
  English: "English",
  Hindi: "Hindi",
  Kannada: "Kannada",
};

export function VoiceTutor({ settings }: Props) {
  const [agentState, setAgentState] = useState<AgentState>(AgentState.IDLE);
  const [error, setError] = useState("");
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [isMuted, setIsMuted] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [sessionDetails, setSessionDetails] = useState("");
  const finishAbortRef = useRef<AbortController | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [runtimeConfig, setRuntimeConfig] = useState<RuntimeConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const agentRef = useRef<ConversationAgent | null>(null);
  const startLockRef = useRef(false);
  const stopLockRef = useRef(false);
  const nextMessageId = useRef(0);
  const sessionTurns = useRef<MathTurn[]>([]);
  const conversationPanelRef = useRef<HTMLDivElement | null>(null);

  const active = isFinishing || agentState === AgentState.CONNECTED || agentState === AgentState.LISTENING || agentState === AgentState.SPEAKING;
  const connecting = configLoading || agentState === AgentState.CONNECTING || startLockRef.current;
  const listening = agentState === AgentState.LISTENING;
  const speaking = agentState === AgentState.SPEAKING;

  const displayState = useMemo(() => {
    if (isFinishing) return { label: "Finishing the last reply…", tone: "speaking" };
    if (configLoading) return { label: "Preparing your teacher…", tone: "connecting" };
    if (connecting) return { label: "Connecting to your teacher…", tone: "connecting" };
    if (speaking) return { label: "Your teacher is speaking", tone: "speaking" };
    if (listening || active) return { label: "I’m listening", tone: "listening" };
    if (agentState === AgentState.ERROR) return { label: "Connection needs attention", tone: "idle" };
    return { label: "Ready when you are", tone: "idle" };
  }, [configLoading, connecting, speaking, listening, active, agentState, isFinishing]);

  useEffect(() => {
    let cancelled = false;
    async function loadConfig() {
      try {
        const response = await fetch("/api/voice/config", { cache: "no-store" });
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || "Voice agent configuration could not be loaded.");
        if (!cancelled) setRuntimeConfig(payload as RuntimeConfig);
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Voice agent configuration could not be loaded.");
      } finally {
        if (!cancelled) setConfigLoading(false);
      }
    }
    void loadConfig();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    const panel = conversationPanelRef.current;
    if (panel) panel.scrollTop = panel.scrollHeight;
  }, [chat]);

  useEffect(() => {
    return () => {
      finishAbortRef.current?.abort();
      const current = agentRef.current;
      agentRef.current = null;
      if (current) void current.stop().catch(() => undefined);
    };
  }, []);

  async function start() {
    if (startLockRef.current || agentRef.current) return;
    startLockRef.current = true;
    sessionTurns.current = [];
    setError("");
    setSessionDetails("");
    setIsFinishing(false);
    setStatusMessage("Preparing your voice lesson…");
    setAgentState(AgentState.CONNECTING);
    setIsMuted(false);

    try {
      // Configuration was preloaded before the click. The API key remains server-side.
      const config = runtimeConfig;
      if (!config) throw new Error("Voice agent configuration is not ready. Refresh the page after checking .env.local.");
      // These keys match the exact agent_variables configured in the Sarvam dashboard.
      // Keep all values as strings, as required by the browser SDK's agent-variable payload.
      const agentVariables: Record<string, string> = {
        call_summary: "New tutoring session. No earlier lesson summary is available.",
        student_grade: settings.grade,
        subject_topic: `${settings.subject} curriculum (${settings.board})`,
        tutoring_outcome: `Teach ${settings.subject} at ${settings.grade} level in ${settings.language} using clear examples and checks for understanding. For math calculations, explain one operation per step. Start each step with a spoken cue like First, Next, or So in the lesson language. State the equation and why it follows. Speak the math naturally.`,
        user_name: settings.studentName.trim().slice(0, 60) || "Student",
      };

      const audioInterface = new BrowserAudioInterface(16000);

      const drain = new AudioDrain();
      const finishAbort = new AbortController();
      finishAbortRef.current = finishAbort;
      let finishing = false;
      let cleaningUp = false;
      let endDescription = "The tutor ended this session.";
      let interactionId = "";
      const finishRemote = async () => {
        if (finishing || stopLockRef.current || agentRef.current !== agent) return;
        finishing = true;
        setIsFinishing(true);
        agent.mute();
        setStatusMessage("The session has ended. Finishing audio already received…");
        const result = await drain.finish(finishAbort.signal);
        if (result === "cancelled" || agentRef.current !== agent) return;
        // Only tear down SDK output after its queued audio has had time to play.
        cleaningUp = true;
        await agent.stop().catch(() => undefined);
        if (agentRef.current !== agent) return;
        agentRef.current = null;
        setAgentState(AgentState.IDLE);
        setIsMuted(false);
        setIsFinishing(false);
        setStatusMessage(`${endDescription} Start a new lesson to continue; your chat remains visible.`);
        if (result === "incomplete") setError("The audio stream ended without a completed reply. The text may contain words the tutor could not finish speaking.");
      };

      const agent = new ConversationAgent({
        apiKey: "",
        baseUrl: "/api/sarvam/",
        platform: "browser",
        config: {
          org_id: config.orgId,
          workspace_id: config.workspaceId,
          app_id: config.appId,
          user_identifier: `student-${Date.now()}`,
          user_identifier_type: "custom",
          interaction_type: InteractionType.CALL,
          input_sample_rate: 16000,
          output_sample_rate: 16000,
          initial_language_name: languageName[settings.language] as never,
          agent_variables: agentVariables,
        },
        audioInterface,
        audioCallback: async message => {
          if (agentRef.current !== agent) return;
          drain.packet(message.audio_base64, String(message.status), 16000);
          if (String(message.status) === "failed") setError("Sarvam could not finish generating this spoken reply. Its text may still be visible.");
        },
        telemetryCallback: event => {
          if (agentRef.current !== agent) return;
          const properties = event.properties as Record<string, unknown>;
          if (event.name === "interaction_connected") interactionId = String(properties.interactionId ?? "");
          if (event.name === "user_interrupted") drain.interrupt();
          if (event.name === "ws_disconnected") {
            // Keep only closure metadata, never URLs, credentials or audio.
            const code = typeof properties.code === "number" ? properties.code : undefined;
            setSessionDetails(`Connection closed${code ? ` (code ${code})` : ""}${interactionId ? `. Session: ${interactionId}` : ""}.`);
          }
          if (event.name === "session_ended" && !stopLockRef.current && !cleaningUp) {
            {
              const by = String(properties.initiatedBy ?? "unknown");
              endDescription = by === "agent" ? "Sarvam ended the session." : by === "network" ? "The voice connection closed." : "The voice session ended unexpectedly.";
              const duration = typeof properties.durationMs === "number" ? Math.round(properties.durationMs / 1000) : undefined;
              const reason = typeof properties.reason === "string" ? properties.reason.slice(0, 200) : "not supplied";
              setSessionDetails(`Ended by: ${by}. Reason: ${reason}.${duration !== undefined ? ` Duration: ${duration}s.` : ""}${interactionId ? ` Session: ${interactionId}.` : ""}`);
            }
            void finishRemote();
          }
        },
        stateCallback: (nextState) => {
          if (agentRef.current !== agent || finishing) return;
          setAgentState(nextState);
          if (nextState === AgentState.CONNECTED || nextState === AgentState.LISTENING) {
            setStatusMessage("You’re connected. Ask your question out loud; you can ask follow-ups naturally.");
          }
          if (nextState === AgentState.ERROR) {
            setError("The Sarvam voice session reported an error. Check the agent ID, committed version, language settings, and API key.");
          }
        },
        transcriptCallback: async (message) => {
          const text = cleanMessage(typeof message.content === "string" ? message.content : "");
          if (!text) return;
          // Do not rely on the Role enum being present at runtime in every SDK build.
          // Sarvam transcript roles are documented as Role.USER / Role.BOT, and SDK
          // versions may serialize those values as strings such as "USER" or "BOT".
          const rawRole = String((message as { role?: unknown }).role ?? "")
            .trim()
            .toLowerCase();
          const normalizedRole = rawRole.replace(/[^a-z]/g, "");
          const role: ChatItem["role"] =
            normalizedRole === "user" || normalizedRole.endsWith("user")
              ? "user"
              : "agent";
          if (agentRef.current !== agent) return;
          const last = sessionTurns.current[sessionTurns.current.length - 1];
          if (last?.role === role && last.text === text) return;
          sessionTurns.current = [...sessionTurns.current, { role, text }].slice(-7);
          const item: ChatItem = { id: `msg-${++nextMessageId.current}`, role, text, turns: [...sessionTurns.current] };
          setChat(previous => [...previous, item]);
        },
        startCallback: async () => {
          setStatusMessage("Connected. Start speaking whenever you’re ready.");
        },
        endCallback: async () => {
          // Do not await here: agent.stop() itself invokes this callback.
          if (!finishing && !stopLockRef.current) void finishRemote();
        },
      });

      agentRef.current = agent;
      await agent.start();
      const connected = await agent.waitForConnect(10);
      if (!connected) throw new Error("Timed out connecting to Sarvam. Confirm the agent is committed and the Org, Workspace, and Agent IDs are correct.");
      setStatusMessage("Connected. Ask your question out loud; you can ask follow-ups naturally.");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not start the voice tutor.";
      setError(message);
      setStatusMessage("The lesson did not start. Check the configuration and try again.");
      finishAbortRef.current?.abort();
      const current = agentRef.current;
      agentRef.current = null;
      if (current) await current.stop().catch(() => undefined);
      setAgentState(AgentState.IDLE);
    } finally {
      startLockRef.current = false;
    }
  }

  async function stop() {
    if (stopLockRef.current) return;
    const current = agentRef.current;
    if (!current) {
      setAgentState(AgentState.IDLE);
      return;
    }
    stopLockRef.current = true;
    finishAbortRef.current?.abort();
    setIsFinishing(false);
    setStatusMessage("Ending lesson and releasing the microphone…");
    try {
      await current.stop();
    } catch {
      setError("The session ended with a cleanup warning. The microphone should be released; refresh if the browser still shows it as active.");
    } finally {
      if (agentRef.current === current) agentRef.current = null;
      setAgentState(AgentState.IDLE);
      setIsMuted(false);
      setStatusMessage("Lesson ended. Your conversation history remains visible if you start another lesson.");
      stopLockRef.current = false;
    }
  }

  function toggleMute() {
    const agent = agentRef.current;
    if (!agent) return;
    if (agent.isMuted()) {
      agent.unmute();
      setIsMuted(false);
    } else {
      agent.mute();
      setIsMuted(true);
    }
  }

  const currentStatus = error || statusMessage || (configLoading ? "Loading Sarvam voice agent configuration…" : "");

  return (
    <div className="voice-card">
      <div className="voice-card-top">
        <div className="live-badge"><span className={active ? "live-dot pulse" : "live-dot"} /> {active ? "LIVE LESSON" : "AI TEACHER"}</div>
        <span className="voice-meta">{settings.grade} · {settings.subject}</span>
      </div>

      <div className={`orb-stage ${displayState.tone}`}>
        <div className="orb-shadow" />
        {listening && <><span className="ripple ripple-a" /><span className="ripple ripple-b" /><span className="ripple ripple-c" /></>}
        <div className="orb-halo" />
        <button
          className="voice-orb"
          onClick={active ? () => void stop() : () => void start()}
          disabled={connecting || !runtimeConfig || stopLockRef.current}
          aria-label={active ? "End voice lesson" : "Start voice lesson"}
          title={active ? "End voice lesson" : "Start talking with your AI teacher"}
        >
          <div className="orb-inner">
            {connecting ? <Loader2 className="spin" size={38} /> : speaking ? <Volume2 size={42} /> : active ? <Mic size={42} /> : <Mic size={42} />}
          </div>
        </button>
        {listening && <div className="sound-bars" aria-hidden="true">{Array.from({ length: 9 }).map((_, i) => <i key={i} style={{ animationDelay: `${i * 80}ms` }} />)}</div>}
      </div>

      <div className="voice-status">
        <h2>{displayState.label}</h2>
        <p>{active ? (speaking ? "Listen to your teacher. When the answer finishes, ask a follow-up." : "Go ahead — speak naturally. The tutor will respond in voice.") : "Tap the large microphone to start a live voice conversation."}</p>
      </div>

      <div className="voice-controls">
        {active ? <>
          <button className="round-control" onClick={toggleMute} disabled={isFinishing} title={isMuted ? "Unmute microphone" : "Mute microphone"} aria-label={isMuted ? "Unmute microphone" : "Mute microphone"}>{isMuted ? <MicOff size={19} /> : <Mic size={19} />}</button>
          <button className="end-button" onClick={() => void stop()} disabled={stopLockRef.current}><PhoneOff size={17} /> End lesson</button>
          <div className="round-control ghost" title="Conversation history"><MessageCircle size={18} /></div>
        </> : <button className="start-button" onClick={() => void start()} disabled={connecting || configLoading || !runtimeConfig}>{configLoading ? "Preparing…" : connecting ? "Connecting…" : runtimeConfig ? "Start voice lesson" : "Check configuration"}<span><Mic size={18} /></span></button>}
      </div>

      {currentStatus && <div className={error ? "error-box" : "session-status"} role={error ? "alert" : "status"}>{error && <AlertCircle size={14} />}<span>{currentStatus}</span></div>}

      {sessionDetails && <details className="session-status"><summary>Session details</summary><p>{sessionDetails}</p></details>}

      <div ref={conversationPanelRef} className="conversation-panel" aria-live="polite">
        <div className="conversation-heading"><MessageCircle size={16} /><span>Conversation history</span><span className="conversation-hint">This visit</span></div>
        {chat.length === 0 ? (
          <div className="conversation-empty">Your spoken questions and your teacher’s replies will appear here throughout the lesson.</div>
        ) : (
          <div className="conversation-history">
            {chat.map((message) => (
              <div key={message.id} className={`conversation-item ${message.role}`}>
                <div className="conversation-role">{message.role === "user" ? "💬 YOU ASKED" : "🧑‍🏫 AI TEACHER"}</div>
                {message.role === "agent" ? <TutorReply text={message.text} turns={message.turns} /> : <p>{message.text}</p>}
              </div>
            ))}
          </div>
        )}
      </div>
      <p className="voice-footnote">Audio is captured and played by Sarvam’s live session SDK. The app does not create a second audio player for the same answer.</p>
    </div>
  );
}
