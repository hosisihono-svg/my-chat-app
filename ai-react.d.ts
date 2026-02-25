declare module "ai/react" {
  export type Message = {
    id: string;
    role: "system" | "user" | "assistant" | "function" | "data" | "tool";
    content: string;
  };

  export type UseChatOptions = {
    api?: string;
    initialMessages?: Message[];
  };

  export type UseChatHelpers = {
    messages: Message[];
    input: string;
    handleInputChange: (event: any) => void;
    handleSubmit: (event?: any) => void;
    isLoading: boolean;
    error?: Error;
    setMessages: (messages: Message[]) => void;
  };

  export function useChat(options?: UseChatOptions): UseChatHelpers;
}

