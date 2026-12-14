export type LocalVoiceId =
  | 'bm_george'
  | 'bm_daniel'
  | 'bm_lewis'
  | 'af_heart'
  | 'af_bella';

export type WhisperTier = 'fast' | 'balanced';

export interface KokoroVoiceOption {
  id: LocalVoiceId;
  name: string;
  accent: string;
  speakerId: number;
  edgeVoice: string;
}

export const KOKORO_VOICES: KokoroVoiceOption[] = [
  {
    id: 'bm_george',
    name: 'George',
    accent: 'British · Male',
    speakerId: 26,
    edgeVoice: 'en-GB-RyanNeural',
  },
  {
    id: 'bm_daniel',
    name: 'Daniel',
    accent: 'British · Male',
    speakerId: 24,
    edgeVoice: 'en-GB-RyanNeural',
  },
  {
    id: 'bm_lewis',
    name: 'Lewis',
    accent: 'British · Male',
    speakerId: 27,
    edgeVoice: 'en-GB-ThomasNeural',
  },
  {
    id: 'af_heart',
    name: 'Heart',
    accent: 'American · Female',
    speakerId: 3,
    edgeVoice: 'en-US-JennyNeural',
  },
  {
    id: 'af_bella',
    name: 'Bella',
    accent: 'American · Female',
    speakerId: 2,
    edgeVoice: 'en-US-AriaNeural',
  },
];

export const DEFAULT_LOCAL_VOICE_ID: LocalVoiceId = 'bm_george';

export function resolveKokoroVoice(voiceId?: string | null): KokoroVoiceOption {
  return (
    KOKORO_VOICES.find((v) => v.id === voiceId) || KOKORO_VOICES[0]
  );
}

export interface WhisperModelSpec {
  tier: WhisperTier;
  id: string;
  label: string;
  subtitle: string;
  filename: string;
  url: string;
  approxBytes: number;
}

export const WHISPER_MODELS: Record<WhisperTier, WhisperModelSpec> = {
  fast: {
    tier: 'fast',
    id: 'whisper_base_en_q5_1',
    label: 'Fast · 57 MB',
    subtitle: 'Whisper Base.en Q5_1',
    filename: 'ggml-base.en-q5_1.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.en-q5_1.bin',
    approxBytes: 57 * 1024 * 1024,
  },
  balanced: {
    tier: 'balanced',
    id: 'whisper_small_en_q5_1',
    label: 'Balanced · 190 MB',
    subtitle: 'Whisper Small.en Q5_1',
    filename: 'ggml-small.en-q5_1.bin',
    url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.en-q5_1.bin',
    approxBytes: 190 * 1024 * 1024,
  },
};

export interface ModelAssetFile {
  key: string;
  filename: string;
  url: string;
  approxBytes: number;
}

export const KOKORO_TTS_SPEC = {
  id: 'kokoro_82m_int8',
  label: 'Kokoro 82M',
  subtitle: 'Int8 ONNX · ~92 MB',
  approxBytes: 92 * 1024 * 1024,
  files: [
    {
      key: 'model',
      filename: 'model.int8.onnx',
      url: 'https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_0/resolve/main/model.int8.onnx',
      approxBytes: 88 * 1024 * 1024,
    },
    {
      key: 'voices',
      filename: 'voices.bin',
      url: 'https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_0/resolve/main/voices.bin',
      approxBytes: 3 * 1024 * 1024,
    },
    {
      key: 'tokens',
      filename: 'tokens.txt',
      url: 'https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_0/resolve/main/tokens.txt',
      approxBytes: 256 * 1024,
    },
    {
      key: 'lexicon_us',
      filename: 'lexicon-us-en.txt',
      url: 'https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_0/resolve/main/lexicon-us-en.txt',
      approxBytes: 512 * 1024,
    },
    {
      key: 'lexicon_gb',
      filename: 'lexicon-gb-en.txt',
      url: 'https://huggingface.co/csukuangfj/kokoro-int8-multi-lang-v1_0/resolve/main/lexicon-gb-en.txt',
      approxBytes: 512 * 1024,
    },
  ] as ModelAssetFile[],
};
