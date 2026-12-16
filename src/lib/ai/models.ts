/** Every Claw answer, report, and follow-up uses DeepSeek's API (`deepseek-chat`). */
export const DEFAULT_CHAT_MODEL = "deepseek-chat";

export type ChatModel = {
  id: string;
  name: string;
  provider: string;
  description: string;
};

export const chatModels: ChatModel[] = [
  {
    id: DEFAULT_CHAT_MODEL,
    name: "DeepSeek",
    provider: "deepseek",
    description:
      "DeepSeek for Claw AI 5.0, RexScreener reports, and prediction-market reports.",
  },
];
