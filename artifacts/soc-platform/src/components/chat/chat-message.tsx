import type { AiMessage } from "@workspace/api-client-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Link } from "wouter";

/** Pages of SentinelIQ that answers may link to. */
const OWN_PAGE = /^\/(alerts|incidents|vulnerabilities|agents)([/?]|$)/;

/** Formats an answer. HTML in it is shown as text, and pictures are left out because loading one could send data to another website. */
function Answer({ text }: { text: string }) {
  return (
    <div className="prose prose-sm prose-invert max-w-none break-words prose-pre:whitespace-pre-wrap">
      <Markdown
        remarkPlugins={[remarkGfm]}
        disallowedElements={["img"]}
        components={{ 
          a: ({ href = "", children }) => OWN_PAGE.test(href)
            ? <Link href={href}>{children}</Link>
            // The address is shown, because alerts can contain links from attackers
            : <><a href={href} target="_blank" rel="noopener noreferrer nofollow">{children}</a>{children !== href && ` (${href})`}</>,
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}

export function ChatMessage({ message }: { message: Pick<AiMessage, "role" | "content" | "aiModelUsed" | "lookedUp"> }) {
  if (message.role === "user") {
    return (
      <li className="flex justify-end">
        <div className="max-w-[85%] rounded-lg bg-primary/10 px-4 py-2 text-sm whitespace-pre-wrap break-words">
          <span className="sr-only">You: </span>{message.content}
        </div>
      </li>
    );
  }
  return (
    <li className="space-y-1">
      <span className="sr-only">AI Assistant: </span>
      <Answer text={message.content} />
      {!!message.lookedUp?.length && <p className="text-xs text-muted-foreground">Looked at your {message.lookedUp.join(", ")}.</p>}
      <p className="text-xs text-muted-foreground">{message.aiModelUsed ? "Written by AI. Check it before acting on it." : "No AI was used."}</p>
    </li>
  );
}
