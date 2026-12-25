import React from "react";
import { DraggableEvent } from "react-draggable";

export function useDragAndDrop(
  dragTargetIdAttribute: string,
  onDragOver: (dragTargetId: string) => void,
) {
  function findTargetId(element: HTMLElement): string | null {
    let currentElement: HTMLElement | null = element;
    while (currentElement) {
      const listId = currentElement.getAttribute(dragTargetIdAttribute);
      if (listId) {
        return listId;
      }
      currentElement = currentElement.parentElement;
    }
    return null;
  }

  const handleDragEnd = React.useCallback(
    (e: DraggableEvent) => {
      const { target } = e;
      const dragTargetId = findTargetId(target as HTMLElement);

      if (dragTargetId) {
        /*          As Draggable tries to setState when the
          component is unmounted, it is needed to
          push onCombine to the event loop queue.
          onCombine would be run after setState on
          Draggable so it would fix the issue until
          they fix it on their end.
      */
        setTimeout(() => {
          onDragOver(dragTargetId);
        }, 0);
      }
    },
    [onDragOver],
  );

  return {
    handleDragEnd,
  };
}
