import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';

export type ConfirmTone = 'danger' | 'amber' | 'default';

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
}

interface ConfirmContextValue {
  confirm: (opts: ConfirmOptions) => Promise<boolean>;
}

const ConfirmContext = createContext<ConfirmContextValue | null>(null);

export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const close = useCallback((result: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setActive(null);
    if (resolve) resolve(result);
  }, []);

  const confirm = useCallback((opts: ConfirmOptions): Promise<boolean> => {
    if (resolverRef.current) {
      resolverRef.current(false);
      resolverRef.current = null;
    }
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setActive(opts);
    });
  }, []);

  const value = useMemo(() => ({ confirm }), [confirm]);

  const tone = active?.tone ?? 'default';

  return (
    <ConfirmContext.Provider value={value}>
      {children}
      <Modal
        visible={Boolean(active)}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={() => close(false)}
      >
        <Pressable style={styles.backdrop} onPress={() => close(false)}>
          <Pressable style={styles.card} onPress={() => {}}>
            <Text style={styles.title}>{active?.title ?? ''}</Text>
            {active?.description ? (
              <Text style={styles.description}>{active.description}</Text>
            ) : null}

            <View style={styles.actions}>
              <TouchableOpacity
                onPress={() => close(false)}
                activeOpacity={0.75}
                style={styles.cancelBtn}
              >
                <Text style={styles.cancelText}>{active?.cancelLabel || 'Cancel'}</Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => close(true)}
                activeOpacity={0.75}
                style={[
                  styles.confirmBtn,
                  tone === 'danger' && styles.confirmDanger,
                  tone === 'amber' && styles.confirmAmber,
                ]}
              >
                <Text
                  style={[
                    styles.confirmText,
                    tone === 'danger' && styles.confirmTextDanger,
                    tone === 'amber' && styles.confirmTextAmber,
                  ]}
                >
                  {active?.confirmLabel || 'Confirm'}
                </Text>
              </TouchableOpacity>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmContextValue {
  const ctx = useContext(ConfirmContext);
  if (!ctx) {
    throw new Error('useConfirm must be used within ConfirmProvider');
  }
  return ctx;
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 340,
    backgroundColor: '#17171A',
    borderWidth: 1,
    borderColor: '#23242A',
    borderRadius: 20,
    padding: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.45,
    shadowRadius: 24,
    elevation: 20,
  },
  title: {
    color: '#F5E6C8',
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  description: {
    color: '#9A9AA4',
    fontSize: 13.5,
    lineHeight: 20,
    marginTop: 6,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 22,
  },
  cancelBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#1E1E24',
    borderWidth: 1,
    borderColor: '#2B2C35',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: {
    color: '#C5C2BA',
    fontSize: 13.5,
    fontWeight: '600',
  },
  confirmBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    backgroundColor: '#24252D',
    borderWidth: 1,
    borderColor: '#32343F',
    alignItems: 'center',
    justifyContent: 'center',
  },
  confirmDanger: {
    backgroundColor: 'rgba(224,90,90,0.16)',
    borderColor: 'rgba(224,90,90,0.38)',
  },
  confirmAmber: {
    backgroundColor: '#D98B2B',
    borderColor: '#D98B2B',
  },
  confirmText: {
    color: '#F5E6C8',
    fontSize: 13.5,
    fontWeight: '700',
  },
  confirmTextDanger: {
    color: '#F29A9A',
  },
  confirmTextAmber: {
    color: '#111113',
  },
});
