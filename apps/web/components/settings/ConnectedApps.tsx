import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import RelativeTime from "@/components/ui/relative-time";
import {
  StackedLabel,
  stackedTable,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { getServerTranslation } from "@/lib/i18n/server";
import { cn } from "@/lib/utils";
import { api } from "@/server/api/client";
import { Blocks } from "lucide-react";

import ConnectedAppRowActions from "./ConnectedAppRowActions";
import { SettingsSection } from "./SettingsPage";

export default async function ConnectedApps() {
  const { t } = await getServerTranslation();
  const { apps } = await api.connectedApps.list();
  if (apps.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Blocks />
          </EmptyMedia>
          <EmptyTitle>{t("settings.connected_apps.no_apps")}</EmptyTitle>
          <EmptyDescription>
            {t("settings.connected_apps.no_apps_description")}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <SettingsSection>
      <Table inCard className={stackedTable.table}>
        <TableHeader className={stackedTable.header}>
          <TableRow>
            <TableHead>{t("common.name")}</TableHead>
            <TableHead>{t("settings.connected_apps.website")}</TableHead>
            <TableHead>{t("settings.connected_apps.connected")}</TableHead>
            <TableHead>
              <span className="sr-only">{t("common.actions")}</span>
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody className={stackedTable.body}>
          {apps.map((app) => {
            const name = app.name ?? app.clientId;
            return (
              <TableRow key={app.clientId} className={stackedTable.row}>
                <TableCell className={stackedTable.primaryCell}>
                  <span className="break-words">{name}</span>
                </TableCell>
                <TableCell
                  className={cn(stackedTable.cell, !app.uri && "max-lg:hidden")}
                >
                  <span className="break-all">{app.uri ?? "—"}</span>
                </TableCell>
                <TableCell className={stackedTable.cell}>
                  <StackedLabel>
                    {t("settings.connected_apps.connected")}
                  </StackedLabel>
                  {app.connectedAt ? (
                    <RelativeTime date={app.connectedAt} />
                  ) : (
                    "—"
                  )}
                </TableCell>
                <TableCell className={stackedTable.actionsCell}>
                  <ConnectedAppRowActions name={name} clientId={app.clientId} />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </SettingsSection>
  );
}
