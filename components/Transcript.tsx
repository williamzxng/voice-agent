import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowDown, MessageSquareText, MessagesSquare } from "lucide-react";
import type { Message } from "../lib/voice";

type Props = { messages: (Message & { interrupted?: boolean })[]; empty?: string; streaming?: boolean; children: ReactNode };

export function Transcript({ messages, empty = "Your conversation will appear here", streaming, children }: Props) {
  const log = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  useEffect(() => {
    if (!messages.length) setFollowing(true);
    if (log.current && following) log.current.scrollTop = log.current.scrollHeight;
  }, [messages, following]);

  return (
    <section className="transcript relative flex w-full flex-col" aria-label="Transcript">
      <div className="flex items-center justify-between border-b border-pink-100 py-3 pr-3 pl-5 sm:pr-4 sm:pl-6">
        <h2 className="flex items-center gap-2.5 text-base font-semibold tracking-tight">
          <MessageSquareText size={18} className="text-accent" /> Transcript
        </h2>
        {children}
      </div>
      <div ref={log} role="log" aria-label="Conversation" tabIndex={0}
        className="min-h-0 flex-1 overflow-y-auto rounded-b-[22px] focus-visible:outline-highlight"
        onScroll={event => {
          const box = event.currentTarget;
          setFollowing(box.scrollHeight - box.clientHeight - box.scrollTop < 24);
        }}>
        {!messages.length ? (
          <div className="empty flex h-full flex-col items-center justify-center gap-3 px-4 text-center text-sm">
            <MessagesSquare size={32} strokeWidth={1.5} aria-hidden />
            {empty}
          </div>
        ) : (
          <div className="space-y-4 p-5 sm:px-6">
            {messages.map(({ role, content, interrupted }, index) => (
              <div key={index} className="flex flex-col gap-0.5 text-[15px] leading-relaxed sm:flex-row sm:gap-4">
                <span className={'shrink-0 text-[13px] font-semibold sm:w-18 sm:text-[15px] ' + (role === "assistant" ? "text-accent" : "")}>
                  {role === "user" ? "You" : "Assistant"}
                </span>
                <p className="whitespace-pre-wrap wrap-anywhere">
                  {interrupted ? <em className="hint">Interrupted</em> :
                    content || (streaming ? "Transcribing…" : "Transcript unavailable.")}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
      {!following && messages.length > 0 && (
        <button onClick={() => setFollowing(true)}
          className="absolute right-4 bottom-3 flex items-center gap-1 rounded-full border border-pink-200 bg-white px-3 py-2 text-xs font-semibold text-accent shadow-sm">
          <ArrowDown size={14} /> Latest
        </button>
      )}
    </section>
  );
}
