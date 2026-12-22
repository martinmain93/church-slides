/**
 * The organization's services: the slides computer's list (`ServiceList`),
 * coming up first, then past ones, searchable. Someone who can't plan
 * services sees only those with something in them.
 */

import { ServiceList } from "@/components/home/ServiceList";
import { useServiceActions } from "@/components/home/useServiceActions";
import { usePermissions } from "@/library/context";
import { go } from "@/web/route";
import { useTitle } from "@/web/ui";

export function ServicesPage() {
  const { editServices } = usePermissions();
  useTitle("Services");

  const services = useServiceActions({
    toNew: (id) => go({ page: "service", id, created: true }),
    toCopy: (id) => go({ page: "service", id }),
  });

  return (
    <div className="px-3 py-4 sm:px-4">
      <ServiceList
        heading
        onOpen={(id) => go({ page: "service", id })}
        onCreate={() => void services.create()}
        onCopy={(id) => void services.copy(id)}
        emptyHint={
          editServices
            ? "No services yet. Plan one here and it's ready on the slides computer. When the organization's owner brings in their slides computer's songs, its services come too."
            : "No services ready yet."
        }
      />
    </div>
  );
}
