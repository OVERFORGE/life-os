"use client";

import React, { useState, useRef, useEffect } from "react";
import { ArrowUp, Check, ChevronDown, Mic, Square } from "lucide-react";
import { motion } from "framer-motion";

export interface ComposerModelOption {
  id: string;
  label: string;
  shortLabel: string;
  hint?: string;
}

type Props = {
  onSend: (text: string) => void;
  loading: boolean;
  isStreaming?: boolean;
  onStopGeneration?: () => void;
  onVoiceClick?: () => void;
  layoutId?: string;
  initialText?: string;
  autoFocus?: boolean;
  models?: ComposerModelOption[];
  selectedModel?: string;
  onSelectModel?: (modelId: string) => void;
};

export default function ChatInput({
  onSend,
  loading,
  isStreaming,
  onStopGeneration,
  onVoiceClick,
  layoutId,
  initialText,
  autoFocus,
  models,
  selectedModel,
  onSelectModel,
}: Props) {
  const [text, setText] = useState(initialText || "");
  const [prevInitialText, setPrevInitialText] = useState(initialText);
  const [isModelMenuOpen, setIsModelMenuOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modelMenuRef = useRef<HTMLDivElement>(null);

  if (initialText !== prevInitialText) {
    setPrevInitialText(initialText);
    if (initialText) {
      setText(initialText);
    }
  }

  useEffect(() => {
    if (!isModelMenuOpen) return;
    function handleOutside(e: MouseEvent) {
      if (modelMenuRef.current && !modelMenuRef.current.contains(e.target as Node)) {
        setIsModelMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [isModelMenuOpen]);

  useEffect(() => {
    if (initialText && textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height = `${Math.min(
        textareaRef.current.scrollHeight,
        140
      )}px`;
    }
  }, [initialText]);

  useEffect(() => {
    if (autoFocus && textareaRef.current) {
      textareaRef.current.focus();
    }
  }, [autoFocus]);

  function handleSend() {
    if (!text.trim() || loading) return;
    onSend(text);
    setText("");
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  const activeModel = models?.find((m) => m.id === selectedModel) || models?.[0];

  return (
    <div className="w-full px-4 sm:px-6 pb-5 pt-2 flex-shrink-0 z-10">
      <div className="max-w-[900px] mx-auto">
        <motion.div
          layoutId={layoutId || "aven-command-box-shell"}
          transition={{ type: "spring", stiffness: 350, damping: 30 }}
          className="flex flex-col rounded-2xl bg-[#17171A] border border-[#26272E] focus-within:border-[#D98B2B]/45 transition-all shadow-[0_8px_30px_rgba(0,0,0,0.4)]"
        >
          <textarea
            ref={textareaRef}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = `${Math.min(
                e.target.scrollHeight,
                140
              )}px`;
            }}
            onKeyDown={handleKeyDown}
            placeholder="Ask Aven anything..."
            rows={1}
            style={{ maxHeight: "140px" }}
            className="w-full bg-transparent resize-none text-[15px] text-[#F7F5F0] placeholder:text-[#6E6B63] px-4 pt-3.5 pb-2 outline-none custom-h-scrollbar leading-relaxed"
          />

          <div className="px-3 pb-2.5 pt-1 flex items-center justify-between gap-2">
            {/* Left: Minimal Inline Model Switcher */}
            <div ref={modelMenuRef} className="relative flex items-center">
              {models && models.length > 0 && onSelectModel && activeModel && (
                <>
                  <button
                    type="button"
                    onClick={() => setIsModelMenuOpen((prev) => !prev)}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[12px] font-medium text-[#9A978F] hover:text-[#F7F5F0] hover:bg-[#23242A]/80 transition-colors cursor-pointer"
                    title="Switch assistant model"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-[#D98B2B]/80 shrink-0" />
                    <span className="truncate max-w-[160px]">{activeModel.shortLabel}</span>
                    <ChevronDown
                      size={12}
                      className={`text-[#85827A] transition-transform ${isModelMenuOpen ? "rotate-180" : ""}`}
                    />
                  </button>

                  {isModelMenuOpen && (
                    <div className="absolute bottom-10 left-0 w-64 rounded-2xl bg-[#17171A] border border-[#2A2B32] shadow-2xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                      <div className="px-2.5 py-1 text-[10px] font-mono uppercase tracking-wider text-[#85827A]">
                        Model
                      </div>
                      {models.map((model) => {
                        const isSelected = model.id === activeModel.id;
                        return (
                          <button
                            key={model.id}
                            type="button"
                            onClick={() => {
                              onSelectModel(model.id);
                              setIsModelMenuOpen(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 text-left px-3 py-2 rounded-xl transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-[#D98B2B]/15 text-[#F7F5F0]"
                                : "text-[#C5C2BA] hover:bg-[#1E1F24] hover:text-[#F7F5F0]"
                            }`}
                          >
                            <div className="min-w-0">
                              <div className={`text-xs font-medium truncate ${isSelected ? "text-[#ffb86c]" : ""}`}>
                                {model.label}
                              </div>
                              {model.hint && (
                                <div className="text-[11px] text-[#85827A] truncate">
                                  {model.hint}
                                </div>
                              )}
                            </div>
                            {isSelected && <Check size={13} className="text-[#ffb86c] shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}
            </div>

            {/* Right: Voice Mic + Send/Stop */}
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onVoiceClick}
                disabled={loading}
                title="Voice input (local & private)"
                className="relative w-8 h-8 rounded-xl hover:bg-[#23242A] text-[#9A978F] hover:text-[#F7F5F0] flex items-center justify-center transition-colors cursor-pointer"
              >
                <Mic size={16} />
                <span
                  className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#6B8E7B]"
                  title="Local private audio"
                />
              </button>

              {isStreaming && onStopGeneration ? (
                <button
                  type="button"
                  onClick={onStopGeneration}
                  className="w-8 h-8 rounded-xl bg-[#23242A] hover:bg-[#2E3038] border border-[#D98B2B]/50 text-[#ffb86c] flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                  title="Stop generation"
                  aria-label="Stop generation"
                >
                  <Square size={14} className="fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={loading || !text.trim()}
                  className="w-8 h-8 rounded-xl bg-[#D98B2B] hover:bg-[#EAA13F] disabled:opacity-35 text-[#111113] flex items-center justify-center transition-all active:scale-95 cursor-pointer"
                  title="Send message"
                >
                  <ArrowUp size={16} className="stroke-[2.5]" />
                </button>
              )}
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
