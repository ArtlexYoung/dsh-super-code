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

// Changing a dimension updates the grid without re-rendering its content.
export function WorkbenchSurface({ layout, container, children, ...props }) {
  const { explorer, reading, files } = useSyncExternalStore(layout.subscribe, layout.snapshot);
  return <section ref={container} {...props} style={{
    '--wb-explorer-width': `${explorer}px`, '--wb-reading-width': `${reading}px`, '--wb-files-height': `${files}px`,
  }}>{children}</section>;
}

export function PanelSplitter({ layout, panel, ...props }) {
  const value = useSyncExternalStore(layout.subscribe, () => layout.snapshot()[panel]);
  return <Splitter {...props} panel={panel} value={value} change={size => layout.change({ [panel]: size })} />;
}
