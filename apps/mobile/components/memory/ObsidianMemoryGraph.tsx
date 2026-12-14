import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { darkTheme } from '@life-os/design-system';
import {
  buildObsidianGraphHtml,
  type ObsidianGraphNode,
  type ObsidianGraphPayload,
} from './obsidianGraphHtml';

export interface ObsidianMemoryGraphProps {
  graph: ObsidianGraphPayload | null;
  height?: number;
  onOpenEntity?: (entityId: string) => void;
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export function ObsidianMemoryGraph({
  graph,
  height = 260,
  onOpenEntity,
}: ObsidianMemoryGraphProps) {
  const webViewRef = useRef<React.ComponentRef<typeof WebView>>(null);
  const [selectedNode, setSelectedNode] = useState<ObsidianGraphNode | null>(null);

  const htmlSource = useMemo(
    () => ({ html: buildObsidianGraphHtml(graph) }),
    // Keep WebView static on mount; stream graph updates via injectJavaScript
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  useEffect(() => {
    if (!graph) return;
    const json = JSON.stringify(graph);
    webViewRef.current?.injectJavaScript(
      `window.__setGraphData && window.__setGraphData(${json}); true;`
    );
  }, [graph]);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data) as {
        type?: string;
        node?: ObsidianGraphNode | null;
      };
      if (msg.type === 'selectNode') {
        setSelectedNode(msg.node ?? null);
      }
    } catch {
      // Ignore malformed graph message
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={[styles.canvasBox, { height }]}>
        <WebView
          ref={webViewRef}
          source={htmlSource}
          originWhitelist={['*']}
          javaScriptEnabled
          scrollEnabled={false}
          bounces={false}
          overScrollMode="never"
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
          nestedScrollEnabled={false}
          scalesPageToFit={false}
          automaticallyAdjustContentInsets={false}
          androidLayerType="hardware"
          onMessage={handleMessage}
          containerStyle={{
            width: '100%',
            height,
            flex: 0,
            backgroundColor: '#111113',
          }}
          style={{
            width: '100%',
            height,
            flex: 0,
            backgroundColor: '#111113',
            opacity: 0.99,
          }}
        />
      </View>

      {selectedNode ? (
        <View style={styles.dossierBar}>
          <View style={{ flex: 1 }}>
            <View style={styles.dossierTop}>
              <Text style={styles.dossierName} numberOfLines={1}>
                {selectedNode.displayName}
              </Text>
              {selectedNode.kind ? (
                <Text style={styles.dossierKind}>{selectedNode.kind}</Text>
              ) : null}
            </View>
            {selectedNode.summary ? (
              <Text style={styles.dossierSummary} numberOfLines={1}>
                {selectedNode.summary}
              </Text>
            ) : null}
          </View>
          {onOpenEntity ? (
            <TouchableOpacity
              onPress={() => onOpenEntity(selectedNode.entityId)}
              style={styles.openBtn}
            >
              <Text style={styles.openBtnText}>Open →</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: '100%',
  },
  canvasBox: {
    width: '100%',
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
  },
  dossierBar: {
    marginTop: 10,
    backgroundColor: '#111113',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dossierTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dossierName: {
    color: '#F7F5F0',
    fontSize: 13.5,
    fontWeight: '600',
  },
  dossierKind: {
    color: '#85827A',
    fontSize: 10,
    fontFamily: MONO_FONT,
    textTransform: 'uppercase',
  },
  dossierSummary: {
    color: '#85827A',
    fontSize: 11.5,
    marginTop: 2,
  },
  openBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(217,139,43,0.14)',
  },
  openBtnText: {
    color: darkTheme.colors.brand.primary,
    fontSize: 12,
    fontWeight: '600',
  },
});
