import { useState } from "react";
import { getListAiConversationsQueryKey, useDeleteAiConversation, useGetCurrentUser, useListAiConversations } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Plus } from "lucide-react";
import { Link, useLocation, useParams } from "wouter";
import { Conversation } from "@/components/chat/conversation";
import { ConfirmDelete } from "@/components/settings/confirm-delete";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

const PAGE = "/ai-assistant";

export default function AiAssistant() {
  const { id } = useParams<{ id?: string }>();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: me } = useGetCurrentUser();
  const { data: conversations, isError } = useListAiConversations();
  const { mutateAsync: remove } = useDeleteAiConversation();
  // Starts over when "New conversation" is pressed while one is being written
  const [newCount, setNewCount] = useState(0);

  const handleNew = () => {
    setNewCount((count) => count + 1);
    setLocation(PAGE);
  };
  const handleDelete = async (deletedId: string) => {
    try {
      await remove({ id: deletedId });
      if (deletedId === id) setLocation(PAGE);
    } catch (error) {
      toast({ title: "Could not delete the conversation", description: apiErrorMessage(error), variant: "destructive" });
    }
    await queryClient.invalidateQueries({ queryKey: getListAiConversationsQueryKey() });
  };

  if (!me) return null;
  return (
    <div className="flex h-full min-h-[480px] flex-col gap-4">
      <div className="space-y-1">
        <h1 className="text-3xl font-bold tracking-tight">AI Assistant</h1>
        <p className="text-sm text-muted-foreground">
          It can look at your alerts, incidents, vulnerabilities and computers, but cannot change anything. Only you can read your conversations here.
        </p>
      </div>
      {me.role === "auditor" ? <p className="text-muted-foreground">Auditors can only read, so they cannot use the AI Assistant.</p> : (
        <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row">
          <nav className="flex max-h-40 flex-col gap-2 lg:max-h-none lg:w-64" aria-label="Your conversations">
            <Button variant="outline" onClick={handleNew}><Plus className="mr-2 h-4 w-4" />New conversation</Button>
            {isError && <p className="text-sm text-muted-foreground">Could not load your conversations. Please reload the page.</p>}
            <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
              {conversations?.map((conversation) => (
                <li key={conversation.id} className={`flex items-center rounded-md ${conversation.id === id ? "bg-primary/10" : "hover:bg-accent"}`}>
                  <Link
                    href={`${PAGE}/${conversation.id}`} aria-current={conversation.id === id ? "page" : undefined}
                    className="min-w-0 flex-1 truncate px-3 py-2 text-sm" title={conversation.title}
                  >
                    {conversation.title}
                  </Link>
                  <ConfirmDelete
                    label={`Delete ${conversation.title}`} title="Delete this conversation?" description="It cannot be restored."
                    action="Delete" onConfirm={() => handleDelete(conversation.id)}
                  />
                </li>
              ))}
            </ul>
          </nav>
          <Conversation key={id ?? `new-${newCount}`} id={id} onCreated={(created) => setLocation(`${PAGE}/${created}`)} />
        </div>
      )}
    </div>
  );
}
