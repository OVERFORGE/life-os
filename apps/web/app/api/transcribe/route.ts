import { NextResponse } from 'next/server';
import Groq from 'groq-sdk';
import { getAuthSession } from '@/lib/auth';

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const ALLOWED_AUDIO_EXT = /\.(wav|mp3|mpeg|mp4|m4a|webm|ogg|aac)$/i;

export async function POST(req: Request) {
  try {
    const session = await getAuthSession();
    if (!(session?.user as any)?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const apiKey = process.env.GROQ_API_KEY;
    if (!apiKey || apiKey === 'mock_key_for_dev') {
      return NextResponse.json({ error: 'GROQ_API_KEY not configured' }, { status: 500 });
    }

    const formData = await req.formData();
    const file = formData.get('file') as File | null;

    if (!file || file.size === 0) {
      return NextResponse.json({ error: 'No audio file provided' }, { status: 400 });
    }
    if (file.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: 'Audio file exceeds 10 MB limit' }, { status: 413 });
    }
    const validType = (file.type && file.type.startsWith('audio/')) || ALLOWED_AUDIO_EXT.test(file.name || '');
    if (!validType) {
      return NextResponse.json({ error: 'Unsupported audio format' }, { status: 400 });
    }

    const groq = new Groq({ apiKey });
    const transcription = await groq.audio.transcriptions.create({
      file: file,
      model: process.env.WHISPER_MODEL || 'whisper-large-v3-turbo',
      response_format: 'json',
    });

    return NextResponse.json({ text: transcription.text });
  } catch (error: any) {
    console.error('Transcription error:', error);
    return NextResponse.json({ error: error.message || 'Transcription failed' }, { status: 500 });
  }
}
