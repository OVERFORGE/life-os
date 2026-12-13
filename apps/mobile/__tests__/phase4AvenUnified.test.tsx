/// <reference types="jest" />
import React from 'react';
import { AppState, Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { createStreamingThinkFilter, stripThinkTags } from '../utils/thinkFilter';
import { streamAvenConversation } from '../services/AvenStreamClient';
import { MobileMarkdown } from '../components/ui/MobileMarkdown';
import { CLOUD_STT_CONSENT_KEY, VoiceRecorder, transcribeAudio } from '../utils/audioCapture';
import { AvenWorkspace } from '../components/aven/AvenWorkspace';
import { AvenVoiceController } from '../components/aven/AvenVoiceController';
import * as secureSession from '../utils/secureSession';
import * as streamModule from '../services/AvenStreamClient';

jest.mock('../utils/notifications', () => ({
  scheduleAllTaskReminders: jest.fn(async () => {}),
  registerForPushNotificationsAsync: jest.fn(async () => null),
  scheduleDailyReminder: jest.fn(async () => {}),
}));

const TEST_METRICS = {
  frame: { x: 0, y: 0, width: 390, height: 844 },
  insets: { top: 44, left: 0, right: 0, bottom: 34 },
};

describe('Phase 4 Unified Aven Text & Voice Engine', () => {
  test('MOB-AVN-001: Stateful thinkFilter strips split <think> tags across arbitrary SSE chunks', () => {
    const filter = createStreamingThinkFilter();
    const out1 = filter.push('Hello <thi');
    const out2 = filter.push('nk>internal chain of thought</th');
    const out3 = filter.push('ink> World!');
    const finalOut = out1 + out2 + out3 + filter.flush();
    expect(finalOut).toBe('Hello  World!');
    expect(stripThinkTags('<think>hidden</think>Visible Answer')).toBe('Visible Answer');
  });

  test('MOB-AVN-001: AvenStreamClient parses progressive readyState 3 SSE deltas and incognito flag', async () => {
    jest.spyOn(secureSession, 'getSecureToken').mockResolvedValueOnce('jwt_abc');

    let lastSentBody = '';
    const mockXhrInstances: any[] = [];

    class MockXHR {
      public readyState = 0;
      public status = 200;
      public responseText = '';
      public onreadystatechange: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public headers: Record<string, string> = {};
      constructor() {
        mockXhrInstances.push(this);
      }
      open = jest.fn();
      setRequestHeader = jest.fn((k: string, v: string) => {
        this.headers[k] = v;
      });
      abort = jest.fn();
      send = jest.fn((body: string) => {
        lastSentBody = body;
        setTimeout(() => {
          this.readyState = 3;
          this.status = 200;
          this.responseText =
            'data: {"conversationId":"c_1"}\n\n' +
            'data: {"type":"assistant_delta","text":"<think>secret</think>Hi "}\n\n';
          this.onreadystatechange?.();

          setTimeout(() => {
            this.readyState = 4;
            this.responseText += 'data: {"type":"assistant_delta","text":"there!"}\n\n';
            this.onreadystatechange?.();
          }, 5);
        }, 5);
      });
    }

    const OrigXHR = globalThis.XMLHttpRequest;
    (globalThis as any).XMLHttpRequest = MockXHR;

    const deltas: string[] = [];
    const req = streamAvenConversation({
      message: 'Plan afternoon',
      incognito: true,
      onDelta: (_delta, full) => deltas.push(full),
    });
    const res = await req.promise;
    (globalThis as any).XMLHttpRequest = OrigXHR;

    expect(JSON.parse(lastSentBody).incognito).toBe(true);
    expect(mockXhrInstances[0].headers.Authorization).toBe('Bearer jwt_abc');
    expect(deltas[0]).toBe('Hi ');
    expect(res.content).toBe('Hi there!');
    expect(res.conversationId).toBe('c_1');
  });

  test('MobileMarkdown strips <think>, renders clickable https links cleanly inside <Text>, blocks javascript:', async () => {
    const openUrlSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(true as any);
    const md = await render(
      <MobileMarkdown content={'<think>ignore</think>Read [Guide](https://lifeos.app) and [Bad](javascript:alert(1))'} />
    );
    expect(md.queryByText(/ignore/)).toBeNull();
    const safeLink = md.getByText('Guide');
    await fireEvent.press(safeLink);
    expect(openUrlSpy).toHaveBeenCalledWith('https://lifeos.app');

    const badLink = md.getByText('Bad');
    await fireEvent.press(badLink);
    expect(openUrlSpy).toHaveBeenCalledTimes(1);
    openUrlSpy.mockRestore();
  });

  test('MOB-SEC-015 & VoiceRecorder: Enforces Cloud STT consent and single-flight stopRecording mutex', async () => {
    await AsyncStorage.setItem(CLOUD_STT_CONSENT_KEY, 'false');
    const blocked = await transcribeAudio('file:///tmp/test.m4a');
    expect(blocked.consentRequired).toBe(true);
    await AsyncStorage.setItem(CLOUD_STT_CONSENT_KEY, 'true');

    const recorder = new VoiceRecorder();
    const onSilence = jest.fn();
    await recorder.startRecording(onSilence);
    const [r1, r2] = await Promise.all([recorder.stopRecording(), recorder.stopRecording()]);
    expect(r1).toBe('file:///tmp/mock-recording.m4a');
    expect(r2).toBe('file:///tmp/mock-recording.m4a');
    expect(onSilence).toHaveBeenCalledTimes(1);
    await recorder.cancelRecording();
  });

  test('AvenWorkspace enforces strict TEXT mode isolation (zero mic) and toggles Private incognito mode', async () => {
    const streamSpy = jest.spyOn(streamModule, 'streamAvenConversation').mockImplementation((params) => {
      params.onDelta?.('Ready.', 'Ready.');
      return {
        abort: jest.fn(),
        promise: Promise.resolve({
          conversationId: 'conv_9',
          content: 'Ready.',
          toolActivities: [],
          confirmation: null,
          missingConnection: null,
        }),
      };
    });
    const startRecSpy = jest.spyOn(VoiceRecorder.prototype, 'startRecording');

    const workspace = await render(
      <SafeAreaProvider initialMetrics={TEST_METRICS}>
        <AvenWorkspace compact onClose={jest.fn()} />
      </SafeAreaProvider>
    );

    await fireEvent.press(workspace.getByLabelText('Enable private thread'));
    await fireEvent.changeText(workspace.getByPlaceholderText('Message Aven...'), 'Hello');
    await fireEvent.press(workspace.getByLabelText('Send message'));

    await waitFor(() => {
      expect(workspace.getByText('Ready.')).toBeTruthy();
    });
    expect(streamSpy).toHaveBeenCalledWith(expect.objectContaining({ incognito: true }));
    expect(startRecSpy).not.toHaveBeenCalled();

    streamSpy.mockRestore();
    startRecSpy.mockRestore();
  });

  test('AvenVoiceController starts listening, handles mute & AppState background pause cleanly', async () => {
    const startSpy = jest.spyOn(VoiceRecorder.prototype, 'startRecording').mockResolvedValue(true);
    const cancelSpy = jest.spyOn(VoiceRecorder.prototype, 'cancelRecording').mockResolvedValue(undefined);
    let appStateCb: ((state: any) => void) | null = null;
    const addListenerSpy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, cb) => {
      appStateCb = cb;
      return { remove: jest.fn() } as any;
    });

    const voice = await render(
      <SafeAreaProvider initialMetrics={TEST_METRICS}>
        <AvenVoiceController onClose={jest.fn()} />
      </SafeAreaProvider>
    );

    await waitFor(() => {
      expect(startSpy).toHaveBeenCalled();
    });

    await fireEvent.press(voice.getByLabelText('Mute microphone'));
    await waitFor(() => {
      expect(voice.getByText('Paused')).toBeTruthy();
      expect(cancelSpy).toHaveBeenCalled();
    });

    await act(async () => {
      appStateCb?.('background');
    });
    expect(voice.getByText('Paused')).toBeTruthy();

    startSpy.mockRestore();
    cancelSpy.mockRestore();
    addListenerSpy.mockRestore();
    jest.restoreAllMocks();
  });
});
