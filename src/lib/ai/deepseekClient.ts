import OpenAI from "openai";
import { DEFAULT_CHAT_MODEL } from "@/lib/ai/models";

let client: OpenAI | null = null;

/** Official DeepSeek API. Claw, reports, and follow-up answers all use this client. */
export function getDeepseekClient(): OpenAI {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    throw new Error("DeepSeek API key not configured");
  }
  if (!client) {
    client = new OpenAI({
      baseURL: "https://api.deepseek.com",
      apiKey,
    });
  }
  return client;
}

export const DEEPSEEK_CHAT_MODEL = DEFAULT_CHAT_MODEL;
