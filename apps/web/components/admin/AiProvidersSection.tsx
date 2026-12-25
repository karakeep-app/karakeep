"use client";

import { memo, useCallback, useRef, useState } from "react";
import { ActionButton } from "@/components/ui/action-button";
import { ButtonWithTooltip } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { toast } from "@/components/ui/sonner";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useTranslation } from "@/lib/i18n/client";
import {
  useMutation,
  useQueryClient,
  useSuspenseQuery,
} from "@tanstack/react-query";
import { TFunction } from "i18next";
import { Plus, Trash } from "lucide-react";

import { useTRPC } from "@karakeep/shared-react/trpc";
import {
  ZAiProvider,
  ZAiTask,
  ZAiTaskAssignment,
} from "@karakeep/shared/types/aiProviders";

import ActionConfirmingDialog from "../ui/action-confirming-dialog";
import { AdminCard } from "./AdminCard";
import AddAiProviderDialog from "./AddAiProviderDialog";
import UpdateAiProviderDialog from "./UpdateAiProviderDialog";

const ALL_TASKS: ZAiTask[] = [
  "textTagging",
  "imageTagging",
  "summarization",
  "embedding",
];

const ProviderRow = memo(function ProviderRow({
  provider,
  t,
  openDialog,
}: {
  provider: ZAiProvider;
  t: TFunction;
  openDialog: (
    dialog: "delete" | "edit",
    provider: ZAiProvider,
    trigger: HTMLElement,
  ) => void;
}) {
  return (
    <TableRow>
      <TableCell className="py-1">{provider.name}</TableCell>
      <TableCell className="py-1">{provider.kind}</TableCell>
      <TableCell className="py-1">{provider.baseUrl ?? "—"}</TableCell>
      <TableCell className="py-1">
        {provider.hasApiKey
          ? t("admin.ai_providers.api_key_set")
          : t("admin.ai_providers.api_key_not_set")}
      </TableCell>
      <TableCell className="flex gap-1 py-1">
        <ButtonWithTooltip
          tooltip={t("admin.ai_providers.edit_provider")}
          aria-label={t("admin.ai_providers.edit_provider")}
          variant="outline"
          onClick={(e) => openDialog("edit", provider, e.currentTarget)}
        >
          {t("admin.ai_providers.edit_provider")}
        </ButtonWithTooltip>
        <ButtonWithTooltip
          tooltip={t("admin.ai_providers.delete_provider")}
          aria-label={t("admin.ai_providers.delete_provider")}
          variant="outline"
          onClick={(e) => openDialog("delete", provider, e.currentTarget)}
        >
          <Trash size={16} color="red" />
        </ButtonWithTooltip>
      </TableCell>
    </TableRow>
  );
});

