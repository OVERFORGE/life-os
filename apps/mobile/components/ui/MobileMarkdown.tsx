import React from 'react';
import {
  Image,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { isSafeExternalUrl } from '../../utils/urlSafety';
import { stripThinkTags } from '../../utils/thinkFilter';

export { isSafeExternalUrl };

export function safeOpenUrl(rawUrl: unknown): void {
  if (!isSafeExternalUrl(rawUrl)) return;
  Linking.openURL(rawUrl.trim()).catch(() => {});
}

const MONO_FONT = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

interface MobileMarkdownProps {
  content: string;
}

type MarkdownBlock =
  | { type: 'header'; data: { level: number; text: string } }
  | { type: 'table'; data: string[] }
  | { type: 'quote'; data: string }
  | { type: 'list'; data: { ordered: boolean; items: string[] } }
  | { type: 'code'; data: { language: string; code: string } }
  | { type: 'hr' }
  | { type: 'carousel'; data: any[] }
  | { type: 'text'; data: string };

export function MobileMarkdown({ content }: MobileMarkdownProps) {
  const sanitizedContent = stripThinkTags(content);
  if (!sanitizedContent) return null;

  const lines = sanitizedContent.split('\n');
  const blocks: MarkdownBlock[] = [];

  let currentTable: string[] = [];
  let currentList: { ordered: boolean; items: string[] } | null = null;
  let currentQuote: string[] = [];

  const flushList = () => {
    if (currentList && currentList.items.length > 0) {
      blocks.push({ type: 'list', data: currentList });
      currentList = null;
    }
  };

  const flushQuote = () => {
    if (currentQuote.length > 0) {
      blocks.push({ type: 'quote', data: currentQuote.join(' ') });
      currentQuote = [];
    }
  };

  const flushTable = () => {
    if (currentTable.length > 0) {
      blocks.push({ type: 'table', data: [...currentTable] });
      currentTable = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const line = rawLine.trim();

    // Fenced code or carousel block detection
    if (line.startsWith('```')) {
      flushList();
      flushQuote();
      flushTable();
      const langTag = line.slice(3).trim().toLowerCase();
      const isCarousel = langTag.includes('carousel') || langTag.includes('lifeos-carousel');
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (isCarousel) {
        try {
          const parsed = JSON.parse(codeLines.join('\n').trim());
          if (Array.isArray(parsed) && parsed.length > 0) {
            blocks.push({ type: 'carousel', data: parsed });
            continue;
          }
        } catch {
          // Fall through to code block if invalid JSON
        }
      }
      blocks.push({
        type: 'code',
        data: { language: langTag || 'code', code: codeLines.join('\n') },
      });
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(line)) {
      flushList();
      flushQuote();
      flushTable();
      blocks.push({ type: 'hr' });
      continue;
    }

    // Table detection
    if (line.startsWith('|') && line.endsWith('|')) {
      flushList();
      flushQuote();
      if (!/^\|(?:\s*:?-+:?\s*\|)+$/.test(line)) {
        currentTable.push(line);
      }
      continue;
    } else {
      flushTable();
    }

    // Header detection
    if (/^#{1,6}\s+/.test(line)) {
      flushList();
      flushQuote();
      const level = (line.match(/^#+/) || ['#'])[0].length;
      const text = line.replace(/^#+\s*/, '');
      blocks.push({ type: 'header', data: { level, text } });
      continue;
    }

    // Quote detection
    if (line.startsWith('>')) {
      flushList();
      currentQuote.push(line.replace(/^>\s*/, ''));
      continue;
    } else {
      flushQuote();
    }

    // Unordered list item
    if (/^[-*•]\s+/.test(line)) {
      if (!currentList || currentList.ordered) {
        flushList();
        currentList = { ordered: false, items: [] };
      }
      currentList.items.push(line.replace(/^[-*•]\s+/, ''));
      continue;
    }

    // Ordered list item
    if (/^\d+\.\s+/.test(line)) {
      if (!currentList || !currentList.ordered) {
        flushList();
        currentList = { ordered: true, items: [] };
      }
      currentList.items.push(line.replace(/^\d+\.\s+/, ''));
      continue;
    }

    flushList();

    if (line.length > 0) {
      blocks.push({ type: 'text', data: line });
    }
  }

  flushTable();
  flushList();
  flushQuote();

  const renderInlineFormatted = (text: string, baseStyle: any = {}) => {
    const parts: React.ReactNode[] = [];
    const regex = /(\[[^\]]+\]\([^)]+\)|`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g;
    let lastIdx = 0;
    let match: RegExpExecArray | null;

    while ((match = regex.exec(text)) !== null) {
      if (match.index > lastIdx) {
        parts.push(
          <Text key={`txt-${lastIdx}`} style={baseStyle}>
            {text.slice(lastIdx, match.index)}
          </Text>
        );
      }

      const token = match[0];
      if (token.startsWith('[') && token.includes('](')) {
        const linkMatch = token.match(/\[(.*?)\]\((.*?)\)/);
        if (linkMatch) {
          const label = linkMatch[1];
          const url = linkMatch[2];
          const safeLink = isSafeExternalUrl(url);
          parts.push(
            safeLink ? (
              <Text
                key={`link-${match.index}`}
                onPress={() => safeOpenUrl(url)}
                style={[baseStyle, { color: '#ffb86c', fontWeight: '600', textDecorationLine: 'underline' }]}
              >
                {label}
              </Text>
            ) : (
              <Text key={`link-${match.index}`} style={baseStyle}>
                {label}
              </Text>
            )
          );
        }
      } else if (token.startsWith('`') && token.endsWith('`')) {
        parts.push(
          <Text key={`code-${match.index}`} style={[baseStyle, styles.inlineCode]}>
            {token.slice(1, -1)}
          </Text>
        );
      } else if (token.startsWith('**') && token.endsWith('**')) {
        parts.push(
          <Text key={`bold-${match.index}`} style={[baseStyle, { fontWeight: '600', color: '#F7F5F0' }]}>
            {token.slice(2, -2)}
          </Text>
        );
      } else if (token.startsWith('*') && token.endsWith('*')) {
        parts.push(
          <Text key={`em-${match.index}`} style={[baseStyle, { fontStyle: 'italic' }]}>
            {token.slice(1, -1)}
          </Text>
        );
      }

      lastIdx = regex.lastIndex;
    }

    if (lastIdx < text.length) {
      parts.push(
        <Text key={`txt-${lastIdx}`} style={baseStyle}>
          {text.slice(lastIdx)}
        </Text>
      );
    }

    return parts.length > 0 ? parts : <Text style={baseStyle}>{text}</Text>;
  };

  return (
    <View style={styles.container}>
      {blocks.map((block, idx) => {
        if (block.type === 'hr') {
          return <View key={idx} style={styles.hr} />;
        }

        if (block.type === 'header') {
          const isH1 = block.data.level === 1;
          const isH2 = block.data.level === 2;
          return (
            <View key={idx} style={{ marginTop: idx === 0 ? 2 : 14, marginBottom: 6 }}>
              <Text
                style={{
                  color: '#F7F5F0',
                  fontSize: isH1 ? 18 : isH2 ? 16.5 : 15,
                  fontWeight: '700',
                  letterSpacing: -0.2,
                }}
              >
                {block.data.text}
              </Text>
            </View>
          );
        }

        if (block.type === 'code') {
          return (
            <View key={idx} style={styles.codeCard}>
              <View style={styles.codeHeader}>
                <Text style={styles.codeLang}>{block.data.language}</Text>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.codeScroll}>
                <Text style={styles.codeBody}>{block.data.code}</Text>
              </ScrollView>
            </View>
          );
        }

        if (block.type === 'table') {
          const tableLines = block.data;
          if (tableLines.length === 0) return null;

          const rows = tableLines.map((rowStr) =>
            rowStr
              .slice(1, -1)
              .split('|')
              .map((c) => c.trim())
          );

          const headers = rows[0] || [];
          const dataRows = rows.slice(1);

          return (
            <ScrollView
              key={idx}
              horizontal
              showsHorizontalScrollIndicator
              style={styles.tableScroll}
              contentContainerStyle={styles.tableContainer}
            >
              <View style={styles.tableCard}>
                <View style={styles.tableHeaderRow}>
                  {headers.map((h, hIdx) => (
                    <View
                      key={hIdx}
                      style={[
                        styles.tableHeaderCell,
                        hIdx === 0 && { minWidth: 150, alignItems: 'flex-start' },
                        hIdx === headers.length - 1 && { borderRightWidth: 0 },
                      ]}
                    >
                      <Text style={styles.tableHeaderText}>{h}</Text>
                    </View>
                  ))}
                </View>

                {dataRows.map((r, rIdx) => (
                  <View
                    key={rIdx}
                    style={[
                      styles.tableDataRow,
                      rIdx % 2 === 1 && { backgroundColor: 'rgba(255,253,252,0.02)' },
                      rIdx === dataRows.length - 1 && { borderBottomWidth: 0 },
                    ]}
                  >
                    {r.map((cell, cIdx) => (
                      <View
                        key={cIdx}
                        style={[
                          styles.tableDataCell,
                          cIdx === 0 && { minWidth: 150, alignItems: 'flex-start' },
                          cIdx === r.length - 1 && { borderRightWidth: 0 },
                        ]}
                      >
                        <View style={{ gap: 3 }}>
                          {cell
                            .replace(/<br\s*\/?>/gi, '\n')
                            .split('\n')
                            .map((lineText, lIdx) => (
                              <Text key={lIdx} style={styles.tableCellText}>
                                {renderInlineFormatted(lineText.trim(), styles.tableCellText)}
                              </Text>
                            ))}
                        </View>
                      </View>
                    ))}
                  </View>
                ))}
              </View>
            </ScrollView>
          );
        }

        if (block.type === 'quote') {
          return (
            <View key={idx} style={styles.quoteCard}>
              <Text style={styles.quoteText}>{renderInlineFormatted(block.data, styles.quoteText)}</Text>
            </View>
          );
        }

        if (block.type === 'list') {
          const { ordered, items } = block.data;
          return (
            <View key={idx} style={styles.listContainer}>
              {items.map((item, itemIdx) => (
                <View key={itemIdx} style={styles.listItemRow}>
                  {ordered ? (
                    <Text style={styles.orderedMarker}>{itemIdx + 1}.</Text>
                  ) : (
                    <View style={styles.bulletDot} />
                  )}
                  <Text style={[styles.listText, { flex: 1 }]}>
                    {renderInlineFormatted(item, styles.listText)}
                  </Text>
                </View>
              ))}
            </View>
          );
        }

        if (block.type === 'carousel') {
          const items = block.data;
          return (
            <View key={idx} style={{ marginVertical: 10 }}>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingRight: 8 }}
              >
                {items.map((card, cIdx) => (
                  <View key={card.id || `${card.title}_${cIdx}`} style={styles.carouselCard}>
                    {card.imageUrl ? (
                      <View style={styles.carouselImageContainer}>
                        <Image source={{ uri: card.imageUrl }} style={styles.carouselImage} />
                        <View style={styles.carouselPlatformBadge}>
                          <Text style={styles.carouselPlatformText}>{card.platform}</Text>
                        </View>
                        {card.badge ? (
                          <View style={styles.carouselEtaBadge}>
                            <Text style={styles.carouselEtaText}>{card.badge}</Text>
                          </View>
                        ) : null}
                      </View>
                    ) : null}

                    <View style={styles.carouselBody}>
                      <View>
                        <Text numberOfLines={2} style={styles.carouselTitle}>
                          {card.title}
                        </Text>
                        {card.subtitle ? (
                          <Text numberOfLines={1} style={styles.carouselSubtitle}>
                            {card.subtitle}
                          </Text>
                        ) : null}
                      </View>

                      <View style={styles.carouselFooter}>
                        <Text style={styles.carouselPrice}>{card.price || ''}</Text>
                        {isSafeExternalUrl(card.actionUrl) ? (
                          <TouchableOpacity
                            onPress={() => safeOpenUrl(card.actionUrl)}
                            style={styles.carouselButton}
                            activeOpacity={0.8}
                          >
                            <Text style={styles.carouselButtonText}>{card.actionLabel || 'View'}</Text>
                          </TouchableOpacity>
                        ) : null}
                      </View>
                    </View>
                  </View>
                ))}
              </ScrollView>
            </View>
          );
        }

        return (
          <View key={idx} style={{ marginBottom: 10 }}>
            <Text style={styles.paragraphText}>
              {renderInlineFormatted(block.data, styles.paragraphText)}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  hr: {
    height: 1,
    backgroundColor: '#23242A',
    marginVertical: 14,
  },
  paragraphText: {
    color: '#E6E3DC',
    fontSize: 15,
    lineHeight: 24.5,
    fontWeight: '400',
  },
  inlineCode: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    color: '#F5E6C8',
    backgroundColor: '#18191D',
  },
  codeCard: {
    marginVertical: 10,
    borderRadius: 12,
    backgroundColor: '#141417',
    borderWidth: 1,
    borderColor: '#23242A',
    overflow: 'hidden',
  },
  codeHeader: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: '#18191D',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(35, 36, 42, 0.85)',
  },
  codeLang: {
    color: '#85827A',
    fontSize: 11,
    fontFamily: MONO_FONT,
    textTransform: 'lowercase',
  },
  codeScroll: {
    padding: 12,
  },
  codeBody: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    lineHeight: 20,
    color: '#F7F5F0',
  },
  listContainer: {
    marginVertical: 6,
  },
  listItemRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 7,
  },
  bulletDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: '#D98B2B',
    marginTop: 9.5,
    marginRight: 10,
  },
  orderedMarker: {
    color: '#D98B2B',
    fontFamily: MONO_FONT,
    fontSize: 13,
    fontWeight: '700',
    marginRight: 8,
    marginTop: 2,
    minWidth: 18,
  },
  listText: {
    color: '#E6E3DC',
    fontSize: 15,
    lineHeight: 23.5,
  },
  quoteCard: {
    borderLeftWidth: 2,
    borderLeftColor: 'rgba(217, 139, 43, 0.65)',
    paddingVertical: 4,
    paddingLeft: 14,
    marginVertical: 10,
  },
  quoteText: {
    color: '#C5C2BA',
    fontSize: 14.5,
    lineHeight: 22,
  },
  tableScroll: {
    marginVertical: 10,
    borderRadius: 12,
  },
  tableContainer: {
    paddingVertical: 2,
  },
  tableCard: {
    backgroundColor: '#141417',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#23242A',
    overflow: 'hidden',
  },
  tableHeaderRow: {
    flexDirection: 'row',
    backgroundColor: '#18191D',
    borderBottomWidth: 1,
    borderBottomColor: '#23242A',
  },
  tableHeaderCell: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    minWidth: 95,
    borderRightWidth: 1,
    borderRightColor: '#23242A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tableHeaderText: {
    color: '#F5E6C8',
    fontSize: 11.5,
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  tableDataRow: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(35, 36, 42, 0.8)',
  },
  tableDataCell: {
    paddingVertical: 8,
    paddingHorizontal: 12,
    minWidth: 95,
    borderRightWidth: 1,
    borderRightColor: 'rgba(35, 36, 42, 0.8)',
    justifyContent: 'center',
  },
  tableCellText: {
    color: '#D8D5CD',
    fontSize: 13,
    lineHeight: 18,
  },
  carouselCard: {
    width: 195,
    backgroundColor: '#17171A',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#23242A',
    marginRight: 10,
    overflow: 'hidden',
  },
  carouselImageContainer: {
    width: '100%',
    height: 110,
    backgroundColor: '#141417',
    position: 'relative',
  },
  carouselImage: {
    width: '100%',
    height: '100%',
  },
  carouselPlatformBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(17, 17, 19, 0.86)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  carouselPlatformText: {
    color: '#F7F5F0',
    fontSize: 9.5,
    fontWeight: '700',
  },
  carouselEtaBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: '#D98B2B',
  },
  carouselEtaText: {
    color: '#111113',
    fontSize: 9.5,
    fontWeight: '800',
  },
  carouselBody: {
    padding: 10,
    flex: 1,
    justifyContent: 'space-between',
  },
  carouselTitle: {
    color: '#F7F5F0',
    fontSize: 12.5,
    fontWeight: '700',
    lineHeight: 16,
  },
  carouselSubtitle: {
    color: '#85827A',
    fontSize: 10.5,
    marginTop: 2,
  },
  carouselFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(35, 36, 42, 0.8)',
  },
  carouselPrice: {
    color: '#F7F5F0',
    fontSize: 13.5,
    fontWeight: '700',
  },
  carouselButton: {
    backgroundColor: '#D98B2B',
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 8,
  },
  carouselButtonText: {
    color: '#111113',
    fontSize: 10.5,
    fontWeight: '700',
  },
});
