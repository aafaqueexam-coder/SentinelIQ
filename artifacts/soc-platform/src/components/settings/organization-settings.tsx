import { getListOrganizationsQueryKey, useDeleteOrganization, useGetCurrentUser, useListOrganizations } from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus } from "lucide-react";
import { ConfirmDelete } from "@/components/settings/confirm-delete";
import { OrganizationDialog } from "@/components/settings/organization-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { apiErrorMessage } from "@/lib/api-error";
import { openOrganization } from "@/lib/organization";

/** Admins can rename their own organization. Platform admins manage all of them. */
export function OrganizationSettings() {
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const { data: me } = useGetCurrentUser();
  const { data: organizations, isLoading } = useListOrganizations();
  const { mutateAsync: remove } = useDeleteOrganization();
  const isPlatformAdmin = !!me?.isPlatformAdmin;

  const handleDelete = async (id: string) => {
    try {
      await remove({ id });
      toast({ title: "Organization deleted" });
    } catch (error) {
      toast({ title: "Could not delete the organization", description: apiErrorMessage(error), variant: "destructive" });
    }
    await queryClient.invalidateQueries({ queryKey: getListOrganizationsQueryKey() });
  };

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-4 space-y-0">
        <div className="flex-1 basis-60 space-y-1.5">
          <CardTitle className="text-lg">{isPlatformAdmin ? "Organizations" : "Organization"}</CardTitle>
          <CardDescription>
            {isPlatformAdmin
              ? "Each organization only sees its own people and data. You see this list because your email is in PLATFORM_ADMIN_EMAILS on the server."
              : "The organization that you and your team belong to."}
          </CardDescription>
        </div>
        {isPlatformAdmin && <OrganizationDialog><Button size="sm"><Plus className="mr-2 h-4 w-4" />Add organization</Button></OrganizationDialog>}
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead className="text-right">People</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {!organizations?.length ? (
              <TableRow>
                <TableCell colSpan={3} className="h-24 text-center text-muted-foreground">
                  {isLoading ? "Loading…" : "Could not load this. Please reload the page."}
                </TableCell>
              </TableRow>
            ) : organizations.map((organization) => {
              const { id, name, userCount } = organization;
              const isOpen = id === me?.organizationId;
              return (
                <TableRow key={id}>
                  <TableCell className="[overflow-wrap:anywhere]">{name}{isPlatformAdmin && isOpen && <span className="text-muted-foreground"> (open now)</span>}</TableCell>
                  <TableCell className="text-right tabular-nums">{userCount}</TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      {!isOpen && <Button variant="outline" size="sm" aria-label={`Open ${name}`} onClick={() => openOrganization(id, "/settings/team")}>Open</Button>}
                      <OrganizationDialog organization={organization}>
                        <Button variant="ghost" size="icon" aria-label={`Rename ${name}`}><Pencil className="h-4 w-4" /></Button>
                      </OrganizationDialog>
                      {isPlatformAdmin && !isOpen && (
                        <ConfirmDelete
                          label={`Delete ${name}`} title={`Delete ${name}?`} description="This only works for an empty organization, without people or data."
                          onConfirm={() => handleDelete(id)}
                        />
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}
