import React, { useRef } from 'react';
import { StyleProp, ViewStyle } from 'react-native';
import WebView, { WebViewMessageEvent } from 'react-native-webview';
import { scanViewerHtml } from '../viewer/html';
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
  const webview = useRef<WebView>(null);
  viewerRef.current = {
    send: (command) => webview.current?.postMessage(JSON.stringify(command)),
  };
  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      onEvent(JSON.parse(event.nativeEvent.data) as ViewerEvent);
    } catch {
      onEvent({
        type: 'error',
        message: 'The 3D viewer returned an invalid response.',
      });
    }
  };
  return (
    <WebView
      ref={webview}
      style={style}
      source={{ html: scanViewerHtml }}
      originWhitelist={['*']}
      javaScriptEnabled
      domStorageEnabled={false}
      allowsInlineMediaPlayback={false}
      onMessage={handleMessage}
      accessibilityLabel="Interactive 3D scan viewer"
    />
  );
};
