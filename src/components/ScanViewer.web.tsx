import React, { useEffect, useRef } from 'react';
import { StyleProp, View, ViewStyle } from 'react-native';
import { createScanViewer } from '../viewer/core';
import { ViewerCommand, ViewerEvent } from '../viewer/messages';

export type ScanViewerHandle = { send: (command: ViewerCommand) => void };
export type ScanViewerProps = {
  style?: StyleProp<ViewStyle>;
  onEvent: (event: ViewerEvent) => void;
  viewerRef: React.MutableRefObject<ScanViewerHandle | null>;
};

export const ScanViewer: React.FC<ScanViewerProps> = ({
  style,
  onEvent,
  viewerRef,
}) => {
  const host = useRef<HTMLDivElement | null>(null);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  useEffect(() => {
    if (!host.current) return;
    const viewer = createScanViewer(host.current, (event) =>
      onEventRef.current(event),
    );
    viewerRef.current = { send: viewer.handle };
    return () => {
      viewerRef.current = null;
      viewer.dispose();
    };
  }, [viewerRef]);

  return (
    <View
      ref={host as never}
      style={style}
      accessibilityLabel="Interactive 3D scan viewer"
    />
  );
};
