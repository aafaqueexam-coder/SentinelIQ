import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  getGetAiConversationMessagesQueryKey, getGetAiConversationMessagesQueryOptions, getListAiConversationsQueryKey,
  useGetAiConversationMessages, useSendAiMessage,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { ChatMessage } from "@/components/chat/chat-message";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { apiErrorMessage } from "@/lib/api-error";

const MAX_LENGTH = 10_000;
const EXAMPLES = [
  "What are the most serious new alerts today?",
  "Which computers have critical vulnerabilities?",
  "How do I investigate an SSH brute force attack?",
  "Explain the MITRE technique T1110",
];

/** One conversation, or a new one when there is no id yet. */
export function Conversation({ id, onCreated }: { id?: string; onCreated: (id: string) => void }) {
  const queryClient = useQueryClient();
  const { data: messages, isError } = useGetAiConversationMessages(id ?? "", {
    query: { queryKey: getGetAiConversationMessagesQueryKey(id ?? ""), enabled: !!id },
  });
  const { mutateAsync: send, isPending } = useSendAiMessage();
  const [text, setText] = useState("");
  const [waitingFor, setWaitingFor] = useState("");
  const [problem, setProblem] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const isOpen = useRef(true);

  useEffect(() => {
    isOpen.current = true;
    return () => { isOpen.current = false; };
  }, []);
  useEffect(() => {
    // Without the braces, the promise that newer browsers return would break the page
    end.current?.scrollIntoView({ block: "end" });
  }, [messages, waitingFor, problem]);

  const submit = async () => {
    const message = text.trim();
    if (!message || isPending) return;
    setText("");
    setProblem("");
    setWaitingFor(message);
    try {
      const { conversationId } = await send({ data: { message, conversationId: id } });
      void queryClient.invalidateQueries({ queryKey: getListAiConversationsQueryKey() });
      await queryClient.fetchQuery({ ...getGetAiConversationMessagesQueryOptions(conversationId), staleTime: 0 });
      // The person may have opened something else while waiting
      if (!id && isOpen.current) onCreated(conversationId);
    } catch (error) {
      setText(message);
      setProblem(apiErrorMessage(error));
    }
    setWaitingFor("");
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    void submit();
  };
  const handleKeyDown = (event: KeyboardEvent) => {
    // Enter also confirms a word in Japanese and similar keyboards
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    void submit();
  };

  return (
    <section className="flex min-h-0 flex-1 flex-col rounded-lg border border-border bg-card" aria-label="Conversation">
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        {!id && !waitingFor && (
          <div className="space-y-3 text-sm text-muted-foreground">
            <p>Ask a question about security work, for example:</p>
            <ul className="space-y-2">
              {EXAMPLES.map((example) => (
                <li key={example}><Button variant="outline" size="sm" className="h-auto whitespace-normal text-left" onClick={() => setText(example)}>{example}</Button></li>
              ))}
            </ul>
          </div>
        )}
        {isError && <p className="text-sm text-muted-foreground">This conversation could not be loaded. It may have been deleted.</p>}
        <ol className="space-y-5" aria-live="polite">
          {messages?.map((message) => <ChatMessage key={message.id} message={message} />)}
          {waitingFor && <>
            <ChatMessage message={{ role: "user", content: waitingFor }} />
            <li className="text-sm text-muted-foreground">Thinking…</li>
          </>}
        </ol>
        {problem && <p role="alert" className="mt-4 text-sm text-destructive">No answer: {problem}</p>}
        <div ref={end} />
      </div>
      <form onSubmit={handleSubmit} className="space-y-2 border-t border-border p-4">
        <Label htmlFor="chat-message" className="sr-only">Your question</Label>
        <div className="flex items-end gap-3">
          <Textarea
            id="chat-message" rows={2} maxLength={MAX_LENGTH} placeholder="Your question. Press Enter to send." aria-describedby="chat-help"
            className="max-h-40 resize-none" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={handleKeyDown}
          />
          <Button type="submit" disabled={!text.trim() || isPending || isError}>Send</Button>
        </div>
        <p id="chat-help" className="text-xs text-muted-foreground">
          Do not enter passwords or other secrets. Your messages, and what the AI looks up to answer them, are sent to the AI service that your administrator set up, such as OpenAI. Known names and
          addresses are replaced first, but not everything can be recognized.
        </p>
      </form>
    </section>
  );
}