function TaskAssignmentRow({
  task,
  assignment,
  providers,
  t,
}: {
  task: ZAiTask;
  assignment: ZAiTaskAssignment | undefined;
  providers: ZAiProvider[];
  t: TFunction;
}) {
  const api = useTRPC();
  const queryClient = useQueryClient();
  // Seeded once on mount, not re-synced if `assignment` changes afterwards
  // (e.g. another admin assigns this task concurrently): accepted for now,
  // since a self-hosted instance typically has a single admin, and re-syncing
  // on every refetch (window refocus, etc.) would instead risk discarding
  // this admin's own in-progress edit.
  const [providerId, setProviderId] = useState(assignment?.providerId ?? "");
  const [model, setModel] = useState(assignment?.model ?? "");

  const invalidate = () => {
    queryClient.invalidateQueries(
      api.aiProviders.listTaskAssignments.pathFilter(),
    );
  };

  const { mutate: setAssignment, isPending: isSaving } = useMutation(
    api.aiProviders.setTaskAssignment.mutationOptions({
      onSuccess: () => {
        toast({ description: t("admin.ai_providers.assignment_saved") });
        invalidate();
      },
      onError: (e) => {
        toast({ variant: "destructive", description: e.message });
      },
    }),
  );
  const { mutate: clearAssignment, isPending: isClearing } = useMutation(
    api.aiProviders.clearTaskAssignment.mutationOptions({
      onSuccess: () => {
        toast({ description: t("admin.ai_providers.assignment_cleared") });
        setProviderId("");
        setModel("");
        invalidate();
      },
      onError: (e) => {
        toast({ variant: "destructive", description: e.message });
      },
    }),
  );

  return (
    <TableRow>
      <TableCell className="py-1">
        {t(`admin.ai_providers.tasks.${task}`)}
      </TableCell>
      <TableCell className="py-1">
        <Select value={providerId} onValueChange={setProviderId}>
          <SelectTrigger className="w-48">
            <SelectValue placeholder={t("admin.ai_providers.unassigned")} />
          </SelectTrigger>
          <SelectContent>
            {providers.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell className="py-1">
        <Input
          className="w-48"
          placeholder={t("admin.ai_providers.model")}
          value={model}
          onChange={(e) => setModel(e.target.value)}
        />
      </TableCell>
      <TableCell className="flex gap-1 py-1">
        <ActionButton
          variant="outline"
          loading={isSaving}
          disabled={!providerId || !model}
          onClick={() => setAssignment({ task, providerId, model })}
        >
          {t("admin.ai_providers.assign")}
        </ActionButton>
        <ActionButton
          variant="outline"
          loading={isClearing}
          disabled={!assignment}
          onClick={() => clearAssignment({ task })}
        >
          {t("admin.ai_providers.clear_assignment")}
        </ActionButton>
      </TableCell>
    </TableRow>
  );
}

export default function AiProvidersSection() {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const {
    data: { providers },
  } = useSuspenseQuery(api.aiProviders.listProviders.queryOptions());
  const {
    data: { assignments },
  } = useSuspenseQuery(api.aiProviders.listTaskAssignments.queryOptions());

  const [selectedProvider, setSelectedProvider] = useState<ZAiProvider | null>(
    null,
  );
  const [activeDialog, setActiveDialog] = useState<{
    type: "delete" | "edit";
    providerId: string;
  } | null>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const openDialog = useCallback(
    (
      dialog: "delete" | "edit",
      provider: ZAiProvider,
      trigger: HTMLElement,
    ) => {
      triggerRef.current = trigger;
      setSelectedProvider(provider);
      setActiveDialog({ type: dialog, providerId: provider.id });
    },
    [],
  );
  const setDialogOpen =
    (dialog: "delete" | "edit", providerId: string) => (open: boolean) =>
      setActiveDialog((cur) =>
        open
          ? { type: dialog, providerId }
          : cur?.type === dialog && cur.providerId === providerId
            ? null
            : cur,
      );
  const restoreFocus = useCallback((e: Event) => {
    e.preventDefault();
    triggerRef.current?.focus();
  }, []);

  const { mutateAsync: deleteProvider, isPending: isDeleting } = useMutation(
    api.aiProviders.deleteProvider.mutationOptions({
      onSuccess: () => {
        toast({ description: t("admin.ai_providers.provider_deleted") });
        queryClient.invalidateQueries(
          api.aiProviders.listProviders.pathFilter(),
        );
        queryClient.invalidateQueries(
          api.aiProviders.listTaskAssignments.pathFilter(),
        );
      },
      onError: (e) => {
        toast({ variant: "destructive", description: e.message });
      },
    }),
  );

  return (
    <div className="flex flex-col gap-4">
      <AdminCard>
        <div className="flex flex-col gap-4">
          <div className="mb-2 flex items-center justify-between text-xl font-medium">
            <span>{t("admin.ai_providers.providers")}</span>
            <AddAiProviderDialog>
              <ButtonWithTooltip
                tooltip={t("admin.ai_providers.add_provider")}
                variant="outline"
              >
                <Plus size={16} />
              </ButtonWithTooltip>
            </AddAiProviderDialog>
          </div>
          {providers.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {t("admin.ai_providers.no_providers")}
            </p>
          ) : (
            <Table>
              <TableHeader className="bg-gray-200 dark:bg-muted">
                <TableRow>
                  <TableHead>{t("admin.ai_providers.name")}</TableHead>
                  <TableHead>{t("admin.ai_providers.kind")}</TableHead>
                  <TableHead>{t("admin.ai_providers.base_url")}</TableHead>
                  <TableHead>{t("admin.ai_providers.api_key")}</TableHead>
                  <TableHead>{t("common.actions")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {providers.map((p) => (
                  <ProviderRow
                    key={p.id}
                    provider={p}
                    t={t}
                    openDialog={openDialog}
                  />
                ))}
              </TableBody>
            </Table>
          )}
        </div>
        {selectedProvider && (
          <>
            <ActionConfirmingDialog
              open={activeDialog?.type === "delete"}
              setOpen={setDialogOpen("delete", selectedProvider.id)}
              onCloseAutoFocus={restoreFocus}
              title={t("admin.ai_providers.delete_provider")}
              description={t(
                "admin.ai_providers.delete_provider_confirm_description",
                { name: selectedProvider.name },
              )}
              actionButton={(setOpen) => (
                <ActionButton
                  variant="destructive"
                  loading={isDeleting}
                  onClick={async () => {
                    await deleteProvider({
                      providerId: selectedProvider.id,
                    });
                    setOpen(false);
                  }}
                >
                  {t("admin.ai_providers.delete_provider")}
                </ActionButton>
              )}
            />
            <UpdateAiProviderDialog
              key={`edit-${selectedProvider.id}`}
              providerId={selectedProvider.id}
              currentName={selectedProvider.name}
              currentBaseUrl={selectedProvider.baseUrl}
              open={activeDialog?.type === "edit"}
              setOpen={setDialogOpen("edit", selectedProvider.id)}
              onCloseAutoFocus={restoreFocus}
            />
          </>
        )}
      </AdminCard>

      <AdminCard>
        <div className="flex flex-col gap-4">
          <div className="text-xl font-medium">
            {t("admin.ai_providers.task_assignments")}
          </div>
          <p className="text-sm text-muted-foreground">
            {t("admin.ai_providers.task_assignments_description")}
          </p>
          <Table>
            <TableHeader className="bg-gray-200 dark:bg-muted">
              <TableRow>
                <TableHead>{t("admin.ai_providers.task")}</TableHead>
                <TableHead>{t("admin.ai_providers.provider")}</TableHead>
                <TableHead>{t("admin.ai_providers.model")}</TableHead>
                <TableHead>{t("common.actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ALL_TASKS.map((task) => (
                <TaskAssignmentRow
                  key={task}
                  task={task}
                  assignment={assignments.find((a) => a.task === task)}
                  providers={providers}
                  t={t}
                />
              ))}
            </TableBody>
          </Table>
        </div>
      </AdminCard>
    </div>
  );
}
