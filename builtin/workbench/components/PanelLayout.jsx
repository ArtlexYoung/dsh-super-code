import React, { useMemo, useSyncExternalStore } from 'react';
import { Splitter } from './Splitter.jsx';

export function usePanelVisibility(layout) {
  const snapshot = useMemo(() => {
    let previous;
    return () => {
      const { explorerOpen, filesOpen, outlineOpen, panes } = layout.snapshot();
      if (previous && previous.explorerOpen === explorerOpen && previous.filesOpen === filesOpen && previous.outlineOpen === outlineOpen &&
        (previous.panes === panes || Object.keys(panes).every(key => panes[key] === previous.panes[key]))) return previous;
      previous = { explorerOpen, filesOpen, outlineOpen, panes };
      return previous;
    };
  }, [layout]);
  return useSyncExternalStore(layout.subscribe, snapshot);
}

export function WorkbenchGrid({ layout, ...props }) {
  const explorer = useSyncExternalStore(layout.subscribe, () => layout.snapshot().explorer);
  const reading = useSyncExternalStore(layout.subscribe, () => layout.snapshot().reading);
  return <div {...props} style={{ '--wb-explorer-width': `${explorer}px`, '--wb-reading-width': `${reading}px` }} />;
}

export function ExplorerFiles({ layout, ...props }) {
  const height = useSyncExternalStore(layout.subscribe, () => layout.snapshot().files);
  return <section {...props} style={{ '--wb-files-height': `${height}px` }} />;
}

export function PanelSplitter({ layout, panel, ...props }) {
  const value = useSyncExternalStore(layout.subscribe, () => layout.snapshot()[panel]);
  return <Splitter {...props} panel={panel} value={value} change={size => layout.change({ [panel]: size })} />;
}
