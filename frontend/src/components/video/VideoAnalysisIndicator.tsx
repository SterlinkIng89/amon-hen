import React, { useCallback, useSyncExternalStore } from "react";
import type { backend } from "../../../wailsjs/go/models";
import {
  getAutoAnalysisByPath,
  subscribeAutoAnalysisByPath,
} from "../../store/analysisStatusStore";
import {
  getPauseScanSnapshotByPath,
  subscribePauseScanByPath,
} from "../../store/pauseScanStore";
import { AnalysisPauseBadge } from "./AnalysisPauseBadge";

interface VideoAnalysisIndicatorProps {
  readonly path: string;
  readonly analysis?: backend.AnalysisRow;
}

export function VideoAnalysisIndicator({
  path,
  analysis,
}: VideoAnalysisIndicatorProps): React.ReactElement | null {
  const revision = analysis?.revision;

  const subscribeScan = useCallback(
    (onStoreChange: () => void) => subscribePauseScanByPath(path, onStoreChange),
    [path],
  );
  const getScanSnapshot = useCallback(
    () => getPauseScanSnapshotByPath(path, revision),
    [path, revision],
  );
  const scanSnapshot = useSyncExternalStore(
    subscribeScan,
    getScanSnapshot,
    getScanSnapshot,
  );

  const subscribeAuto = useCallback(
    (onStoreChange: () => void) => subscribeAutoAnalysisByPath(path, onStoreChange),
    [path],
  );
  const getAutoSnapshot = useCallback(
    () => getAutoAnalysisByPath(path, revision),
    [path, revision],
  );
  const autoAnalysis = useSyncExternalStore(
    subscribeAuto,
    getAutoSnapshot,
    getAutoSnapshot,
  );

  return (
    <AnalysisPauseBadge
      analysis={analysis}
      scanState={scanSnapshot.state}
      autoAnalysis={autoAnalysis}
    />
  );
}
