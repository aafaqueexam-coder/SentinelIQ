import { useState, type FormEvent } from "react";
import { getGetIncidentTimelineQueryKey, useAddIncidentNote, useGetIncidentTimeline } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { format } from "date-fns";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

function NoteForm({ incidentId }: { incidentId: string }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { mutateAsync: addNote, isPending } = useAddIncidentNote();
  const [content, setContent] = useState("");

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      await addNote({ id: incidentId, data: { content: content.trim() } });
      setContent("");
      await queryClient.invalidateQueries({ queryKey: getGetIncidentTimelineQueryKey(incidentId) });
    } catch (error) {
      toast({ title: "Could not add the note", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-2">
      <Label htmlFor="incident-note">Add a note</Label>
      <Textarea
        id="incident-note" rows={3} maxLength={10_000} placeholder="What did you find or do? Notes cannot be edited later."
        value={content} onChange={(e) => setContent(e.target.value)}
      />
      <Button type="submit" size="sm" disabled={!content.trim() || isPending}>{isPending ? "Adding…" : "Add note"}</Button>
    </form>
  );
}

/** Notes and changes, newest first. */
export function IncidentTimeline({ incidentId, canEdit }: { incidentId: string; canEdit: boolean }) {
  const { data: events, isError } = useGetIncidentTimeline(incidentId);
  return (
    <section className="space-y-4" aria-labelledby="incident-history-title">
      <h3 id="incident-history-title" className="text-sm font-medium">Notes and history</h3>
      {canEdit && <NoteForm incidentId={incidentId} />}
      {isError && <p className="text-sm text-muted-foreground">Could not load the history. Please reload the page.</p>}
      {events?.length === 0 && <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>}
      <ol className="space-y-3">
        {events?.toReversed().map((event) => {
          const time = <time dateTime={event.timestamp} className="text-xs text-muted-foreground whitespace-nowrap">{format(new Date(event.timestamp), "MMM d, HH:mm")}</time>;
          return event.type === "note" ? (
            <li key={event.id} className="rounded-md border border-border p-3">
              <div className="mb-1 flex items-baseline justify-between gap-3">
                <span className="text-sm font-medium break-all">{event.authorName}</span>{time}
              </div>
              <p className="text-sm whitespace-pre-wrap break-words">{event.message}</p>
            </li>
          ) : (
            <li key={event.id} className="flex items-baseline justify-between gap-3 px-3 text-sm text-muted-foreground">
              <span className="break-words min-w-0"><span className="text-foreground">{event.authorName}</span> {event.message}</span>{time}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
