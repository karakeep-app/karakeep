import { router, useLocalSearchParams } from "expo-router";
import { ParentListPicker } from "@/components/lists/parent-list-picker";
import { NO_PARENT_VALUE } from "@/lib/list-parent-selection";

function stringParam(value: string | string[] | undefined) {
  return typeof value === "string" ? value : undefined;
}

export default function SelectListParentPage() {
  const params = useLocalSearchParams<{
    returnTo?: string | string[];
    listId?: string | string[];
    selectedParentId?: string | string[];
    hideSubtreeOf?: string | string[];
  }>();
  const returnTo = stringParam(params.returnTo);
  const listId = stringParam(params.listId);
  const hideSubtreeOf = stringParam(params.hideSubtreeOf);
  const selectedParentId = stringParam(params.selectedParentId);
  const selectedId =
    selectedParentId === NO_PARENT_VALUE ? null : selectedParentId;

  const selectParent = (parentId: string | null) => {
    const selectedParentId = parentId ?? NO_PARENT_VALUE;

    if (returnTo === "edit" && listId) {
      router.dismissTo({
        pathname: "/dashboard/lists/[slug]/edit",
        params: { slug: listId, selectedParentId },
      });
      return;
    }

    router.dismissTo({
      pathname: "/dashboard/lists/new",
      params: { selectedParentId },
    });
  };

  return (
    <ParentListPicker
      selectedId={selectedId}
      hideSubtreeOf={hideSubtreeOf}
      onSelect={selectParent}
    />
  );
}
