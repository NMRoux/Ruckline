import { GoogleGenAI } from '@google/genai';

let sharedClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env['GEMINI_API_KEY'];
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please check your API key in Settings > Secrets.'
    );
  }
  if (!sharedClient) {
    sharedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return sharedClient;
}

export async function embedTextVector(text: string): Promise<number[] | null> {
  try {
    if (!process.env['GEMINI_API_KEY']) return null;
    const ai = getAiClient();
    const trimmed = text.trim().slice(0, 4000);
    if (!trimmed) return null;

    const result = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: trimmed,
      config: {
        outputDimensionality: 768,
      },
    });

    const values = result.embeddings?.[0]?.values;
    if (!values || values.length === 0) return null;
    if (values.length === 768) return values;
    if (values.length > 768) return values.slice(0, 768);
    return [...values, ...new Array<number>(768 - values.length).fill(0)];
  } catch (error) {
    console.error('Embedding generation skipped:', error);
    return null;
  }
}

export interface GroundedBriefingInput {
  entityType: 'category' | 'team' | 'competition' | 'player' | 'match';
  entityLabel: string;
  statsContext: string;
  retrievedArticles: Array<{
    title: string;
    source: string;
    publishedAt: string;
    summary: string;
    url: string;
  }>;
}

export interface GroundedBriefingOutput {
  contentMarkdown: string;
  keyTakeaways: string[];
  citations: Array<{ title: string; url: string; source?: string }>;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function generateGroundedBriefing(
  input: GroundedBriefingInput
): Promise<GroundedBriefingOutput> {
  const ai = getAiClient();

  const articleContext =
    input.retrievedArticles.length > 0
      ? input.retrievedArticles
          .slice(0, 6)
          .map(
            (a, idx) =>
              `[${idx + 1}] ${a.title} (${a.source}, ${a.publishedAt})\nSummary: ${a.summary}\nURL: ${a.url}`
          )
          .join('\n\n')
      : 'No prior local RSS articles matched; rely primarily on live Google Search grounding.';

  const systemInstruction = `You are a senior rugby union tactical analyst and sports journalist writing for Ruckline.
Provide a concise, authoritative, data-aware briefing synthesizing current news, analytics commentary, selection/injury context, and tactical trends for the requested rugby subject.
Rules:
- Keep total response crisp and scannable (220 to 320 words).
- Use clean Markdown with these exact sections:
  ### Tactical & News Overview
  (2 concise paragraphs grounded in current rugby journalism and the provided metrics)
  ### Key Talking Points
  - 3 to 4 sharp bullet points (selection watch, form signals, tactical matchups, or betting/analytics commentary)
- Never invent fabricated match scores or fake player injuries; clearly note when relying on recent form or general news.
- Do not include raw URLs inside prose; citations will be displayed separately.`;

  const prompt = `Subject Type: ${input.entityType.toUpperCase()}
Subject: ${input.entityLabel}

Internal Statistical Context (from Ruckline PostgreSQL & Python engine):
${input.statsContext}

Semantically Retrieved Recent Rugby Articles (pgvector):
${articleContext}

Use Google Search to incorporate the latest real rugby union news, analytics articles, and commentary relevant to "${input.entityLabel}". Deliver the concise briefing now.`;

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: prompt,
    system_instruction: systemInstruction,
    tools: [{ type: 'google_search' }],
    generation_config: {
      thinking_level: 'low',
    },
    store: false,
  });

  const contentMarkdown =
    interaction.output_text?.trim() ||
    'Unable to generate an analytical briefing at this moment. Please try again.';

  const citationsMap = new Map<string, { title: string; url: string; source?: string }>();

  for (const step of interaction.steps ?? []) {
    if (step.type === 'model_output') {
      for (const block of step.content ?? []) {
        if (block.type === 'text') {
          for (const ann of block.annotations ?? []) {
            if (ann.type === 'url_citation' && ann.url && isSafeHttpUrl(ann.url)) {
              let host = 'Web Source';
              try {
                host = new URL(ann.url).hostname.replace(/^www\./, '');
              } catch {
                // ignore
              }
              citationsMap.set(ann.url, {
                title: ann.title || host,
                url: ann.url,
                source: host,
              });
            }
          }
        }
      }
    }
  }

  for (const art of input.retrievedArticles.slice(0, 4)) {
    if (isSafeHttpUrl(art.url) && !citationsMap.has(art.url)) {
      citationsMap.set(art.url, {
        title: art.title,
        url: art.url,
        source: art.source,
      });
    }
  }

  // Extract bullet takeaways from markdown
  const keyTakeaways = contentMarkdown
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /^[-*•]\s+/.test(line))
    .map((line) => line.replace(/^[-*•]\s+/, '').replace(/\*\*/g, '').trim())
    .slice(0, 4);

  return {
    contentMarkdown,
    keyTakeaways,
    citations: Array.from(citationsMap.values()).slice(0, 8),
  };
}
