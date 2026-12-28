"use client";

import React, { useState, useRef, useEffect } from "react";
import {
  ArrowDown,
  ArrowLeft,
  History,
  Plus,
  Sparkles,
  Trash2,
  Edit2,
  Check,
  X,
  EyeOff,
} from "lucide-react";

import ChatInput from "./ChatInput";
import ChatMessage from "./ChatMessage";
import RealtimeVoiceModal from "../voice/RealtimeVoiceModal";
import { useConversations } from "./useConversations";
import { useChat } from "./useChat";

interface ChatContainerProps {
  onBackToCockpit?: () => void;
  initialMessage?: string;
  autoFocusInput?: boolean;
}

export default function ChatContainer({
  onBackToCockpit,
  initialMessage,
  autoFocusInput,
}: ChatContainerProps = {}) {
  const {
    conversations,
    activeConversationId,
    setActiveConversationId,
    createConversation,
    deleteConversation,
    renameConversation,
    searchQuery,
    setSearchQuery,
    refreshConversations,
  } = useConversations();

  const [isPrivateMode, setIsPrivateMode] = useState(false);
  const activeConversation = conversations.find(
    (c) => c.conversationId === activeConversationId
  );
  const isPrivateChat = Boolean(activeConversation?.incognito) || isPrivateMode;

  const {
    messages,
    sendMessage,
    stopGeneration,
    loading,
    isStreaming,
    selectedModel,
    setSelectedModel,
    submitTaskDraft,
    reload,
  } = useChat({
    conversationId: activeConversationId,
    incognito: isPrivateChat,
    onMessageSent: refreshConversations,
  });

  const initialSendTriggeredRef = useRef(false);
  useEffect(() => {
    if (initialMessage && !initialSendTriggeredRef.current) {
      initialSendTriggeredRef.current = true;
      sendMessage(initialMessage);
    }
  }, [initialMessage, sendMessage]);

  const AVEN_MODELS = [
    { id: "openai/gpt-oss-120b", label: "GPT OSS 120B", shortLabel: "GPT OSS 120B", hint: "Flagship reasoning" },
    { id: "qwen/qwen3.8-27b", label: "Qwen 3.8 27B", shortLabel: "Qwen 3.8 27B", hint: "Fast & balanced" },
    { id: "openai/gpt-oss-20b", label: "GPT OSS 20B", shortLabel: "GPT OSS 20B", hint: "Instant replies" },
  ];

  const [isHistoryPopoverOpen, setIsHistoryPopoverOpen] = useState(false);
  const [showScrollButton, setShowScrollButton] = useState(false);
  const [isVoiceOpen, setIsVoiceOpen] = useState(false);
  const [editingConvId, setEditingConvId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const historyPopoverRef = useRef<HTMLDivElement>(null);

  // Close popovers on click outside
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        historyPopoverRef.current &&
        !historyPopoverRef.current.contains(e.target as Node)
      ) {
        setIsHistoryPopoverOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    messagesEndRef.current?.scrollIntoView({ behavior });
  };

  useEffect(() => {
    if (!showScrollButton) {
      scrollToBottom();
    }
  }, [messages]);

  useEffect(() => {
    scrollToBottom("auto");
  }, []);

  const handleScroll = () => {
    if (!scrollContainerRef.current) return;
    const { scrollTop, scrollHeight, clientHeight } = scrollContainerRef.current;
    const isScrolledUp = scrollHeight - scrollTop - clientHeight > 100;
    setShowScrollButton(isScrolledUp);
  };

  return (
    <div className="h-full w-full flex flex-col bg-[#111113] overflow-hidden relative text-[#F7F5F0]">
      {/* ========================================================================= */}
      {/* MINIMAL QUIET HEADER                                                      */}
      {/* ========================================================================= */}
      <header className="px-5 py-2.5 border-b border-[#23242A]/70 flex items-center justify-between flex-shrink-0 relative z-30 bg-[#111113]">
        {/* Left: Clean Brand Title (No Orb) */}
        <div className="flex items-center gap-2.5">
          {onBackToCockpit && (
            <button
              type="button"
              onClick={onBackToCockpit}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg hover:bg-[#1E1F24] text-xs text-[#85827A] hover:text-[#F7F5F0] transition-colors cursor-pointer mr-0.5 group"
              title="Return to Cockpit overview"
            >
              <ArrowLeft size={13} className="text-[#85827A] group-hover:text-[#ffb86c] transition-colors" />
              <span className="hidden sm:inline">Cockpit</span>
            </button>
          )}

          <h1 className="text-[15px] font-semibold tracking-tight text-[#F7F5F0]">Aven</h1>
          {isPrivateChat && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#D98B2B]/12 border border-[#D98B2B]/30 text-[11px] font-medium text-[#ffb86c]">
              <EyeOff size={10} />
              <span>Private</span>
            </span>
          )}
        </div>

        {/* Right Actions: Minimal History, Private Chat, New Chat */}
        <div className="flex items-center gap-1">
          {/* History Popover Button */}
          <div ref={historyPopoverRef} className="relative">
            <button
              type="button"
              onClick={() => setIsHistoryPopoverOpen(!isHistoryPopoverOpen)}
              className={`h-8 flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                isHistoryPopoverOpen
                  ? "bg-[#1E1F24] text-[#ffb86c]"
                  : "text-[#A3A098] hover:text-[#F7F5F0] hover:bg-[#1E1F24]"
              }`}
            >
              <History size={14} className={isHistoryPopoverOpen ? "text-[#ffb86c]" : "text-[#85827A]"} />
              <span>History</span>
            </button>

            {/* Collapsible History Popover */}
            {isHistoryPopoverOpen && (
              <div className="absolute right-0 top-10 w-80 rounded-2xl bg-[#17171A] border border-[#23242A] shadow-2xl p-2 z-50 flex flex-col gap-1 animate-in fade-in zoom-in-95 duration-150">
                <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[#23242A]">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-[#85827A]">
                    Recent Conversations
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      createConversation();
                      setIsHistoryPopoverOpen(false);
                    }}
                    className="text-[10px] font-mono text-[#ffb86c] hover:underline cursor-pointer flex items-center gap-1"
                  >
                    <Plus size={11} />
                    <span>New</span>
                  </button>
                </div>

                <div className="max-h-72 overflow-y-auto custom-h-scrollbar flex flex-col gap-1 pr-1">
                  {conversations.length === 0 ? (
                    <div className="px-3 py-4 text-center text-xs text-[#85827A] font-mono">
                      No previous sessions
                    </div>
                  ) : (
                    conversations.map((conv) => {
                      const isActive = activeConversationId === conv.conversationId;
                      const isEditing = editingConvId === conv.conversationId;
                      const dateTimestamp = conv.lastMessageAt || conv.createdAt;

                      if (isEditing) {
                        return (
                          <div
                            key={conv.conversationId}
                            className="flex items-center gap-1.5 p-2 rounded-xl bg-[#111113] border border-[#23242A]"
                          >
                            <input
                              type="text"
                              value={editTitle}
                              onChange={(e) => setEditTitle(e.target.value)}
                              className="flex-1 bg-transparent text-xs text-[#F7F5F0] outline-none font-mono"
                              autoFocus
                              onKeyDown={(e) => {
                                if (e.key === "Enter") {
                                  renameConversation(conv.conversationId, editTitle);
                                  setEditingConvId(null);
                                }
                              }}
                            />
                            <button
                              type="button"
                              onClick={() => {
                                renameConversation(conv.conversationId, editTitle);
                                setEditingConvId(null);
                              }}
                              className="text-[#6B8E7B] hover:text-[#86ad98] p-1"
                            >
                              <Check size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingConvId(null)}
                              className="text-[#85827A] hover:text-[#F7F5F0] p-1"
                            >
                              <X size={13} />
                            </button>
                          </div>
                        );
                      }

                      return (
                        <div
                          key={conv.conversationId}
                          className={`group flex items-center justify-between p-2 rounded-xl transition-all cursor-pointer ${
                            isActive
                              ? "bg-[#ffb86c]/15 text-[#ffb86c] font-medium"
                              : "hover:bg-[#1E1F24] text-[#C5C2BA] hover:text-[#F7F5F0]"
                          }`}
                          onClick={() => {
                            setActiveConversationId(conv.conversationId);
                            setIsHistoryPopoverOpen(false);
                          }}
                        >
                          <div className="flex flex-col min-w-0 pr-2">
                            <span className="text-xs truncate">{conv.title || "Untitled Chat"}</span>
                            <span className="text-[10px] font-mono text-[#85827A] mt-0.5">
                              {isActive
                                ? "Active · Today"
                                : dateTimestamp
                                ? new Date(dateTimestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                                : "Archived"}
                            </span>
                          </div>

                          <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setEditingConvId(conv.conversationId);
                                setEditTitle(conv.title || "");
                              }}
                              className="p-1 hover:text-[#ffb86c] text-[#85827A] transition"
                            >
                              <Edit2 size={12} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteConversation(conv.conversationId);
                              }}
                              className="p-1 hover:text-[#E85656] text-[#85827A] transition"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Private Chat (Temporary / Incognito) Toggle */}
          <button
            type="button"
            aria-pressed={isPrivateChat}
            onClick={async () => {
              if (isPrivateChat) {
                setIsPrivateMode(false);
                if (activeConversation?.incognito) {
                  await createConversation("New Conversation", { incognito: false });
                }
              } else {
                setIsPrivateMode(true);
                await createConversation("Private Chat", { incognito: true });
              }
            }}
            className={`h-8 flex items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
              isPrivateChat
                ? "bg-[#D98B2B]/15 border border-[#D98B2B]/35 text-[#ffb86c]"
                : "text-[#A3A098] hover:text-[#F7F5F0] hover:bg-[#1E1F24]"
            }`}
            title="Private chat — nothing here is saved to your memory"
          >
            <EyeOff size={13} />
            <span className="hidden sm:inline">Private</span>
          </button>

          <div className="h-4 w-px bg-[#23242A] mx-1 hidden sm:block" />

          {/* New Chat Button */}
          <button
            type="button"
            onClick={() => {
              setIsPrivateMode(false);
              void createConversation("New Conversation", { incognito: false });
            }}
            className="h-8 flex items-center gap-1.5 px-3 rounded-lg bg-[#1A1A1E] hover:bg-[#23242A] border border-[#2B2C33] text-xs font-medium text-[#F7F5F0] transition-colors cursor-pointer"
          >
            <Plus size={13} className="text-[#ffb86c]" />
            <span>New chat</span>
          </button>
        </div>
      </header>

      {/* ========================================================================= */}
      {/* CONVERSATION STREAM (Centered Calm Canvas, +17% wider)                    */}
      {/* ========================================================================= */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 custom-h-scrollbar relative"
      >
        <div className="max-w-[900px] mx-auto flex flex-col gap-6 pb-6">
          {messages.length === 0 ? (
            <div className="flex flex-col items-center justify-center text-center py-20 animate-in fade-in duration-300">
              <div className="w-10 h-10 rounded-2xl bg-[#17171A] border border-[#23242A] flex items-center justify-center mb-4">
                <Sparkles size={17} className="text-[#ffb86c]" />
              </div>

              <h2 className="text-lg font-semibold tracking-tight text-[#F7F5F0] mb-1.5">
                How can I help today?
              </h2>
              <p className="text-sm text-[#85827A] max-w-md leading-relaxed mb-8">
                Ask about your schedule, goals, habits, or anything you&apos;ve shared with Aven.
              </p>

              {/* Starter Prompt Suggestions */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-2xl">
                {[
                  "What's my most critical focus priority today?",
                  "Protect my afternoon from calendar meeting spillover",
                  "Audit my 14-day rolling habit compliance",
                  "Schedule a 90m deep architecture block",
                ].map((prompt, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => sendMessage(prompt)}
                    className="p-3 rounded-xl bg-[#17171A] border border-[#23242A] hover:border-[#ffb86c]/50 text-left text-xs text-[#C5C2BA] hover:text-[#F7F5F0] transition-all cursor-pointer shadow-sm group"
                  >
                    <span className="block truncate font-medium group-hover:text-[#ffb86c] transition-colors">
                      {prompt}
                    </span>
                    <span className="block text-[10px] font-mono text-[#85827A] mt-1">
                      Execute prompt →
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m, i) => (
              <ChatMessage
                key={m.id || m.requestId || `msg_${i}`}
                role={m.role}
                content={m.content}
                statusPhase={m.statusPhase}
                turnStatus={m.turnStatus}
                errorMessage={m.errorMessage}
                toolActivities={m.toolActivities}
                confirmation={m.confirmation}
                missingConnection={m.missingConnection}
                taskCard={m.taskCard}
                onConfirm={(actionId, confirmed) => {
                  sendMessage(confirmed ? "Yes, confirm." : "No, cancel.");
                }}
                onConnect={(providerId) => {
                  window.location.href = "/settings/connections";
                }}
                onRetry={(() => {
                  const prevUser = [...messages.slice(0, i)].reverse().find((x) => x.role === "user");
                  return prevUser?.content ? () => sendMessage(prevUser.content) : undefined;
                })()}
                onTaskDraftAction={submitTaskDraft}
              />
            ))
          )}
          <div ref={messagesEndRef} />
        </div>
      </div>

      {/* Floating Scroll-to-Bottom Button */}
      {showScrollButton && (
        <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-20">
          <button
            type="button"
            onClick={() => scrollToBottom()}
            className="w-8 h-8 bg-[#17171A]/90 hover:bg-[#23242A] backdrop-blur-md rounded-full flex items-center justify-center border border-[#23242A] shadow-2xl text-[#ffb86c] transition-all transform hover:scale-105 cursor-pointer"
            title="Scroll to latest message"
          >
            <ArrowDown size={14} />
          </button>
        </div>
      )}

      {/* ========================================================================= */}
      {/* DOCKED MESSAGE COMPOSER                                                   */}
      {/* ========================================================================= */}
      {isPrivateChat && (
        <div className="px-4 sm:px-6 pb-1.5">
          <div className="max-w-[900px] mx-auto px-3.5 py-2 rounded-xl bg-[#D98B2B]/12 border border-[#D98B2B]/35 flex items-center justify-between gap-2 text-xs text-[#F7F5F0]">
            <div className="flex items-center gap-2">
              <EyeOff size={13} className="text-[#ffb86c] shrink-0" />
              <span>Private chat — nothing here is saved to your memory.</span>
            </div>
            <button
              type="button"
              onClick={async () => {
                setIsPrivateMode(false);
                await createConversation("New Conversation", { incognito: false });
              }}
              className="text-[11px] text-[#ffb86c] hover:underline cursor-pointer shrink-0"
            >
              Exit private chat
            </button>
          </div>
        </div>
      )}
      <ChatInput
        onSend={sendMessage}
        loading={loading}
        isStreaming={isStreaming}
        onStopGeneration={stopGeneration}
        onVoiceClick={() => setIsVoiceOpen(true)}
        layoutId="aven-command-box-shell"
        initialText=""
        autoFocus={autoFocusInput}
        models={AVEN_MODELS}
        selectedModel={selectedModel}
        onSelectModel={setSelectedModel}
      />

      {/* Full-Duplex Realtime Voice Call Overlay Modal */}
      <RealtimeVoiceModal
        isOpen={isVoiceOpen}
        onClose={() => setIsVoiceOpen(false)}
        conversationId={activeConversationId}
        onMessageSent={() => {
          refreshConversations();
          reload();
        }}
      />
    </div>
  );
}
