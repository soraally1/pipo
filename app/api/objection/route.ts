import { NextRequest, NextResponse } from "next/server";
import {
  dealInitialHands,
  DebateLogEntry,
  evaluateCardLocally,
  JudgeVerdict,
  OBJECTION_TOPICS,
  ObjectionCard,
  ObjectionTopic,
  pickRandomTopic,
} from "@/lib/objection-ai";

const VALID_POINTS = [20, 25, 30];

function normalizePoints(val: unknown): number {
  const n = Number(val);
  return VALID_POINTS.includes(n) ? n : 25;
}

function parseJsonObject<T>(rawText: string | undefined): T | null {
  if (!rawText) return null;
  try {
    const cleaned = rawText
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    return JSON.parse(cleaned) as T;
  } catch {
    return null;
  }
}

async function tryGroqJson<T>(prompt: string): Promise<T | null> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return null;

  const preferred = process.env.GROQ_MODEL?.trim();
  const models = [
    ...(preferred ? [preferred] : []),
    "qwen/qwen3.8-27b",
    "openai/gpt-oss-120b",
  ];

  for (const model of models) {
    try {
      const res = await fetch(
        "https://api.groq.com/openai/v1/chat/completions",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
            "User-Agent": "pipo-objection/1.0",
          },
          body: JSON.stringify({
            model,
            temperature: 0.85,
            response_format: { type: "json_object" },
            messages: [
              {
                role: "system",
                content:
                  "Kamu adalah asisten generator konten & hakim debat edukasi anak SD berbahasa Indonesia. Selalu jawab dengan JSON valid murni sesuai skema yang diminta.",
              },
              { role: "user", content: prompt },
            ],
          }),
          signal: AbortSignal.timeout(10000),
        }
      );

      if (!res.ok) continue;
      const data = await res.json();
      const rawText: string | undefined =
        data?.choices?.[0]?.message?.content;
      const parsed = parseJsonObject<T>(rawText);
      if (parsed) return parsed;
    } catch {
      continue;
    }
  }

  return null;
}

async function tryGeminiJson<T>(prompt: string): Promise<T | null> {
  const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
  if (!apiKey) return null;

  const preferred = process.env.GEMINI_MODEL?.trim();
  const models = [
    ...(preferred ? [preferred] : []),
    "gemini-2.5-flash",
    "gemini-2.0-flash",
  ];

  for (const model of models) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          model
        )}:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              responseMimeType: "application/json",
              temperature: 0.85,
            },
          }),
          signal: AbortSignal.timeout(10000),
        }
      );

      if (!res.ok) continue;
      const data = await res.json();
      const rawText: string | undefined =
        data?.candidates?.[0]?.content?.parts?.[0]?.text;
      const parsed = parseJsonObject<T>(rawText);
      if (parsed) return parsed;
    } catch {
      continue;
    }
  }

  return null;
}

async function tryAiJson<T>(prompt: string): Promise<{ data: T; provider: "groq" | "gemini" } | null> {
  const groq = await tryGroqJson<T>(prompt);
  if (groq) return { data: groq, provider: "groq" };

  const gemini = await tryGeminiJson<T>(prompt);
  if (gemini) return { data: gemini, provider: "gemini" };

  return null;
}

