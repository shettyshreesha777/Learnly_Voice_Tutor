"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Mic, MicOff, PhoneOff, Volume2, Loader2, MessageCircle, AlertCircle } from "lucide-react";
import {
  AgentState,
  ConversationAgent,
  InteractionType,
} from "sarvam-conv-ai-sdk/browser";
import { TutorAudio } from "@/lib/voice/tutor-audio";
import type { PlaybackPhase } from "@/lib/voice/buffered-playback";

type Language = "English" | "Hindi" | "Kannada";
type Props = { settings: { board: string; grade: string; subject: string; language: Language; studentName: string } };
type ChatItem = { id: string; role: "user" | "agent"; text: string };
type RuntimeConfig = {
  orgId: string;
  workspaceId: string;
  appId: string;
};

function cleanMessage(text: string) {
  return text
    .replace(/<\/?(?:female|male|warm|encouraging|friendly|teacher|calm|patient)[^>]*>/gi, "")
    .replace(/\[(?:female|male|warm|encouraging|friendly|teacher|calm|patient)[^\]]*\]/gi, "")
    .replace(/\s{2,}/g, " ")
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
  const [statusMessage, setStatusMessage] = useState("");
  const [runtimeConfig, setRuntimeConfig] = useState<RuntimeConfig | null>(null);
  const [configLoading, setConfigLoading] = useState(true);
  const [isStarting, setIsStarting] = useState(false);
  const [isStopping, setIsStopping] = useState(false);
  const [isGreeting, setIsGreeting] = useState(true);
  const agentRef = useRef<ConversationAgent | null>(null);
  const audioRef = useRef<TutorAudio | null>(null);
  const mountedRef = useRef(true);
  const [playbackPhase, setPlaybackPhase] = useState<PlaybackPhase>("idle");
  const startLockRef = useRef(false);
  const stopLockRef = useRef(false);
  const nextMessageId = useRef(0);
  const conversationPanelRef = useRef<HTMLDivElement | null>(null);

  const active = agentState === AgentState.CONNECTED || agentState === AgentState.LISTENING || agentState === AgentState.SPEAKING;
  const connecting = configLoading || agentState === AgentState.CONNECTING || isStarting;
  const speaking = playbackPhase === "speaking";
  const buffering = playbackPhase === "buffering";
  const listening = active && !isGreeting && !speaking && !buffering;

  const displayState = useMemo(() => {
    if (configLoading) return { label: "Preparing your teacher…", tone: "connecting" };
    if (connecting) return { label: "Connecting to your teacher…", tone: "connecting" };
    if (isGreeting && !speaking && active) return { label: "Preparing your teacher’s introduction…", tone: "connecting" };
    if (buffering) return { label: "Taking a moment before replying…", tone: "connecting" };
    if (speaking) return { label: "Your teacher is speaking", tone: "speaking" };
    if (listening || active) return { label: "I’m listening", tone: "listening" };
    if (agentState === AgentState.ERROR) return { label: "Connection needs attention", tone: "idle" };
    return { label: "Ready when you are", tone: "idle" };
  }, [configLoading, connecting, buffering, speaking, listening, active, agentState, isGreeting]);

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
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const current = agentRef.current;
      agentRef.current = null;
      const audio = audioRef.current;
      audioRef.current = null;
      if (audio) void audio.stop().catch(() => undefined);
      if (current) void current.stop().catch(() => undefined);
    };
  }, []);

  async function start() {
    if (startLockRef.current || stopLockRef.current || agentRef.current) return;
    startLockRef.current = true;
    setIsStarting(true);
    setError("");
    setStatusMessage("Preparing your voice lesson…");
    setAgentState(AgentState.CONNECTING);
    setIsMuted(false);
    setIsGreeting(true);
    let sessionAudio: TutorAudio | null = null;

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
        tutoring_outcome: `Help the student understand ${settings.subject} at ${settings.grade} level using clear, age-appropriate explanations, examples, and checks for understanding. Use ${settings.language}.`,
        user_name: settings.studentName.trim().slice(0, 60) || "Student",
      };

      const audioInterface = new TutorAudio(
        (phase) => { if (mountedRef.current && audioRef.current === audioInterface) setPlaybackPhase(phase); },
        (cause) => {
          if (mountedRef.current && audioRef.current === audioInterface) {
            setError(cause.message);
            void stop();
          }
        },
        () => {
          if (mountedRef.current && audioRef.current === audioInterface) {
            setIsGreeting(false);
            setStatusMessage("Your microphone is ready. Ask your question whenever you’re ready.");
          }
        },
      );
      sessionAudio = audioInterface;
      audioRef.current = audioInterface;
      setStatusMessage("Preparing your microphone and speakers before the introduction…");
      // Finish microphone acquisition and output warmup BEFORE starting the server greeting.
      await audioInterface.prepare();
      if (!mountedRef.current || audioRef.current !== audioInterface) return;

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
        audioCallback: async (message) => {
          if (!mountedRef.current || audioRef.current !== audioInterface) return;
          if (message.status === "completed") audioInterface.complete();
          if (message.status === "failed") {
            setError("The tutor could not finish generating the audio. Please start a new lesson.");
            void stop();
          }
        },
        stateCallback: (nextState) => {
          if (!mountedRef.current || audioRef.current !== audioInterface) return;
          setAgentState(nextState);
          if (nextState === AgentState.CONNECTED || nextState === AgentState.LISTENING) {
            setStatusMessage(audioInterface.isIntroducing
              ? "Your microphone opens once the complete introduction has finished playing."
              : "You’re connected. Ask your question out loud; you can ask follow-ups naturally.");
          }
          if (nextState === AgentState.ERROR) {
            setError("The Sarvam voice session reported an error. Check the agent ID, committed version, language settings, and API key.");
            void stop();
          }
        },
        transcriptCallback: async (message) => {
          if (!mountedRef.current || audioRef.current !== audioInterface) return;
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
          setChat((previous) => {
            const last = previous[previous.length - 1];
            // Some transports may deliver the same finalized transcript more than once.
            // Drop only adjacent exact duplicates; new turns remain in the history.
            if (last?.role === role && last.text === text) return previous;
            return [...previous, { id: `msg-${++nextMessageId.current}`, role, text }];
          });
        },
        startCallback: async () => {
          if (!mountedRef.current || audioRef.current !== audioInterface) return;
          setStatusMessage("Preparing the introduction before opening your microphone…");
        },
        endCallback: async () => {
          if (audioRef.current !== audioInterface) return;
          await audioInterface.stop().catch(() => undefined);
          if (!mountedRef.current || audioRef.current !== audioInterface) return;
          if (stopLockRef.current) return;
          setAgentState(AgentState.IDLE);
          setIsMuted(false);
          agentRef.current = null;
          audioRef.current = null;
        },
      });

      agentRef.current = agent;
      await agent.start();
      const connected = await agent.waitForConnect(10);
      if (!mountedRef.current || audioRef.current !== audioInterface) return;
      if (!connected) throw new Error("Timed out connecting to Sarvam. Confirm the agent is committed and the Org, Workspace, and Agent IDs are correct.");
      setStatusMessage(audioInterface.isIntroducing
        ? "Your microphone opens once the complete introduction has finished playing."
        : "Connected. Ask your question out loud; you can ask follow-ups naturally.");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Could not start the voice tutor.";
      if (mountedRef.current) {
        setError(message);
        setStatusMessage("The lesson did not start. Check the configuration and try again.");
      }
      const current = agentRef.current;
      agentRef.current = null;
      if (current) await current.stop().catch(() => undefined);
      if (sessionAudio) await sessionAudio.stop().catch(() => undefined);
      if (audioRef.current === sessionAudio) audioRef.current = null;
      if (mountedRef.current) setAgentState(AgentState.IDLE);
    } finally {
      startLockRef.current = false;
      if (mountedRef.current) setIsStarting(false);
    }
  }

  async function stop() {
    if (stopLockRef.current) return;
    stopLockRef.current = true;
    if (mountedRef.current) setIsStopping(true);
    const current = agentRef.current;
    const audio = audioRef.current;
    // Cancel delayed audio immediately, before waiting for network cleanup.
    audio?.cancel();
    if (mountedRef.current) setStatusMessage("Ending lesson and releasing the microphone…");
    try {
      if (current) await current.stop();
    } catch {
      if (mountedRef.current) setError("The session ended with a cleanup warning. The microphone should be released; refresh if the browser still shows it as active.");
    } finally {
      if (audio) await audio.stop().catch(() => undefined);
      if (audioRef.current === audio) audioRef.current = null;
      if (agentRef.current === current) agentRef.current = null;
      stopLockRef.current = false;
      if (mountedRef.current) {
        setAgentState(AgentState.IDLE);
        setIsMuted(false);
        setIsStopping(false);
        setStatusMessage("Lesson ended. Your conversation history remains visible if you start another lesson.");
      }
    }
  }

  function toggleMute() {
    const agent = agentRef.current;
    if (!agent) return;
    if (agent.isMuted()) {
      agent.unmute();
      audioRef.current?.setMuted(false);
      setIsMuted(false);
    } else {
      agent.mute();
      audioRef.current?.setMuted(true);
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
        <p>{active ? (isGreeting ? "Your microphone opens after the introduction finishes." : speaking ? "Listen to your teacher. When the answer finishes, ask a follow-up." : buffering ? "Your teacher is preparing the complete reply. Take your time." : "Go ahead — speak naturally. The tutor will respond in voice.") : "Tap the large microphone to start a live voice conversation."}</p>
      </div>

      <div className="voice-controls">
        {active ? <>
          <button className="round-control" onClick={toggleMute} disabled={isGreeting} title={isGreeting ? "Microphone opens after the introduction" : isMuted ? "Unmute microphone" : "Mute microphone"} aria-label={isGreeting ? "Microphone opens after the introduction" : isMuted ? "Unmute microphone" : "Mute microphone"}>{isMuted || isGreeting ? <MicOff size={19} /> : <Mic size={19} />}</button>
          <button className="end-button" onClick={() => void stop()} disabled={stopLockRef.current}><PhoneOff size={17} /> End lesson</button>
          <div className="round-control ghost" title="Conversation history"><MessageCircle size={18} /></div>
        </> : <button className="start-button" onClick={() => void start()} disabled={connecting || isStopping || configLoading || !runtimeConfig}>{isStopping ? "Ending lesson…" : configLoading ? "Preparing…" : connecting ? "Connecting…" : runtimeConfig ? "Start voice lesson" : "Check configuration"}<span><Mic size={18} /></span></button>}
      </div>

      {currentStatus && <div className={error ? "error-box" : "session-status"} role={error ? "alert" : "status"}>{error && <AlertCircle size={14} />}<span>{currentStatus}</span></div>}

      <div ref={conversationPanelRef} className="conversation-panel" aria-live="polite">
        <div className="conversation-heading"><MessageCircle size={16} /><span>Conversation history</span><span className="conversation-hint">This visit</span></div>
        {chat.length === 0 ? (
          <div className="conversation-empty">Your spoken questions and your teacher’s replies will appear here throughout the lesson.</div>
        ) : (
          <div className="conversation-history">
            {chat.map((message) => (
              <div key={message.id} className={`conversation-item ${message.role}`}>
                <div className="conversation-role">{message.role === "user" ? "💬 YOU ASKED" : "🧑‍🏫 AI TEACHER"}</div>
                <p>{message.text}</p>
              </div>
            ))}
          </div>
        )}
      </div>
      <p className="voice-footnote">Your teacher prepares each complete reply before speaking. After the introduction, you can interrupt to ask a follow-up.</p>
    </div>
  );
}
