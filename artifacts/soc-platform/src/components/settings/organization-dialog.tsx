import { useState, type FormEvent, type ReactNode } from "react";
import { getListOrganizationsQueryKey, useCreateOrganization, useUpdateOrganization, type Organization } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";

/** Adds an organization, or renames the given one. */
export function OrganizationDialog({ organization, children }: { organization?: Organization; children: ReactNode }) {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const create = useCreateOrganization();
  const update = useUpdateOrganization();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");

  const handleOpenChange = (nextOpen: boolean) => {
    setName(organization?.name ?? "");
    setOpen(nextOpen);
  };
  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    try {
      if (organization) await update.mutateAsync({ id: organization.id, data: { name } });
      else await create.mutateAsync({ data: { name } });
      setOpen(false);
      toast({ title: organization ? "Name changed" : "Organization added" });
      await queryClient.invalidateQueries({ queryKey: getListOrganizationsQueryKey() });
    } catch (error) {
      toast({ title: "Could not save the organization", description: apiErrorMessage(error), variant: "destructive" });
    }
  };

  const isSaving = create.isPending || update.isPending;
  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent>
        <form onSubmit={handleSubmit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>{organization ? "Rename organization" : "Add organization"}</DialogTitle>
            <DialogDescription>
              {organization ? "Everyone in it sees the new name." : "It starts empty, with its own people, Wazuh connections and data. Open it afterwards to invite people."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="organization-name">Name</Label>
            <Input id="organization-name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!name.trim() || isSaving}>{isSaving ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
