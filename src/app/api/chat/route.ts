import { openai } from "@ai-sdk/openai";
import { streamText } from "ai";

export const maxDuration = 30;

export async function POST(request: Request) {
  try {
    const { messages } = await request.json();

    const result = streamText({
      model: openai("gpt-4o-mini"),
      messages,
      system:
        "あなたは日本語で丁寧に応答するアシスタントです。できるだけ分かりやすく、簡潔に説明してください。",
    });

    return result.toUIMessageStreamResponse();
  } catch (error) {
    console.error("Chat API error:", error);
    return new Response(
      JSON.stringify({
        error:
          "チャット API でエラーが発生しました。環境変数 OPENAI_API_KEY が設定されているか確認してください。",
      }),
      {
        status: 500,
        headers: {
          "Content-Type": "application/json",
        },
      },
    );
  }
}
