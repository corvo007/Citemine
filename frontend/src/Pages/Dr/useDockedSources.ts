import { useEffect, type RefObject } from "react";
import { useOutletContext } from "react-router-dom";
import { useReadingAnchor } from "@/Lib/useReadingAnchor";

/**
 * The report and notes are read beside the sources they cite: on a wide screen the source panel
 * docks next to them, and the report keeps the reader's place as it opens, resizes and closes (the
 * notes list is virtualized and keeps its own). Another run's page starts without the last run's
 * source open.
 */
export function useDockedSources(
  runId: string | undefined,
  readingReport: boolean,
  reportRef: RefObject<HTMLElement | null>,
): void {
  const { dockDrawer } = useOutletContext<{ dockDrawer: (on: boolean) => void }>();
  useEffect(() => {
    dockDrawer(true);
    return () => dockDrawer(false);
  }, [dockDrawer, runId]);
  useReadingAnchor(reportRef, readingReport);
}
