import { useListOrganizations } from "@workspace/api-client-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { openOrganization } from "@/lib/organization";

/** For platform admins, who can work in every organization. */
export function OrganizationSwitcher({ currentId }: { currentId?: string | null }) {
  const { data: organizations } = useListOrganizations();
  if (!currentId || !organizations || organizations.length < 2) return null;
  return (
    <Select value={currentId} onValueChange={(id) => openOrganization(id)}>
      <SelectTrigger className="w-[240px] min-w-0 shrink" aria-label="Organization"><SelectValue placeholder="Choose an organization" /></SelectTrigger>
      <SelectContent>
        {organizations.map(({ id, name }) => <SelectItem key={id} value={id}>{name}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}
