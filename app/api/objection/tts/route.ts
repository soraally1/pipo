import { NextRequest, NextResponse } from "next/server";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";

export const maxDuration = 30;

function sanitizeForSpeech(input: string): string {
  return input
    // Hapus emoji dan simbol non-tutur agar pengucapan natural
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, " ")
    // Hindari karakter khusus XML/SSML
    .replace(/&/g, " dan ")
    .replace(/[<>]/g, " ")
    .replace(/["'“”‘’]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 320);
}

/**
 * Prioritas 1: ElevenLabs Flash v2.5 (`eleven_flash_v2_5`) — sangat natural & latensi rendah (~300-600ms),
 * aktif otomatis saat `ELEVENLABS_API_KEY` diisi di `.env` / Vercel.
 * Prioritas 2: Microsoft Edge Neural TTS (`id-ID-ArdiNeural`) — gratis tanpa API key.
 * Prioritas 3: Mengembalikan 204 agar client otomatis fallback ke `speechSynthesis`.
 */
export async function POST(req: NextRequest) {
  let tts: MsEdgeTTS | null = null;
  try {
    const body = await req.json();
    const text = sanitizeForSpeech(String(body?.text ?? ""));
    if (!text) {
      return NextResponse.json({ error: "Teks kosong" }, { status: 400 });
    }

    // 1. ElevenLabs Flash v2.5 (streaming, ultra-low latency, natural father/judge voice)
    const elevenKey = process.env.ELEVENLABS_API_KEY?.trim();
    if (elevenKey) {
      // Default: Adam (deep authoritative male voice) — bisa diganti ke Voice ID pria Indonesia dari ElevenLabs Voice Library
      const voiceId =
        process.env.ELEVENLABS_VOICE_ID?.trim() || "pNInz6obpgDQGcFmaJgB";
      const modelId =
        process.env.ELEVENLABS_MODEL_ID?.trim() || "eleven_flash_v2_5";

      try {
        const res = await fetch(
          `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(
            voiceId
          )}/stream?output_format=mp3_44100_128`,
          {
            method: "POST",
            headers: {
              "xi-api-key": elevenKey,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              text,
              model_id: modelId,
              voice_settings: {
                stability: 0.45,
                similarity_boost: 0.8,
                style: 0.25,
                use_speaker_boost: true,
              },
            }),
            signal: AbortSignal.timeout(12000),
          }
        );

        if (res.ok && res.body) {
          return new NextResponse(res.body, {
            status: 200,
            headers: {
              "Content-Type": "audio/mpeg",
              "Cache-Control": "private, max-age=3600",
            },
          });
        }
      } catch {
        // Fallback ke Edge TTS jika ElevenLabs gagal/timeout
      }
    }

    // 2. Fallback gratis: Microsoft Edge Neural TTS (`id-ID-ArdiNeural`)
    const voice = process.env.EDGE_TTS_VOICE?.trim() || "id-ID-ArdiNeural";
    const pitch = process.env.EDGE_TTS_PITCH?.trim() || "-10Hz";
    const rate = process.env.EDGE_TTS_RATE?.trim() || "+4%";

    tts = new MsEdgeTTS();
    await tts.setMetadata(
      voice,
      OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3
    );

    const instance = tts;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        let closed = false;
        const closeAll = () => {
          if (closed) return;
          closed = true;
          clearTimeout(timer);
          try {
            instance.close();
          } catch {
            // Ignore close errors
          }
        };

        const timer = setTimeout(() => {
          closeAll();
          try {
            controller.close();
          } catch {
            // Already closed
          }
        }, 12000);

        try {
          const { audioStream } = instance.toStream(text, { pitch, rate });
          audioStream.on("data", (chunk: Buffer) => {
            if (closed) return;
            try {
              controller.enqueue(new Uint8Array(chunk));
            } catch {
              closeAll();
            }
          });
          audioStream.on("end", () => {
            closeAll();
            try {
              controller.close();
            } catch {
              // Already closed
            }
          });
          audioStream.on("error", () => {
            closeAll();
            try {
              controller.close();
            } catch {
              // Already closed
            }
          });
        } catch {
          closeAll();
          try {
            controller.close();
          } catch {
            // Already closed
          }
        }
      },
      cancel() {
        try {
          instance.close();
        } catch {
          // Ignore close errors
        }
      },
    });

    return new NextResponse(stream, {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    try {
      tts?.close();
    } catch {
      // Ignore close errors
    }
    return new NextResponse(null, { status: 204 });
  }
}