function sanitizeAiCard(
  raw: {
    title?: string;
    argument?: string;
    points?: number;
    strength?: string;
    judgeReply?: string;
    followUp?: string;
    tag?: string;
  },
  id: string
): ObjectionCard | null {
  const title = String(raw?.title ?? "").trim();
  const argument = String(raw?.argument ?? "").trim();
  if (!title || !argument) return null;
  const strength = raw?.strength === "weak" ? "weak" : "strong";
  const rawTag = String(raw?.tag ?? "").trim();
  // Jangan bocorkan label "Salah" / "Lemah" secara langsung di kartu
  const neutralTag =
    !rawTag || /salah|lemah|curang|bahaya|risiko/i.test(rawTag)
      ? strength === "weak"
        ? "Opini"
        : "Fakta"
      : rawTag.slice(0, 12);

  return {
    id,
    title: title.slice(0, 32),
    argument: argument.slice(0, 130),
    points: normalizePoints(raw?.points),
    strength,
    judgeReply:
      String(raw?.judgeReply ?? "").trim() ||
      (strength === "strong"
        ? "Sanggahan tepat dan masuk akal!"
        : "Sanggahan ini kurang tepat untuk topik sidang!"),
    followUp:
      String(raw?.followUp ?? "").trim() ||
      "Bagaimana tanggapan lawan atas sanggahan barusan?",
    tag: neutralTag,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = body?.action as "roll" | "judge";

    if (action === "roll") {
      const excludeId =
        typeof body?.excludeId === "string" ? body.excludeId : undefined;
      const previousTitle =
        typeof body?.previousTitle === "string" ? body.previousTitle : "";

      const aiResult = await tryAiJson<{
        category?: string;
        title?: string;
        openingStatement?: string;
        cards?: Array<{
          title?: string;
          argument?: string;
          points?: number;
          strength?: string;
          judgeReply?: string;
          followUp?: string;
          tag?: string;
        }>;
      }>(
        `Buat 1 topik debat edukasi yang segar, seru, dan ramah anak SD (usia 7-12 tahun) dalam Bahasa Indonesia${
          previousTitle ? ` (harus berbeda dari "${previousTitle}")` : ""
        }, beserta tepat 8 kartu sanggahan (5 strong / logis & baik, 3 weak / kurang tepat & egois) dengan poin 20, 25, atau 30.
Penting: field "tag" harus netral seperti "Fakta", "Solusi", "Ide", "Nilai", "Opini", "Saran", atau "Bukti" (JANGAN tulis kata "Salah", "Lemah", atau "Bahaya" di tag).
Format JSON wajib:
{
  "category": "Lingkungan | Teknologi | Pancasila | Pendidikan | Kesehatan | Kedisiplinan",
  "title": "pertanyaan topik singkat",
  "openingStatement": "1 kalimat pembuka hakim yang seru",
  "cards": [
    {
      "title": "maks 3 kata",
      "argument": "1 kalimat sanggahan jelas",
      "points": 25,
      "strength": "strong",
      "judgeReply": "1 kalimat komentar hakim tentang sanggahan ini",
      "followUp": "1 kalimat pertanyaan lanjutan hakim agar lawan bisa menyanggah balik",
      "tag": "Fakta"
    }
  ]
}`
      );

      const aiTopic = aiResult?.data;
      if (aiResult && aiTopic?.title && Array.isArray(aiTopic.cards)) {
        const stamp = Date.now();
        const sanitizedCards = aiTopic.cards
          .map((c, idx) => sanitizeAiCard(c, `ai-card-${stamp}-${idx}`))
          .filter((c): c is ObjectionCard => c !== null);

        if (sanitizedCards.length >= 6) {
          const topic: ObjectionTopic = {
            id: `ai-${stamp}`,
            category: String(aiTopic.category || "Edukasi").slice(0, 24),
            title: String(aiTopic.title).trim(),
            openingStatement:
              String(aiTopic.openingStatement ?? "").trim() ||
              "Hakim membuka sidang! Siapa yang punya sanggahan terbaik?",
            cards: sanitizedCards,
          };
          const { p1Hand, p2Hand } = dealInitialHands(topic);
          return NextResponse.json({
            source: "ai",
            provider: aiResult.provider,
            topic,
            p1Hand,
            p2Hand,
          });
        }
      }

      // Fallback lokal kaya & instan jika GROQ_API_KEY / GEMINI_API_KEY belum tersedia
      const topic = pickRandomTopic(excludeId);
      const { p1Hand, p2Hand } = dealInitialHands(topic);
      return NextResponse.json({
        source: "local",
        topic,
        p1Hand,
        p2Hand,
      });
    }

    if (action === "judge") {
      const topicId = String(body?.topicId ?? "");
      const card = body?.card as ObjectionCard | undefined;
      const existingTitles = Array.isArray(body?.existingTitles)
        ? (body.existingTitles as string[])
        : [];
      const playerName = String(body?.playerName ?? "Pemain").slice(0, 24);
      const opponentName = String(body?.opponentName ?? "Lawan").slice(0, 24);
      const currentDiscussion = String(body?.currentDiscussion ?? "").slice(0, 300);
      const debateHistory = Array.isArray(body?.debateHistory)
        ? (body.debateHistory as DebateLogEntry[]).slice(-5)
        : [];

      const topic: ObjectionTopic =
        (body?.topic as ObjectionTopic | undefined) ??
        OBJECTION_TOPICS.find((t) => t.id === topicId) ??
        OBJECTION_TOPICS[0];

      if (!card) {
        return NextResponse.json(
          { error: "Kartu tidak ditemukan" },
          { status: 400 }
        );
      }

      const historyText =
        debateHistory.length > 0
          ? debateHistory
              .map(
                (h) =>
                  `- Ronde ${h.round} (${h.playerName}): "${h.cardTitle}" (${h.cardArgument}) -> ${
                    h.isValid ? "BENAR" : "SALAH"
                  }. Lanjutan hakim: ${h.nextDiscussion}`
              )
              .join("\n")
          : "(Belum ada sanggahan sebelumnya)";

      const aiJudgeResult = await tryAiJson<{
        isValid?: boolean;
        comment?: string;
        nextDiscussion?: string;
        replacementCard?: {
          title?: string;
          argument?: string;
          points?: number;
          strength?: string;
          judgeReply?: string;
          followUp?: string;
          tag?: string;
        };
      }>(
        `Kamu adalah Hakim ramah dan tegas dalam game debat edukasi anak SD "PIPO OBJECTION" berbahasa Indonesia.
Topik sidang (${topic.category}): "${topic.title}"
Pertanyaan hakim sebelumnya: "${currentDiscussion || topic.openingStatement}"
Riwayat debat:
${historyText}

Sekarang ${playerName} melontarkan OBJECTION dengan kartu:
- Judul: "${card.title}"
- Argumen: "${card.argument}"
- Poin kartu: ${card.points}
Lawan berikutnya: ${opponentName}.

Tugasmu:
1. Nilai apakah sanggahan ini BENAR/logis/baik (isValid: true) atau SALAH/kurang tepat/merugikan (isValid: false).
2. Tulis komentar hakim singkat (1-2 kalimat) menanggapi argumen tersebut secara langsung (JANGAN sebutkan angka poin di dalam komentar).
3. Lanjutkan topik pembahasan (nextDiscussion) sesuai sanggahan ${playerName} agar ${opponentName} bisa menyanggah balik di giliran berikutnya (1 kalimat pertanyaan/tantangan seru).
4. Buat 1 kartu pengganti baru (replacementCard) untuk ${playerName} yang nyambung dengan nextDiscussion dan berbeda judul dari: ${JSON.stringify(
          existingTitles
        )}. Tag harus netral (Fakta/Solusi/Ide/Nilai/Opini/Saran/Bukti).

Format JSON wajib:
{
  "isValid": true,
  "comment": "komentar hakim",
  "nextDiscussion": "lanjutan pembahasan hakim yang memancing sanggahan lawan",
  "replacementCard": {
    "title": "maks 3 kata",
    "argument": "1 kalimat sanggahan jelas",
    "points": 25,
    "strength": "strong",
    "judgeReply": "1 kalimat komentar hakim",
    "followUp": "1 kalimat lanjutan hakim",
    "tag": "Solusi"
  }
}`
      );

      const aiVerdict = aiJudgeResult?.data;
      if (aiVerdict && typeof aiVerdict.isValid === "boolean") {
        const isValid = aiVerdict.isValid;
        const localFallback = evaluateCardLocally(topic, card, existingTitles, {
          playerName,
          opponentName,
          debateHistory,
        });
        const aiReplacement = aiVerdict.replacementCard
          ? sanitizeAiCard(aiVerdict.replacementCard, `ai-r-${Date.now()}`)
          : null;

        const verdict: JudgeVerdict = {
          isValid,
          // Poin selalu mengikuti jumlah poin pada kartu yang dilontarkan
          pointsDelta: card.points,
          target: isValid ? "opponent" : "self",
          comment:
            String(aiVerdict.comment ?? "").trim() || localFallback.comment,
          nextDiscussion:
            String(aiVerdict.nextDiscussion ?? "").trim() ||
            localFallback.nextDiscussion,
          replacementCard: aiReplacement ?? localFallback.replacementCard,
          source: "ai",
        };
        return NextResponse.json({
          verdict,
          provider: aiJudgeResult.provider,
        });
      }

      const verdict = evaluateCardLocally(topic, card, existingTitles, {
        playerName,
        opponentName,
        debateHistory,
      });
      return NextResponse.json({ verdict });
    }

    return NextResponse.json({ error: "Aksi tidak dikenal" }, { status: 400 });
  } catch {
    return NextResponse.json(
      { error: "Gagal memproses data permainan" },
      { status: 500 }
    );
  }
}
