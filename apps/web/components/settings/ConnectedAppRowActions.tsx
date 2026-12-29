"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ActionButton } from "@/components/ui/action-button";
import ActionConfirmingDialog from "@/components/ui/action-confirming-dialog";
import { useTranslation } from "@/lib/i18n/client";
import { useMutation } from "@tanstack/react-query";
import { Unplug } from "lucide-react";
import { toast } from "sonner";

import { useTRPC } from "@karakeep/shared-react/trpc";

import { RowActionsMenu } from "./RowActions";

export default function ConnectedAppRowActions({
  name,
  clientId,
}: {
  name: string;
  clientId: string;
}) {
  const api = useTRPC();
  const { t } = useTranslation();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { mutate: disconnect, isPending } = useMutation(
    api.connectedApps.disconnect.mutationOptions({
      onSuccess: () => {
        toast.success(t("settings.connected_apps.disconnected"));
        setOpen(false);
        router.refresh();
      },
      onError: () => {
        toast.error(t("common.something_went_wrong"));
      },
    }),
  );

  return (
    <>
      <ActionConfirmingDialog
        open={open}
        setOpen={setOpen}
        title={t("settings.connected_apps.disconnect_title")}
        description={t("settings.connected_apps.disconnect_description", {
          name,
        })}
        actionButton={() => (
          <ActionButton
            type="button"
            variant="destructive"
            loading={isPending}
            onClick={() => disconnect({ clientId })}
          >
            {t("settings.connected_apps.disconnect")}
          </ActionButton>
        )}
      />
      <RowActionsMenu
        label={t("common.actions_for", { name })}
        items={[
          {
            label: t("settings.connected_apps.disconnect"),
            icon: <Unplug className="size-4" />,
            destructive: true,
            onSelect: () => setOpen(true),
          },
        ]}
      />
    </>
  );
}
